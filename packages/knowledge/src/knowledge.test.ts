import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { chunkCode } from './code.ts';
import { nextRequest } from './embed-queue.ts';
import { hashEmbedder } from './embedder.ts';
import { indexable } from './files.ts';
import { ftsExpression, Knowledge, MemoryError, rrf } from './knowledge.ts';
import { buildMap, type MapFile } from './map.ts';
import { chunkMarkdown, estimateTokens, markdownLinks, slugify } from './sections.ts';

const dirs: string[] = [];
const open: Knowledge[] = [];
afterEach(() => {
  for (const k of open.splice(0))
    try {
      k.close();
    } catch {
      /* already closed */
    }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const knowledge = (o: ConstructorParameters<typeof Knowledge>[0]) => {
  const k = new Knowledge(o);
  open.push(k);
  return k;
};

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'radome-kn-'));
  dirs.push(root);
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), text);
  }
  return root;
}

const noGit = () => undefined;

const FILES = {
  'README.md': '# Demo\n\nProyecto de prueba para la memoria compartida.\n',
  'docs/auth.md': [
    '# Autenticación',
    '',
    'Cómo se autentica un cliente contra el daemon.',
    '',
    '## Token',
    '',
    'El cliente envía el token en daemon.hello; ver [la arquitectura](arch.md#decisión).',
    '',
    '```bash',
    '# esto no es un encabezado',
    '```',
  ].join('\n'),
  'docs/arch.md':
    '# Arquitectura\n\n## Decisión\n\nCliente y daemon por WebSocket local con event sourcing.\n',
  'src/tokens.ts': [
    '/** Comprueba el token de un cliente. */',
    'export function checkToken(token: string): boolean {',
    '  return token.length > 0;',
    '}',
    '',
    'const local = 1;',
    '',
    'export class Vault {',
    '  /** Guarda un secreto. */',
    '  put(key: string) {}',
    '}',
  ].join('\n'),
  'node_modules/x/readme.md': '# no',
  'pnpm-lock.yaml': 'lockfileVersion: 9',
};

describe('sections', () => {
  it('cuts Markdown by heading, ignores fenced headings and keeps the breadcrumb', () => {
    const s = chunkMarkdown('docs/auth.md', FILES['docs/auth.md']);
    expect(s.map((x) => x.anchor)).toEqual(['autenticación', 'token']);
    expect(s[1]!.heading).toBe('docs/auth.md › Autenticación › Token');
    expect(s[1]!.body).toContain('# esto no es un encabezado');
    expect(s[0]!.summary).toBe('Cómo se autentica un cliente contra el daemon.');
    expect(s[1]!.links).toEqual(['docs/arch.md#decisión']);
  });

  it('keeps a short section and leaves out one with only its heading', () => {
    const s = chunkMarkdown(
      'docs/a.md',
      '# Arranque\n\nCómo arranca.\n\n## Vacía\n\n---\n\n## Puerto\n\nEl 47400.\n',
    );
    expect(s.map((x) => x.anchor)).toEqual(['arranque', 'puerto']);
    expect(s[1]!.summary).toBe('El 47400.');
  });

  it('makes GitHub anchors and resolves relative links', () => {
    expect(slugify('ADR-0004 · Memoria: índice')).toBe('adr-0004--memoria-índice');
    expect(markdownLinks('docs/a/b.md', '[x](../c.md) [y](https://e.com) [z](#top)')).toEqual([
      'docs/c.md',
      'docs/a/b.md#top',
    ]);
    expect(estimateTokens('12345678')).toBe(2);
  });

  it('maps code symbols with their doc comment, members included', async () => {
    const s = await chunkCode('src/tokens.ts', FILES['src/tokens.ts']);
    expect(s.map((x) => x.anchor)).toEqual(['checkToken', 'Vault', 'Vault.put']);
    expect(s[0]).toMatchObject({
      kind: 'symbol',
      summary: 'Comprueba el token de un cliente.',
      startLine: 1,
      endLine: 4,
    });
    expect(s[2]!.summary).toBe('Guarda un secreto.');
  });

  it('maps Python and Rust too', async () => {
    const py = await chunkCode(
      'a.py',
      'class A:\n    """Una clase."""\n    def f(self):\n        pass\n\ndef g():\n    return 1\n',
    );
    expect(py.map((x) => x.anchor)).toEqual(['A', 'A.f', 'g']);
    expect(py[0]!.summary).toBe('Una clase.');
    const rs = await chunkCode(
      'a.rs',
      '/// Suma.\npub fn add(a: i32) -> i32 { a }\nstruct S;\nimpl S { fn m(&self) {} }\n',
    );
    expect(rs.map((x) => x.anchor)).toEqual(['add', 'S', 'S-1', 'S.m']);
    expect(rs[0]!.summary).toBe('Suma.');
  });

  it('maps Go, Java and C#', async () => {
    const go = await chunkCode(
      'srv/server.go',
      'package srv\n\n// Server sirve el puerto.\ntype Server struct{ port int }\n\n// Start arranca.\nfunc (s *Server) Start() error { return nil }\n\nfunc New(port int) *Server { return nil }\n\nconst Max = 3\n',
    );
    expect(go.map((x) => x.anchor)).toEqual(['Server', 'Server.Start', 'New', 'Max']);
    expect(go[0]!.summary).toBe('Server sirve el puerto.');
    expect(go[1]!.summary).toBe('Start arranca.');
    const java = await chunkCode(
      'src/Server.java',
      'package a;\nimport x.Y;\n\n/** Un servidor. */\npublic class Server {\n  public Server() {}\n  /** Arranca. */\n  public void start(int port) { }\n}\ninterface Runner { void run(); }\n',
    );
    expect(java.map((x) => x.anchor)).toEqual(['Server', 'Server.start', 'Runner', 'Runner.run']);
    expect(java[0]!.summary).toBe('Un servidor.');
    expect(java[1]!.summary).toBe('Arranca.');
    const cs = await chunkCode(
      'App/Server.cs',
      'using System;\nnamespace App.Core {\n  /// <summary>Un servidor.</summary>\n  public class Server {\n    public Server() {}\n    /// <summary>Arranca.</summary>\n    public void Start(int port) { }\n  }\n}\nnamespace Other;\npublic record P(int X);\npublic struct S { public int M() => 1; }\n',
    );
    expect(cs.map((x) => x.anchor)).toEqual(['Server', 'Server.Start', 'P', 'S', 'S.M']);
    expect(cs[0]!.summary).toBe('Un servidor.');
    expect(cs[1]!.summary).toBe('Arranca.');
    expect(['a.go', 'B.java', 'C.cs'].every(indexable)).toBe(true);
  });

  it('indexes docs, code and config, but not dependencies or lock files', () => {
    expect(['README.md', 'src/a.ts', 'kit/x.yaml'].every(indexable)).toBe(true);
    expect(
      ['node_modules/x/a.md', 'pnpm-lock.yaml', '.radome/memory/INDEX.md', 'a.png'].some(indexable),
    ).toBe(false);
  });
});

describe('search helpers', () => {
  it('builds an OR prefix query without accents and fuses rankings', () => {
    expect(ftsExpression('¿Cómo se autentica?')).toBe('"autentica"*');
    expect(ftsExpression('qué es')).toBe('"que"* OR "es"*');
    expect(ftsExpression('!!')).toBe('');
    expect(
      rrf([
        [1, 2, 3],
        [3, 1],
      ]).map((x) => x.id),
    ).toEqual([1, 3, 2]);
  });
});

describe('Knowledge', () => {
  it('indexes a project, searches by section and reads within a budget', async () => {
    const root = project(FILES);
    const k = knowledge({ root, git: noGit });
    const r = await k.reindex();
    expect(r.changed).toBe(4);
    const s = await k.search('autentica cliente daemon');
    expect(s.mode).toBe('lexical');
    expect(s.hits[0]!.ref).toBe('docs/auth.md#autenticación');
    expect(s.tokens).toBeGreaterThan(0);
    const scoped = await k.search('comprueba token', { scope: 'src/', kind: 'symbol', k: 1 });
    expect(scoped.hits.map((h) => h.ref)).toEqual(['src/tokens.ts#checkToken']);
    expect((await k.search('token', { kind: 'doc' })).hits.every((h) => h.kind === 'doc')).toBe(true);
    const tight = await k.search('token cliente', { budget: 45 });
    expect(tight.hits.length).toBe(1);
    expect(tight.cut).toBeGreaterThan(0);
    const sec = k.read('docs/auth.md#token');
    expect(sec.body).toContain('daemon.hello');
    expect(k.read('docs/auth.md#TOKEN').anchor).toBe('token');
    expect(k.read('docs/auth.md', 3)).toMatchObject({ anchor: 'autenticación', truncated: true });
    expect(() => k.read('docs/auth.md#nada')).toThrow(MemoryError);
    expect(() => k.read('docs/auth.md#nada')).toThrow('docs/auth.md#token');
    expect(k.related('docs/auth.md#token').map((h) => h.ref)).toEqual([
      'docs/arch.md#decisión',
      'docs/auth.md#autenticación',
    ]);
    expect(k.related('docs/arch.md#decisión').map((h) => h.ref)).toContain('docs/auth.md#token');
    k.close();
  });

  it("explores the index and a section's neighbourhood, and lets a person edit facts (RF-M6-08)", async () => {
    const root = project(FILES);
    const k = knowledge({ root, git: noGit });
    await k.reindex();
    const o = k.outline();
    expect(o.sections).toEqual([]);
    expect(o.files.find((f) => f.path === 'docs/auth.md')).toMatchObject({ kind: 'doc', sections: 2 });
    expect(k.outline('./docs/auth.md').sections.map((h) => h.ref)).toEqual([
      'docs/auth.md#autenticación',
      'docs/auth.md#token',
    ]);
    const f = k.remember({ text: 'El token caduca al reiniciar', evidence: 'docs/auth.md' });
    k.remember({ text: 'Nada que ver', evidence: 'otro.md' });
    const n = k.neighbours('docs/auth.md#token');
    expect(n.center).toMatchObject({ ref: 'docs/auth.md#token', score: 0 });
    expect(n.links.map((l) => [l.hit.ref, l.relation])).toEqual([
      ['docs/arch.md#decisión', 'links'],
      ['docs/auth.md#autenticación', 'near'],
    ]);
    expect(n.facts.map((x) => x.id)).toEqual([f.id]);
    expect(k.neighbours('docs/arch.md#decisión').links).toContainEqual(
      expect.objectContaining({ relation: 'linked_by' }),
    );
    expect(k.editFact(f.id, { text: '  El token caduca al reiniciar radomed ' })).toMatchObject({
      text: 'El token caduca al reiniciar radomed',
      evidence: 'docs/auth.md',
    });
    expect(k.recall({ topic: 'radomed' }).map((x) => x.id)).toEqual([f.id]);
    expect(k.editFact(f.id, { text: 'x', evidence: '' })).not.toHaveProperty('evidence');
    expect(() => k.editFact(f.id, { text: ' ' })).toThrow('vacío');
    expect(() => k.editFact('f-99', { text: 'y' })).toThrow('no existe');
    k.close();
  });

  it('reindexes only what changed and follows deletions', async () => {
    const root = project(FILES);
    const k = knowledge({ root, git: noGit });
    await k.reindex();
    expect((await k.reindex()).changed).toBe(0);
    writeFileSync(
      join(root, 'docs/arch.md'),
      '# Arquitectura\n\n## Decisión\n\nAhora con colas de mensajes persistentes.\n',
    );
    unlinkSync(join(root, 'README.md'));
    expect(await k.update(['docs/arch.md', 'README.md', 'node_modules/x/readme.md'])).toBe(2);
    expect((await k.search('colas mensajes')).hits[0]!.ref).toBe('docs/arch.md#decisión');
    expect((await k.search('Proyecto de prueba')).hits.map((h) => h.path)).not.toContain('README.md');
    expect(k.stats().files).toBe(3);
    k.close();
  });

  it('writes a knowledge map under 2 k tokens and keeps the index out of git', async () => {
    const root = project(FILES);
    const k = knowledge({ root, git: noGit, project: 'demo' });
    await k.reindex();
    const m = k.map();
    expect(m.text).toContain('# Mapa de conocimiento · demo');
    expect(m.text).toContain('auth.md — Autenticación');
    expect(m.text).toContain('tokens.ts (checkToken, Vault)');
    expect(m.tokens).toBeLessThanOrEqual(2000);
    expect(readFileSync(join(root, '.radome/memory/INDEX.md'), 'utf8')).toBe(m.text);
    expect(readFileSync(join(root, '.radome/memory/.gitignore'), 'utf8')).toContain('*');
    k.close();
  });

  it('fuses vectors with BM25 when there is an embedder, and embeds only what changed', async () => {
    const root = project(FILES);
    const embedder = hashEmbedder();
    let calls = 0;
    const counted = {
      ...embedder,
      embed: (t: string[], kind: 'query' | 'passage') => (
        (calls += kind === 'passage' ? t.length : 0),
        embedder.embed(t, kind)
      ),
    };
    const k = knowledge({ root, git: noGit, embedder: counted });
    await k.reindex();
    await k.settled();
    const st = k.stats();
    expect(st.vectors).toBe('on');
    expect(st.embedded).toBe(st.sections);
    expect(calls).toBe(st.sections);
    const s = await k.search('websocket event sourcing');
    expect(s.mode).toBe('hybrid');
    expect(s.hits[0]!.ref).toBe('docs/arch.md#decisión');
    writeFileSync(
      join(root, 'docs/arch.md'),
      '# Arquitectura\n\n## Decisión\n\nCliente y daemon por WebSocket local, sin colas.\n',
    );
    await k.update(['docs/arch.md']);
    await k.settled();
    expect(calls).toBe(st.sections + 1);
    k.close();
  });

  it('answers with BM25 alone while the model is still loading', async () => {
    const root = project(FILES);
    const embedder = hashEmbedder();
    let slow = false;
    const k = knowledge({
      root,
      git: noGit,
      queryWaitMs: 20,
      embedder: {
        ...embedder,
        embed: async (t, kind) => {
          if (slow) await new Promise((r) => setTimeout(r, 200));
          return embedder.embed(t, kind);
        },
      },
    });
    await k.reindex();
    await k.settled();
    slow = true;
    const s = await k.search('websocket event sourcing');
    expect(s.mode).toBe('lexical');
    expect(s.hits[0]!.ref).toBe('docs/arch.md#decisión');
    slow = false;
    expect((await k.search('websocket')).mode).toBe('hybrid');
  });

  it('keeps the vector of a late query for the next time it is asked', async () => {
    const root = project(FILES);
    const embedder = hashEmbedder();
    let slow = false;
    let queries = 0;
    const k = knowledge({
      root,
      git: noGit,
      queryWaitMs: 20,
      embedder: {
        ...embedder,
        embed: async (t, kind) => {
          if (kind === 'query') queries += 1;
          if (slow) await new Promise((r) => setTimeout(r, 60));
          return embedder.embed(t, kind);
        },
      },
    });
    await k.reindex();
    await k.settled();
    slow = true;
    expect((await k.search('websocket event sourcing')).mode).toBe('lexical');
    await new Promise((r) => setTimeout(r, 80));
    expect((await k.search('  WebSocket event sourcing ')).mode).toBe('hybrid');
    expect(queries).toBe(1);
  });

  it('serves queries before passage batches in the embeddings process', () => {
    const q = [
      { id: 1, kind: 'passage' as const },
      { id: 2, kind: 'passage' as const },
      { id: 3, kind: 'query' as const },
      { id: 4, kind: 'query' as const },
    ];
    expect(
      [nextRequest(q), nextRequest(q), nextRequest(q), nextRequest(q), nextRequest(q)].map((r) => r?.id),
    ).toEqual([3, 4, 1, 2, undefined]);
  });

  it('waits a little for a model that is loading, and never past its limit', async () => {
    const root = project(FILES);
    const embedder = hashEmbedder();
    let loaded = true;
    let loadMs = 0;
    const queries: string[] = [];
    const k = knowledge({
      root,
      git: noGit,
      coldWaitMs: 100,
      embedder: {
        ...embedder,
        ready: () => loaded,
        embed: async (t, kind) => {
          if (kind === 'query') queries.push(t[0]!);
          if (!loaded) await new Promise((r) => setTimeout(r, loadMs));
          return embedder.embed(t, kind);
        },
      },
    });
    await k.reindex();
    await k.settled();
    // The first search after a while: the model loads within the wait, and the search is hybrid.
    loaded = false;
    loadMs = 20;
    expect((await k.search('websocket')).mode).toBe('hybrid');
    // A model that takes longer (its first download): BM25 alone, and its vector serves the next.
    loadMs = 400;
    const t = performance.now();
    expect((await k.search('token daemon')).mode).toBe('lexical');
    expect(performance.now() - t).toBeLessThan(300);
    await new Promise((r) => setTimeout(r, 450));
    expect((await k.search('token daemon')).mode).toBe('hybrid');
    expect(queries).toEqual(['websocket', 'token daemon']);
  });

  it('clears once the fact listings the MEMORY view used to log', async () => {
    const root = project(FILES);
    const first = knowledge({ root, git: noGit });
    first.logQuery({ tool: 'recall', query: '', hits: 0, tokens: 0, ms: 1 });
    first.logQuery({ tool: 'recall', query: 'puerto', hits: 0, tokens: 0, ms: 1 });
    first.close();
    // An index from before the fix: its mark is not there yet.
    const db = new DatabaseSync(join(root, '.radome', 'memory', 'index.db'));
    db.exec("delete from meta where key = 'query_log_v2'");
    db.close();
    const k = knowledge({ root, git: noGit });
    expect(k.stats().queries).toBe(1);
    k.logQuery({ tool: 'recall', query: '', hits: 0, tokens: 0, ms: 1 });
    k.close();
    expect(knowledge({ root, git: noGit }).stats().queries).toBe(2);
  });

  it('remembers facts with provenance, recalls, promotes and forgets them', async () => {
    let now = Date.parse('2026-12-09T10:00:00Z');
    const root = project(FILES);
    const k = knowledge({
      root,
      git: (a) => (a[0] === 'rev-parse' ? 'abc1234\n' : undefined),
      now: () => now,
    });
    const f = k.remember({
      text: 'El daemon usa el puerto 47400 en pruebas',
      evidence: 'ws-server.ts',
      sessionId: 's1',
      agentRunId: 'analyst-1',
      ttlDays: 1,
    });
    expect(f).toMatchObject({
      id: 'f-1',
      scope: 'session',
      sha: 'abc1234',
      agentRunId: 'analyst-1',
      expiresAt: '2026-12-10T10:00:00.000Z',
    });
    k.remember({ text: 'Otra sesión', sessionId: 's2' });
    expect(k.recall({ sessionId: 's1' }).map((x) => x.id)).toEqual(['f-1']);
    expect(k.recall({ topic: 'puerto del daemon' }).map((x) => x.id)).toEqual(['f-1']);
    expect(k.stats().facts).toEqual({ session: 2, project: 0 });
    expect(k.promote('f-1')).toMatchObject({ scope: 'project' });
    expect(k.map().text).toContain('1 hechos aprobados');
    now += 3 * 86_400_000;
    expect(k.recall({ sessionId: 's3' }).map((x) => x.id)).toEqual(['f-1']);
    expect(k.stats().facts).toEqual({ session: 1, project: 1 });
    k.forget('f-1');
    expect(k.recall().map((x) => x.id)).toEqual(['f-2']);
    expect(() => k.fact('f-1')).toThrow('no existe el hecho f-1');
    expect(() => k.remember({ text: '  ' })).toThrow('vacío');
    k.close();
  });

  it('keeps metrics: latency percentiles, documentation gaps and most read sections', async () => {
    const root = project(FILES);
    const k = knowledge({ root, git: noGit });
    await k.reindex();
    k.logQuery({ tool: 'search', query: 'kubernetes', hits: 0, tokens: 0, ms: 2 });
    k.logQuery({ tool: 'search', query: 'token', hits: 2, tokens: 40, ms: 4 });
    k.logQuery({ tool: 'read_section', query: 'docs/auth.md#token', hits: 1, tokens: 30, ms: 1 });
    k.logQuery({ tool: 'read_section', query: 'docs/auth.md#token', hits: 1, tokens: 30, ms: 1 });
    const st = k.stats();
    expect(st).toMatchObject({ queries: 4, emptyQueries: 1, tokensServed: 100, p95Ms: 4 });
    expect(st.gaps.map((g) => g.query)).toEqual(['kubernetes']);
    expect(st.top).toEqual([{ ref: 'docs/auth.md#token', reads: 2 }]);
    k.close();
  });
});

describe('map', () => {
  it('drops detail until it fits the budget', () => {
    const files: MapFile[] = Array.from({ length: 300 }, (_, i) => ({
      path: `docs/area${i % 30}/doc${i}.md`,
      kind: 'doc',
      title: `Documento ${i} con un título largo`,
      summary: 'Un resumen de una frase que explica para qué sirve este documento en el proyecto.',
      symbols: [],
    }));
    const text = buildMap({
      project: 'p',
      date: '2026-12-09',
      files,
      sections: 900,
      corpusTokens: 400_000,
      projectFacts: 0,
    });
    expect(estimateTokens(text)).toBeLessThanOrEqual(2000);
    expect(text).toContain('## docs/area0/');
  });
});
