import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
  FactScope,
  MemoryFact,
  MemoryHit,
  MemorySection,
  MemoryStats,
  SectionKind,
} from '@radome/protocol';
import { chunkCode } from './code.ts';
import type { Embedder } from './embedder.ts';
import { fileKind, gitIgnored, indexable, listFiles, realGit, type Git } from './files.ts';
import { buildMap, type MapFile } from './map.ts';
import {
  chunkMarkdown,
  estimateTokens,
  fileSection,
  parseRef,
  refOf,
  sha,
  type Section,
} from './sections.ts';

export class MemoryError extends Error {
  readonly kind: 'not_found' | 'invalid';
  constructor(kind: 'not_found' | 'invalid', message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface KnowledgeOptions {
  /** Project root (the folder with `.radome/`). */
  root: string;
  /** Defaults to `<root>/.radome/memory/index.db`. `:memory:` in tests. */
  dbPath?: string;
  /** Without one, search is lexical (BM25) only. */
  embedder?: Embedder | undefined;
  project?: string | undefined;
  now?: () => number;
  git?: Git;
  /**
   * How long a search waits for the query's vector (ms). The default leaves room under RNF-02
   * (p95 < 150 ms): a late vector costs the search its semantic half, never its deadline.
   */
  queryWaitMs?: number;
  /**
   * How long a search waits while the model loads (ms): the first one after a while without use.
   * Loading a model already on disk takes ~1 s, so that search is hybrid too; when it takes longer
   * (the first download) the search answers with BM25 alone, and the vector serves the next one.
   */
  coldWaitMs?: number;
  /** BM25 weights of a section's title, heading, summary and body. `pnpm bench:relevance` tunes them. */
  weights?: Bm25Weights;
}

export type Bm25Weights = readonly [title: number, heading: number, summary: number, body: number];
export const DEFAULT_WEIGHTS: Bm25Weights = [6, 2, 2, 1];

export interface SearchOptions {
  k?: number | undefined;
  scope?: string | undefined;
  kind?: SectionKind | undefined;
  /** Tokens this answer may take. */
  budget?: number | undefined;
}

export interface SearchResult {
  hits: MemoryHit[];
  mode: 'hybrid' | 'lexical';
  tokens: number;
  cut: number;
  ms: number;
}

interface Row {
  id: number;
  path: string;
  anchor: string;
  title: string;
  heading: string;
  kind: SectionKind;
  summary: string;
  body: string;
  start_line: number;
  end_line: number;
  tokens: number;
}

interface FactRow {
  id: string;
  scope: FactScope;
  text: string;
  evidence: string | null;
  session_id: string | null;
  agent_id: string | null;
  sha: string | null;
  created_at: number;
  expires_at: number | null;
}

const SCHEMA = `
create table if not exists meta(key text primary key, value text);
create table if not exists file(path text primary key, hash text not null, kind text not null, indexed_at integer not null);
create table if not exists section(
  id integer primary key,
  path text not null,
  anchor text not null,
  title text not null,
  heading text not null,
  kind text not null,
  summary text not null,
  body text not null,
  start_line integer not null,
  end_line integer not null,
  tokens integer not null,
  hash text not null,
  links text not null,
  embedded integer not null default 0,
  unique(path, anchor)
);
create index if not exists section_path on section(path);
create virtual table if not exists section_fts using fts5(
  title, heading, summary, body,
  content='section', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
);
create trigger if not exists section_ai after insert on section begin
  insert into section_fts(rowid, title, heading, summary, body) values (new.id, new.title, new.heading, new.summary, new.body);
end;
create trigger if not exists section_ad after delete on section begin
  insert into section_fts(section_fts, rowid, title, heading, summary, body) values ('delete', old.id, old.title, old.heading, old.summary, old.body);
end;
create trigger if not exists section_au after update of title, heading, summary, body on section begin
  insert into section_fts(section_fts, rowid, title, heading, summary, body) values ('delete', old.id, old.title, old.heading, old.summary, old.body);
  insert into section_fts(rowid, title, heading, summary, body) values (new.id, new.title, new.heading, new.summary, new.body);
end;
create table if not exists fact(
  n integer primary key,
  id text not null unique,
  scope text not null,
  text text not null,
  evidence text,
  session_id text,
  agent_id text,
  sha text,
  created_at integer not null,
  expires_at integer,
  status text not null default 'active'
);
create virtual table if not exists fact_fts using fts5(text, evidence, content='fact', content_rowid='n', tokenize='unicode61 remove_diacritics 2');
create trigger if not exists fact_ai after insert on fact begin
  insert into fact_fts(rowid, text, evidence) values (new.n, new.text, coalesce(new.evidence, ''));
end;
create table if not exists query_log(
  id integer primary key,
  at integer not null,
  tool text not null,
  query text not null,
  hits integer not null,
  tokens integer not null,
  ms real not null,
  agent_id text,
  session_id text
);
`;

const DAY = 86_400_000;
const QUERY_CACHE = 256;
/**
 * Sections embedded per request. Small on purpose: a search's query waits for the batch already
 * running (8 sections took ~205 ms with e5-small, 2 take ~47 ms), and the throughput per section
 * is about the same.
 */
const EMBED_BATCH = 2;

/** Words of a query as an FTS5 expression: any word, prefix match, accents folded. */
export function ftsExpression(q: string): string {
  const words = q
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((w) => w.length > 1);
  // Without the filler words, unless the query is nothing but filler.
  const content = words.filter((w) => !STOPWORDS.has(w));
  return [...new Set(content.length ? content : words)].map((w) => `"${w}"*`).join(' OR ');
}

/**
 * Words that say nothing about the content (Spanish and English, accents folded). As prefixes
 * they would match half the corpus: «que»* matches every «query», «para»* every «parámetro».
 */
const STOPWORDS = new Set(
  (
    'de la que el en los se del las un por con no una su para es al lo como mas pero sus le ya este si porque esta ' +
    'entre cuando muy sin sobre tambien me hasta hay donde quien desde todo nos durante todos uno les ni otros ese eso ' +
    'ante ellos esto antes algunos unos yo otro otras otra el tanto esa estos mucho nada muchos cual poco ella estar ' +
    'estas algo mi mis tu te ti tus hace hacer falta ser son esta estan tiene tienen puede cuales cuanto cuantos ' +
    'the of to in is for and or on with by an be this that from it as at are was how what which do does can'
  ).split(' '),
);

/** Reciprocal Rank Fusion of ranked id lists. */
export function rrf(lists: number[][], k = 60): { id: number; score: number }[] {
  const score = new Map<number, number>();
  for (const l of lists) l.forEach((id, r) => score.set(id, (score.get(id) ?? 0) + 1 / (k + r + 1)));
  return [...score].sort((a, b) => b[1] - a[1]).map(([id, s]) => ({ id, score: s }));
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};

/** What a hit costs in an answer: ref, title and summary, plus some framing. */
export const hitCost = (h: Pick<MemoryHit, 'ref' | 'heading' | 'summary'>) =>
  estimateTokens(`${h.ref} ${h.heading} ${h.summary}`) + 6;

/**
 * The shared memory of one project (M6): sections and symbols in SQLite with FTS5, vectors in
 * sqlite-vec when there is an embedder, facts with provenance, and the query log behind the
 * metrics. One writer: radomed.
 */
export class Knowledge {
  readonly root: string;
  readonly project: string;
  private readonly db: DatabaseSync;
  private readonly dbPath: string;
  private readonly embedder: Embedder | undefined;
  private readonly now: () => number;
  private readonly git: Git;
  private readonly queryWaitMs: number;
  private readonly coldWaitMs: number;
  private readonly weights: Bm25Weights;
  private vec: 'on' | 'off' | 'unavailable';
  private vecDim = 0;
  private embedding: Promise<void> | undefined;
  /** Vectors of recent queries: agents repeat them, and a hit skips the embedder. */
  private readonly queryVectors = new Map<string, Float32Array>();
  private closed = false;
  /** Serialises index writes (reindex and watcher updates). */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(o: KnowledgeOptions) {
    this.root = o.root;
    this.project = o.project ?? basename(o.root);
    this.embedder = o.embedder;
    this.now = o.now ?? Date.now;
    this.git = o.git ?? realGit;
    this.queryWaitMs = o.queryWaitMs ?? 100;
    this.coldWaitMs = o.coldWaitMs ?? 2_000;
    const w = o.weights ?? DEFAULT_WEIGHTS;
    if (w.length !== 4 || !w.every((x) => Number.isFinite(x) && x >= 0))
      throw new MemoryError('invalid', `pesos BM25 no válidos: ${w.join(', ')}`);
    this.weights = w;
    const path = o.dbPath ?? join(o.root, '.radome', 'memory', 'index.db');
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true });
      const ignore = join(dirname(path), '.gitignore');
      // Index, map and facts are local (P5): nothing here goes into the repository.
      if (!existsSync(ignore)) writeFileSync(ignore, '# RADOME: índice y memoria locales\n*\n');
    }
    this.dbPath = path;
    this.db = new DatabaseSync(path, { allowExtension: true });
    this.db.exec('pragma journal_mode = wal; pragma synchronous = normal;');
    this.db.exec(SCHEMA);
    if (!this.meta('query_log_v2')) {
      // Until 1.0.1 the MEMORY view logged its own listing of facts, every 400 ms while open.
      this.db.exec("delete from query_log where tool = 'recall' and query = '' and agent_id is null");
      this.setMeta('query_log_v2', '1');
    }
    this.vec = 'off';
    if (this.embedder) this.vec = this.loadVec() ? 'on' : 'unavailable';
  }

  private loadVec(): boolean {
    try {
      this.db.loadExtension(vecPath());
      const model = this.meta('embed_model');
      if (model && model !== this.embedder!.model) {
        // Another model: its vectors are useless here.
        this.db.exec('drop table if exists section_vec; update section set embedded = 0;');
        this.setMeta('vec_dim', '');
      }
      this.setMeta('embed_model', this.embedder!.model);
      this.vecDim = Number(this.meta('vec_dim') || 0);
      return true;
    } catch {
      return false;
    }
  }

  private meta(key: string): string | undefined {
    return (this.db.prepare('select value from meta where key = ?').get(key) as { value: string } | undefined)
      ?.value;
  }

  private setMeta(key: string, value: string) {
    this.db
      .prepare(
        'insert into meta(key, value) values (?, ?) on conflict(key) do update set value = excluded.value',
      )
      .run(key, value);
  }

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const next = this.queue.then(f, f);
    this.queue = next.catch(() => undefined);
    return next;
  }

  // ------------------------------------------------------------------ indexing

  /** Index what changed since last time (by content hash), or everything with `full`. */
  reindex(o: { full?: boolean } = {}): Promise<{ changed: number; ms: number }> {
    return this.serial(async () => {
      const t = performance.now();
      if (o.full) this.db.exec('delete from file; delete from section;');
      const files = listFiles(this.root, this.git);
      const known = new Set(
        (this.db.prepare('select path from file').all() as { path: string }[]).map((r) => r.path),
      );
      let changed = 0;
      for (const p of files) {
        known.delete(p);
        if (await this.indexFile(p)) changed += 1;
      }
      for (const gone of known) {
        this.dropFile(gone);
        changed += 1;
      }
      this.setMeta('indexed_at', String(this.now()));
      if (changed || !this.meta('map_tokens')) this.writeMap();
      this.embedPending();
      return { changed, ms: performance.now() - t };
    });
  }

  /** Paths the watcher saw change (relative, forward slashes). */
  update(paths: string[]): Promise<number> {
    return this.serial(async () => {
      let changed = 0;
      for (const p of new Set(paths)) {
        if (!indexable(p)) continue;
        const exists = existsSync(join(this.root, p));
        const known = this.db.prepare('select 1 from file where path = ?').get(p) !== undefined;
        if (!exists) {
          if (known) {
            this.dropFile(p);
            changed += 1;
          }
          continue;
        }
        if (!known && gitIgnored(this.root, p, this.git)) continue;
        if (await this.indexFile(p)) changed += 1;
      }
      if (changed) {
        this.setMeta('indexed_at', String(this.now()));
        this.writeMap();
        this.embedPending();
      }
      return changed;
    });
  }

  private dropFile(path: string) {
    if (this.vec === 'on' && this.vecDim)
      this.db
        .prepare('delete from section_vec where rowid in (select id from section where path = ?)')
        .run(path);
    this.db.prepare('delete from section where path = ?').run(path);
    this.db.prepare('delete from file where path = ?').run(path);
  }

  private async chunk(path: string, text: string): Promise<Section[]> {
    const kind = fileKind(path);
    if (kind === 'doc') return chunkMarkdown(path, text);
    if (kind === 'code') return chunkCode(path, text);
    return [fileSection(path, text)];
  }

  /** Returns whether anything changed. Unchanged sections keep their id and embedding. */
  private async indexFile(path: string): Promise<boolean> {
    let text: string;
    try {
      text = readFileSync(join(this.root, path), 'utf8');
    } catch {
      return false;
    }
    const hash = sha(text);
    const prev = this.db.prepare('select hash from file where path = ?').get(path) as
      { hash: string } | undefined;
    if (prev?.hash === hash) return false;
    const sections = await this.chunk(path, text);
    const old = new Map(
      (
        this.db.prepare('select id, anchor, hash from section where path = ?').all(path) as {
          id: number;
          anchor: string;
          hash: string;
        }[]
      ).map((r) => [r.anchor, r]),
    );
    const ins = this.db.prepare(
      `insert into section(path, anchor, title, heading, kind, summary, body, start_line, end_line, tokens, hash, links)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const upd = this.db.prepare(
      `update section set title = ?, heading = ?, kind = ?, summary = ?, body = ?, start_line = ?, end_line = ?, tokens = ?,
       hash = ?, links = ?, embedded = case when hash = ? then embedded else 0 end where id = ?`,
    );
    this.db.exec('begin');
    try {
      for (const s of sections) {
        const was = old.get(s.anchor);
        old.delete(s.anchor);
        const links = JSON.stringify(s.links);
        if (!was)
          ins.run(
            s.path,
            s.anchor,
            s.title,
            s.heading,
            s.kind,
            s.summary,
            s.body,
            s.startLine,
            s.endLine,
            s.tokens,
            s.hash,
            links,
          );
        else {
          upd.run(
            s.title,
            s.heading,
            s.kind,
            s.summary,
            s.body,
            s.startLine,
            s.endLine,
            s.tokens,
            s.hash,
            links,
            s.hash,
            was.id,
          );
          if (was.hash !== s.hash && this.vec === 'on' && this.vecDim)
            this.db.prepare('delete from section_vec where rowid = ?').run(BigInt(was.id));
        }
      }
      for (const gone of old.values()) {
        if (this.vec === 'on' && this.vecDim)
          this.db.prepare('delete from section_vec where rowid = ?').run(BigInt(gone.id));
        this.db.prepare('delete from section where id = ?').run(gone.id);
      }
      this.db
        .prepare(
          'insert into file(path, hash, kind, indexed_at) values (?, ?, ?, ?) on conflict(path) do update set hash = excluded.hash, kind = excluded.kind, indexed_at = excluded.indexed_at',
        )
        .run(path, hash, fileKind(path) ?? 'config', this.now());
      this.db.exec('commit');
    } catch (e) {
      this.db.exec('rollback');
      throw e;
    }
    return true;
  }

  /** Embed sections without a vector, a few at a time, in the background (BM25 works meanwhile). */
  embedPending(): Promise<void> {
    if (this.vec !== 'on' || !this.embedder) return Promise.resolve();
    this.embedding ??= (async () => {
      try {
        for (;;) {
          if (this.closed) return;
          const batch = this.db
            .prepare(`select id, heading, summary, body from section where embedded = 0 limit ${EMBED_BATCH}`)
            .all() as { id: number; heading: string; summary: string; body: string }[];
          if (!batch.length) return;
          const vectors = await this.embedder!.embed(
            batch.map((b) => `${b.heading}\n${b.summary}\n${b.body}`.slice(0, 1500)),
            'passage',
          );
          if (this.closed) return;
          this.ensureVecTable(vectors[0]!.length);
          this.db.exec('begin');
          batch.forEach((b, i) => {
            this.db.prepare('delete from section_vec where rowid = ?').run(BigInt(b.id));
            this.db
              .prepare('insert into section_vec(rowid, embedding) values (?, ?)')
              .run(BigInt(b.id), vectors[i]!);
            this.db.prepare('update section set embedded = 1 where id = ?').run(b.id);
          });
          this.db.exec('commit');
        }
      } catch (e) {
        if (!this.closed) {
          this.vec = 'unavailable';
          this.setMeta('vec_error', (e as Error).message);
        }
      } finally {
        this.embedding = undefined;
      }
    })();
    return this.embedding;
  }

  private ensureVecTable(dim: number) {
    if (this.vecDim === dim) return;
    this.db.exec(
      `drop table if exists section_vec; create virtual table section_vec using vec0(embedding float[${dim}] distance_metric=cosine);`,
    );
    this.db.exec('update section set embedded = 0');
    this.vecDim = dim;
    this.setMeta('vec_dim', String(dim));
  }

  // ------------------------------------------------------------------ reading

  private toHit(r: Row, score: number): MemoryHit {
    return {
      ref: refOf(r.path, r.anchor),
      path: r.path,
      anchor: r.anchor,
      title: r.title,
      heading: r.heading,
      kind: r.kind,
      summary: r.summary,
      tokens: r.tokens,
      score: Math.round(score * 10_000) / 10_000,
    };
  }

  private rows(ids: number[]): Map<number, Row> {
    if (!ids.length) return new Map();
    const rows = this.db
      .prepare(`select * from section where id in (${ids.map(() => '?').join(',')})`)
      .all(...ids) as unknown as Row[];
    return new Map(rows.map((r) => [Number(r.id), r]));
  }

  /** The query's vector, or undefined if the embedder takes longer than `queryWaitMs` (it keeps loading). */
  private queryVector(query: string): Promise<Float32Array | undefined> {
    const key = query.trim().toLowerCase();
    const cached = this.queryVectors.get(key);
    if (cached) {
      this.queryVectors.delete(key);
      this.queryVectors.set(key, cached);
      return Promise.resolve(cached);
    }
    const e = this.embedder!;
    const wait = e.ready?.() === false ? this.coldWaitMs : this.queryWaitMs;
    const vector = e.embed([query], 'query').then(
      ([v]) => {
        // Kept even when it arrives late: the next identical query will not wait.
        if (v) {
          this.queryVectors.set(key, v);
          if (this.queryVectors.size > QUERY_CACHE)
            this.queryVectors.delete(this.queryVectors.keys().next().value!);
        }
        return v;
      },
      () => undefined,
    );
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), wait);
    });
    return Promise.race([vector, late]).finally(() => clearTimeout(timer));
  }

  /** Hybrid search: BM25 and vectors fused with RRF; BM25 alone until embeddings exist. */
  async search(query: string, o: SearchOptions = {}): Promise<SearchResult> {
    const t = performance.now();
    const k = o.k ?? 5;
    const scope = o.scope ? o.scope.replaceAll('\\', '/') : undefined;
    const keep = (r: Row | undefined) =>
      !!r && (!scope || r.path.startsWith(scope)) && (!o.kind || r.kind === o.kind);
    const expr = ftsExpression(query);
    const lexical = expr
      ? (
          this.db
            .prepare(
              `select s.id from section_fts join section s on s.id = section_fts.rowid where section_fts match ?
               and (? is null or s.path like ? || '%') and (? is null or s.kind = ?)
               order by bm25(section_fts, ${this.weights.join(', ')}) limit 40`,
            )
            .all(expr, scope ?? null, scope ?? null, o.kind ?? null, o.kind ?? null) as { id: number }[]
        ).map((r) => Number(r.id))
      : [];
    let semantic: number[] = [];
    if (this.vec === 'on' && this.vecDim && this.embedder) {
      try {
        const qv = await this.queryVector(query);
        if (!qv) throw new Error('vector de la consulta no listo');
        semantic = (
          this.db.prepare('select rowid id from section_vec where embedding match ? and k = 40').all(qv) as {
            id: number;
          }[]
        ).map((r) => Number(r.id));
        const rows = this.rows(semantic);
        semantic = semantic.filter((id) => keep(rows.get(id)));
      } catch {
        semantic = [];
      }
    }
    const fused = semantic.length
      ? rrf([lexical, semantic])
      : lexical.map((id, i) => ({ id, score: 1 / (60 + i + 1) }));
    const top = fused.slice(0, k);
    const rows = this.rows(top.map((f) => f.id));
    const all = top.flatMap((f) => (rows.get(f.id) ? [this.toHit(rows.get(f.id)!, f.score)] : []));
    const hits: MemoryHit[] = [];
    let tokens = 0;
    for (const h of all) {
      const c = hitCost(h);
      if (o.budget !== undefined && tokens + c > o.budget) break;
      hits.push(h);
      tokens += c;
    }
    return {
      hits,
      mode: semantic.length ? 'hybrid' : 'lexical',
      tokens,
      cut: all.length - hits.length,
      ms: performance.now() - t,
    };
  }

  private findSection(ref: string): Row {
    const { path, anchor } = parseRef(ref.trim());
    const p = path.replaceAll('\\', '/').replace(/^\.\//, '');
    const exact = this.db.prepare('select * from section where path = ? and anchor = ?').get(p, anchor) as
      Row | undefined;
    if (exact) return exact;
    const loose = this.db
      .prepare(
        'select * from section where path = ? and (lower(anchor) = lower(?) or lower(title) = lower(?)) order by start_line limit 1',
      )
      .get(p, anchor, anchor) as Row | undefined;
    if (loose) return loose;
    if (!anchor) {
      const first = this.db
        .prepare('select * from section where path = ? order by start_line limit 1')
        .get(p) as Row | undefined;
      if (first) return first;
    }
    const near = (
      this.db.prepare('select anchor from section where path = ? order by start_line limit 8').all(p) as {
        anchor: string;
      }[]
    ).map((r) => refOf(p, r.anchor));
    throw new MemoryError(
      'not_found',
      near.length
        ? `no existe la sección ${ref}; en ese fichero hay: ${near.join(', ')}`
        : `no hay nada indexado en ${ref} (busca con search)`,
    );
  }

  /** One section, cut to `maxTokens` if given. */
  read(ref: string, maxTokens?: number): MemorySection {
    const r = this.findSection(ref);
    const limit = maxTokens === undefined ? undefined : Math.max(0, maxTokens) * 4;
    const truncated = limit !== undefined && r.body.length > limit;
    const body = truncated
      ? `${r.body.slice(0, limit)}\n… (recortado: ~${estimateTokens(r.body.slice(0, limit))} de ~${r.tokens} tokens)`
      : r.body;
    const { score: _, ...hit } = this.toHit(r, 0);
    return { ...hit, body, startLine: r.start_line, endLine: r.end_line, truncated };
  }

  /** Linked from it, linking to it, and its neighbours in the same file. */
  related(ref: string, limit = 8): MemoryHit[] {
    return this.neighbours(ref, limit).links.map((l) => l.hit);
  }

  /**
   * The section and how the rest relates to it (RF-M6-08): what it links to, what links to it,
   * its neighbours in the same file, and the live facts that cite its file.
   */
  neighbours(
    ref: string,
    limit = 12,
  ): {
    center: MemoryHit;
    links: { hit: MemoryHit; relation: 'links' | 'linked_by' | 'near' }[];
    facts: MemoryFact[];
  } {
    const r = this.findSection(ref);
    const self = refOf(r.path, r.anchor);
    const out = new Map<number, { hit: MemoryHit; relation: 'links' | 'linked_by' | 'near' }>();
    const relation = { 3: 'links', 2: 'linked_by', 1: 'near' } as const;
    const add = (row: Row | undefined, score: 1 | 2 | 3) => {
      if (row && Number(row.id) !== Number(r.id) && !out.has(Number(row.id)))
        out.set(Number(row.id), { hit: this.toHit(row, score), relation: relation[score] });
    };
    const links = JSON.parse(
      (this.db.prepare('select links from section where id = ?').get(r.id) as { links: string }).links,
    ) as string[];
    for (const l of links) {
      try {
        add(this.findSection(l), 3);
      } catch {
        /* a link to something not indexed */
      }
    }
    const inbound = this.db
      .prepare('select * from section where links like ? or links like ? limit 6')
      .all(`%"${self}"%`, `%"${r.path}"%`) as unknown as Row[];
    for (const row of inbound) add(row, 2);
    const near = this.db
      .prepare(`select * from section where path = ? and id != ? order by abs(start_line - ?) limit 3`)
      .all(r.path, r.id, r.start_line) as unknown as Row[];
    for (const row of near) add(row, 1);
    const now = this.now();
    const facts = (
      this.db
        .prepare(
          `select * from fact where status = 'active' and (expires_at is null or expires_at > ?)
           and (instr(coalesce(evidence, ''), ?) > 0 or instr(text, ?) > 0) order by created_at desc limit 8`,
        )
        .all(now, r.path, r.path) as unknown as FactRow[]
    ).map((f) => this.toFact(f));
    const { score: _, ...center } = this.toHit(r, 0);
    return { center: { ...center, score: 0 }, links: [...out.values()].slice(0, limit), facts };
  }

  /**
   * The index to browse without searching: its files with how many sections and tokens each,
   * and, for `path`, that file's sections in order.
   */
  outline(path?: string): {
    files: { path: string; kind: SectionKind; sections: number; tokens: number }[];
    sections: MemoryHit[];
  } {
    const files = this.db
      .prepare(
        'select path, min(kind) kind, count(*) sections, sum(tokens) tokens from section group by path order by path',
      )
      .all() as unknown as { path: string; kind: SectionKind; sections: number; tokens: number }[];
    const sections = path
      ? (
          this.db
            .prepare('select * from section where path = ? order by start_line')
            .all(path.replaceAll('\\', '/').replace(/^\.\//, '')) as unknown as Row[]
        ).map((r) => this.toHit(r, 0))
      : [];
    return {
      files: files.map((f) => ({ ...f, sections: Number(f.sections), tokens: Number(f.tokens) })),
      sections,
    };
  }

  // ------------------------------------------------------------------ facts

  private toFact(r: FactRow): MemoryFact {
    const iso = (n: number) => new Date(n).toISOString();
    return {
      id: r.id,
      scope: r.scope,
      text: r.text,
      ...(r.evidence ? { evidence: r.evidence } : {}),
      ...(r.session_id ? { sessionId: r.session_id } : {}),
      ...(r.agent_id ? { agentRunId: r.agent_id } : {}),
      ...(r.sha ? { sha: r.sha } : {}),
      createdAt: iso(Number(r.created_at)),
      ...(r.expires_at ? { expiresAt: iso(Number(r.expires_at)) } : {}),
    };
  }

  remember(o: {
    text: string;
    evidence?: string | undefined;
    sessionId?: string | undefined;
    agentRunId?: string | undefined;
    scope?: FactScope | undefined;
    ttlDays?: number | undefined;
  }): MemoryFact {
    const text = o.text.trim();
    if (!text) throw new MemoryError('invalid', 'el hecho está vacío');
    const scope = o.scope ?? 'session';
    const now = this.now();
    const head = this.git(['rev-parse', '--short', 'HEAD'], this.root)?.trim() || null;
    const n = Number(
      (this.db.prepare('select coalesce(max(n), 0) + 1 n from fact').get() as { n: number }).n,
    );
    const id = `f-${n}`;
    this.db
      .prepare(
        'insert into fact(n, id, scope, text, evidence, session_id, agent_id, sha, created_at, expires_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        n,
        id,
        scope,
        text,
        o.evidence?.trim() || null,
        o.sessionId ?? null,
        o.agentRunId ?? null,
        head,
        now,
        scope === 'session' ? now + (o.ttlDays ?? 30) * DAY : null,
      );
    return this.fact(id);
  }

  fact(id: string): MemoryFact {
    const r = this.db.prepare("select * from fact where id = ? and status != 'forgotten'").get(id) as
      FactRow | undefined;
    if (!r) throw new MemoryError('not_found', `no existe el hecho ${id}`);
    return this.toFact(r);
  }

  /** Live facts: the project's and, with `sessionId`, that session's. Best match first with a topic. */
  recall(
    o: { topic?: string | undefined; sessionId?: string | undefined; limit?: number | undefined } = {},
  ): MemoryFact[] {
    const now = this.now();
    const limit = o.limit ?? 10;
    const where = `f.status = 'active' and (f.expires_at is null or f.expires_at > ?)
      and (f.scope = 'project' or ? is null or f.session_id = ?)`;
    const expr = o.topic ? ftsExpression(o.topic) : '';
    const rows = expr
      ? this.db
          .prepare(
            `select f.* from fact_fts x join fact f on f.n = x.rowid where fact_fts match ? and ${where} order by bm25(fact_fts) limit ?`,
          )
          .all(expr, now, o.sessionId ?? null, o.sessionId ?? null, limit)
      : this.db
          .prepare(
            `select f.* from fact f where ${where} order by f.scope = 'project' desc, f.created_at desc limit ?`,
          )
          .all(now, o.sessionId ?? null, o.sessionId ?? null, limit);
    return (rows as unknown as FactRow[]).map((r) => this.toFact(r));
  }

  /** A person rewrites a fact (RF-M6-08); its provenance stays. */
  editFact(id: string, o: { text: string; evidence?: string | undefined }): MemoryFact {
    const text = o.text.trim();
    if (!text) throw new MemoryError('invalid', 'el hecho está vacío');
    this.fact(id);
    const old = this.db.prepare('select n, text, evidence from fact where id = ?').get(id) as {
      n: number;
      text: string;
      evidence: string | null;
    };
    const evidence = o.evidence === undefined ? old.evidence : o.evidence.trim() || null;
    this.db
      .prepare("insert into fact_fts(fact_fts, rowid, text, evidence) values ('delete', ?, ?, ?)")
      .run(old.n, old.text, old.evidence ?? '');
    this.db.prepare('update fact set text = ?, evidence = ? where id = ?').run(text, evidence, id);
    this.db
      .prepare('insert into fact_fts(rowid, text, evidence) values (?, ?, ?)')
      .run(old.n, text, evidence ?? '');
    const f = this.fact(id);
    if (f.scope === 'project') this.writeMap();
    return f;
  }

  forget(id: string): MemoryFact {
    const f = this.fact(id);
    this.db.prepare("update fact set status = 'forgotten' where id = ?").run(id);
    return f;
  }

  /** A person approves a session fact for the whole project: it no longer expires. */
  promote(id: string): MemoryFact {
    this.fact(id);
    this.db.prepare("update fact set scope = 'project', expires_at = null where id = ?").run(id);
    this.writeMap();
    return this.fact(id);
  }

  // ------------------------------------------------------------------ map and metrics

  logQuery(q: {
    tool: string;
    query: string;
    hits: number;
    tokens: number;
    ms: number;
    agentRunId?: string | undefined;
    sessionId?: string | undefined;
  }): void {
    this.db
      .prepare(
        'insert into query_log(at, tool, query, hits, tokens, ms, agent_id, session_id) values (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(this.now(), q.tool, q.query, q.hits, q.tokens, q.ms, q.agentRunId ?? null, q.sessionId ?? null);
  }

  mapPath(): string {
    return join(this.root, '.radome', 'memory', 'INDEX.md');
  }

  /** The knowledge map as it is now (written to `.radome/memory/INDEX.md`). */
  map(): { path: string; text: string; tokens: number } {
    const text = this.meta('map_text') ?? this.writeMap();
    return { path: this.mapPath(), text, tokens: estimateTokens(text) };
  }

  private writeMap(): string {
    const files = this.db.prepare('select path, kind from file order by path').all() as {
      path: string;
      kind: MapFile['kind'];
    }[];
    const first = this.db.prepare(
      'select title, summary, anchor from section where path = ? order by start_line limit 2',
    );
    const syms = this.db.prepare(
      "select title, summary from section where path = ? and kind = 'symbol' and instr(title, '.') = 0 order by start_line",
    );
    const mapFiles: MapFile[] = files.map((f) => {
      if (f.kind === 'doc') {
        const rows = first.all(f.path) as { title: string; summary: string; anchor: string }[];
        const h1 = rows.find((r) => r.anchor) ?? rows[0];
        const summary = rows.map((r) => r.summary).find((s) => s && !s.startsWith('|')) ?? '';
        return { path: f.path, kind: 'doc', title: h1?.title ?? basename(f.path), summary, symbols: [] };
      }
      const s = syms.all(f.path) as { title: string; summary: string }[];
      return {
        path: f.path,
        kind: f.kind,
        title: basename(f.path),
        summary: '',
        symbols: s.map((x) => x.title),
      };
    });
    const totals = this.db.prepare('select count(*) n, coalesce(sum(tokens), 0) t from section').get() as {
      n: number;
      t: number;
    };
    const facts = this.db
      .prepare("select count(*) n from fact where scope = 'project' and status = 'active'")
      .get() as { n: number };
    const text = buildMap({
      project: this.project,
      date: new Date(this.now()).toISOString().slice(0, 10),
      files: mapFiles,
      sections: Number(totals.n),
      corpusTokens: Number(totals.t),
      projectFacts: Number(facts.n),
    });
    if (this.dbPath !== ':memory:') {
      mkdirSync(dirname(this.mapPath()), { recursive: true });
      writeFileSync(this.mapPath(), text);
    }
    this.setMeta('map_tokens', String(estimateTokens(text)));
    this.setMeta('map_text', text);
    return text;
  }

  stats(): MemoryStats {
    const n = (sql: string, ...a: SQLInputValue[]) =>
      Number((this.db.prepare(sql).get(...a) as { n: number }).n);
    const searches = (
      this.db.prepare("select ms from query_log where tool = 'search' order by id desc limit 1000").all() as {
        ms: number;
      }[]
    ).map((r) => r.ms);
    const indexedAt = this.meta('indexed_at');
    const now = this.now();
    return {
      root: this.root,
      files: n('select count(*) n from file'),
      sections: n('select count(*) n from section'),
      docs: n("select count(*) n from section where kind = 'doc'"),
      symbols: n("select count(*) n from section where kind = 'symbol'"),
      corpusTokens: n('select coalesce(sum(tokens), 0) n from section'),
      embedded: this.vec === 'on' && this.vecDim ? n('select count(*) n from section where embedded = 1') : 0,
      vectors: this.vec,
      mapTokens: Number(this.meta('map_tokens') ?? 0),
      ...(indexedAt ? { indexedAt: new Date(Number(indexedAt)).toISOString() } : {}),
      queries: n('select count(*) n from query_log'),
      emptyQueries: n("select count(*) n from query_log where tool = 'search' and hits = 0"),
      tokensServed: n('select coalesce(sum(tokens), 0) n from query_log'),
      p50Ms: Math.round(pct(searches, 50) * 10) / 10,
      p95Ms: Math.round(pct(searches, 95) * 10) / 10,
      gaps: (
        this.db
          .prepare(
            "select query, max(at) at from query_log where tool = 'search' and hits = 0 group by query order by at desc limit 10",
          )
          .all() as { query: string; at: number }[]
      ).map((r) => ({ query: r.query, at: new Date(Number(r.at)).toISOString() })),
      top: (
        this.db
          .prepare(
            "select query ref, count(*) reads from query_log where tool = 'read_section' group by query order by reads desc limit 5",
          )
          .all() as { ref: string; reads: number }[]
      ).map((r) => ({ ref: r.ref, reads: Number(r.reads) })),
      facts: {
        session: n(
          "select count(*) n from fact where scope = 'session' and status = 'active' and (expires_at is null or expires_at > ?)",
          now,
        ),
        project: n("select count(*) n from fact where scope = 'project' and status = 'active'"),
      },
    };
  }

  /** Wait for background embeddings (tests, `rad memory reindex`). */
  async settled(): Promise<void> {
    await this.queue;
    while (this.embedding) await this.embedding;
  }

  close(): void {
    this.closed = true;
    this.db.close();
  }
}

/** The sqlite-vec loadable extension shipped in its npm package (prebuilt for Windows x64). */
function vecPath(): string {
  return (createRequire(import.meta.url)('sqlite-vec') as { getLoadablePath(): string }).getLoadablePath();
}
