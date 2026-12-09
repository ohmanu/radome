/**
 * Spike F0 · memoria. Indexa los Markdown y el código de este repo en SQLite (node:sqlite) con
 * FTS5 (BM25) + sqlite-vec (coseno, embeddings ONNX locales) y mide indexado y latencia.
 *
 *   pnpm --filter @radome/spike-memory bench [--model Xenova/multilingual-e5-small]
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { pipeline, env } from '@huggingface/transformers';
import * as sqliteVec from 'sqlite-vec';

const ROOT = join(import.meta.dirname, '../../..');
const args = process.argv.slice(2);
const MODEL =
  args[args.indexOf('--model') + 1] && args.includes('--model')
    ? args[args.indexOf('--model') + 1]!
    : 'Xenova/multilingual-e5-small';
env.cacheDir = join(ROOT, 'spikes/memory/.models');

interface Chunk {
  path: string;
  title: string;
  body: string;
}

// ---------------------------------------------------------------- corpus
const SKIP = new Set(['node_modules', '.git', 'target', 'dist', 'coverage', 'gen', '.models', '.turbo']);
function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (SKIP.has(e)) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(md|ts|tsx|py|yaml)$/.test(e) && statSync(p).size < 200_000) out.push(p);
  }
  return out;
}

/** Markdown: one chunk per heading section. Code: windows of ~60 lines. */
function chunk(path: string): Chunk[] {
  const rel = relative(ROOT, path).replaceAll('\\', '/');
  const text = readFileSync(path, 'utf8');
  const out: Chunk[] = [];
  if (path.endsWith('.md')) {
    let title = rel;
    let buf: string[] = [];
    const push = () => {
      const body = buf.join('\n').trim();
      if (body.length > 40) out.push({ path: rel, title, body });
    };
    for (const line of text.split('\n')) {
      const h = /^#{1,4}\s+(.*)/.exec(line);
      if (h) {
        push();
        title = `${rel} › ${h[1]!.trim()}`;
        buf = [line];
      } else buf.push(line);
    }
    push();
  } else {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 60)
      out.push({ path: rel, title: `${rel}:${i + 1}`, body: lines.slice(i, i + 60).join('\n') });
  }
  return out;
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};
const ms = (n: number) => `${n.toFixed(1)} ms`;

// ---------------------------------------------------------------- build
const files = walk(ROOT).filter((f) => !f.includes(`${'spikes'}${'\\'}memory`));
const chunks = files.flatMap(chunk);
const chars = chunks.reduce((n, c) => n + c.body.length, 0);
console.log(
  `corpus: ${files.length} ficheros, ${chunks.length} trozos, ${(chars / 1024).toFixed(0)} KB (~${Math.round(chars / 4 / 1000)} k tokens)`,
);

const db = new DatabaseSync(':memory:', { allowExtension: true });
sqliteVec.load(db);
const [{ v }] = db.prepare('select vec_version() v').all() as { v: string }[];
console.log(
  `sqlite ${(db.prepare('select sqlite_version() s').get() as { s: string }).s} · sqlite-vec ${v} · modelo ${MODEL}`,
);

let t = performance.now();
const extractor = await pipeline('feature-extraction', MODEL, { dtype: 'q8' });
console.log(`carga del modelo: ${ms(performance.now() - t)}`);
const DIM = (await extractor('query: x', { pooling: 'mean', normalize: true })).dims.at(-1) as number;

db.exec(`
  create table chunk(id integer primary key, path text, title text, body text);
  create virtual table chunk_fts using fts5(title, body, content='chunk', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
  create virtual table chunk_vec using vec0(embedding float[${DIM}] distance_metric=cosine);
`);

t = performance.now();
const ins = db.prepare('insert into chunk(id, path, title, body) values (?, ?, ?, ?)');
const insFts = db.prepare('insert into chunk_fts(rowid, title, body) values (?, ?, ?)');
db.exec('begin');
chunks.forEach((c, i) => {
  ins.run(i + 1, c.path, c.title, c.body);
  insFts.run(i + 1, c.title, c.body);
});
db.exec('commit');
const ftsMs = performance.now() - t;

t = performance.now();
const insVec = db.prepare('insert into chunk_vec(rowid, embedding) values (?, ?)');
const BATCH = 16;
db.exec('begin');
for (let i = 0; i < chunks.length; i += BATCH) {
  const batch = chunks.slice(i, i + BATCH).map((c) => `passage: ${c.title}\n${c.body}`.slice(0, 2000));
  const out = await extractor(batch, { pooling: 'mean', normalize: true });
  const data = out.data as Float32Array;
  batch.forEach((_, j) =>
    insVec.run(BigInt(i + j + 1), new Float32Array(data.subarray(j * DIM, (j + 1) * DIM))),
  );
}
db.exec('commit');
const vecMs = performance.now() - t;
console.log(
  `indexado FTS5: ${ms(ftsMs)} · embeddings + vec0: ${(vecMs / 1000).toFixed(1)} s (${ms(vecMs / chunks.length)}/trozo)`,
);

// ---------------------------------------------------------------- search
const QUERIES: [string, string][] = [
  ['qué evidencia hace falta para pasar un gate', 'kit/'],
  ['cómo se autentica un cliente contra el daemon', 'packages/daemon'],
  ['token en daemon.hello', 'packages/daemon'],
  ['máquina de estados de workflows y reintentos', 'packages/core'],
  ['paleta de colores e-ink olive signal navy', 'docs/brand'],
  ['presupuesto de tokens del contexto inicial del agente', 'docs/'],
  ['node-pty ConPTY en Windows', 'docs/spikes'],
  ['roles del enjambre: architect, reviewer', 'kit/'],
  ['validar la configuración del kit con Zod', 'packages/config'],
  ['animación de arranque en la terminal', 'splash/'],
  ['RRF fusión de rankings', 'docs/'],
  ['política de permisos por rol aplicada por el daemon', 'docs/'],
];

const ftsQ = db.prepare(
  `select rowid id from chunk_fts where chunk_fts match ? order by bm25(chunk_fts, 5.0, 1.0) limit 20`,
);
const vecQ = db.prepare(`select rowid id, distance from chunk_vec where embedding match ? and k = 20`);
const pathOf = db.prepare('select path, title from chunk where id = ?');

const ftsExpr = (q: string) =>
  q
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2)
    .map((w) => `"${w}"*`)
    .join(' OR ');

function rrf(lists: number[][], k = 60): number[] {
  const score = new Map<number, number>();
  for (const l of lists) l.forEach((id, r) => score.set(id, (score.get(id) ?? 0) + 1 / (k + r + 1)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

const lat = { fts: [] as number[], embed: [] as number[], vec: [] as number[], hybrid: [] as number[] };
const hits = { fts: 0, vec: 0, hybrid: 0 };
const ROUNDS = 5;
for (let r = 0; r < ROUNDS; r++) {
  for (const [q, expect] of QUERIES) {
    const t0 = performance.now();
    const f = (ftsQ.all(ftsExpr(q)) as { id: number }[]).map((x) => Number(x.id));
    const t1 = performance.now();
    const e = await extractor(`query: ${q}`, { pooling: 'mean', normalize: true });
    const t2 = performance.now();
    const vv = (vecQ.all(new Float32Array(e.data as Float32Array)) as { id: number }[]).map((x) =>
      Number(x.id),
    );
    const t3 = performance.now();
    const h = rrf([f, vv]);
    const t4 = performance.now();
    lat.fts.push(t1 - t0);
    lat.embed.push(t2 - t1);
    lat.vec.push(t3 - t2);
    lat.hybrid.push(t4 - t0);
    if (r === 0) {
      const ok = (ids: number[]) =>
        ids.slice(0, 5).some((id) => (pathOf.get(id) as { path: string }).path.startsWith(expect));
      hits.fts += Number(ok(f));
      hits.vec += Number(ok(vv));
      hits.hybrid += Number(ok(h));
      const top = h[0] === undefined ? '—' : (pathOf.get(h[0]) as { title: string }).title;
      console.log(`  ${ok(h) ? '✓' : '✗'} ${q}  →  ${top}`);
    }
  }
}
const row = (k: keyof typeof lat) =>
  `${k.padEnd(7)} p50 ${ms(pct(lat[k], 50)).padStart(9)}  p95 ${ms(pct(lat[k], 95)).padStart(9)}`;
console.log(`\nlatencia (${QUERIES.length * ROUNDS} consultas):`);
for (const k of Object.keys(lat) as (keyof typeof lat)[]) console.log('  ' + row(k));
console.log(
  `\nacierto en top-5 (${QUERIES.length} consultas): FTS5 ${hits.fts} · vectores ${hits.vec} · híbrido RRF ${hits.hybrid}`,
);
console.log(`memoria RSS: ${(process.memoryUsage().rss / 1024 / 1024).toFixed(0)} MB`);
