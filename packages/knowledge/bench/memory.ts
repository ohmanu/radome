/**
 * Banco de RNF-02: búsqueda p95 < 150 ms sobre 10 000 secciones y reindexado incremental < 2 s
 * por fichero. Genera un proyecto sintético, lo indexa y mide.
 *
 *   node packages/knowledge/bench/memory.ts [--sections 10000] [--json]
 *
 * Con `--vectors` añade un embedder determinista (hash, 384 dimensiones) para medir también la
 * búsqueda híbrida (BM25 + sqlite-vec + RRF) sin cargar el modelo real. Con `--model` usa el
 * modelo real de radomed (de `~/.radome/models`, que ya debe estar descargado) y mide las
 * búsquedas mientras sigue calculando vectores de secciones, que es el caso que se pasaba de 150 ms.
 * Con `--files 5000` reparte las secciones en ese número de ficheros, la mitad código TypeScript
 * (tree-sitter) y la mitad Markdown, en carpetas de 100: mide un repositorio grande, no solo un
 * índice grande.
 */
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashEmbedder, WorkerEmbedder, type Embedder } from '../src/embedder.ts';
import { Knowledge } from '../src/knowledge.ts';

export interface MemoryBench {
  sections: number;
  files: number;
  indexMs: number;
  search: { mode: string; hybrid: number; p50: number; p95: number; max: number; queries: number };
  updateMs: { p50: number; max: number };
}

const WORDS = (
  'agente memoria sesión tarea flujo daemon credencial política terminal motor rama revisión verificación ' +
  'índice sección búsqueda vector token contexto skill plantilla puerta aprobación evento registro grafo ' +
  'oficina sprite capa pestaña ventana arranque latencia caché consulta resumen hecho evidencia proyecto ' +
  'worker proceso socket origen cifrado firma instalador actualización canal métrica umbral presupuesto'
).split(' ');

/** Deterministic pseudo-random numbers, so every run indexes the same corpus. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function paragraph(r: () => number, n: number) {
  return Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ') + '.';
}

const SECTIONS_PER_FILE = 20;

function doc(r: () => number, f: number, version = 0, per = SECTIONS_PER_FILE) {
  const out = [`# Documento ${f}${version ? ` v${version}` : ''}`, '', paragraph(r, 30), ''];
  for (let s = 1; s < per; s++)
    out.push(`## Apartado ${f}-${s}`, '', paragraph(r, 40), '', paragraph(r, 25), '');
  return out.join('\n');
}

/** A TypeScript module: one documented function per section. */
function code(r: () => number, f: number, version = 0, per = SECTIONS_PER_FILE) {
  const out: string[] = [];
  for (let s = 0; s < per; s++)
    out.push(
      `/** ${paragraph(r, 12)} */`,
      `export function f${f}_${s}${version ? `_v${version}` : ''}(x: number): number {`,
      `  // ${paragraph(r, 20)}`,
      `  return x + ${s};`,
      '}',
      '',
    );
  return out.join('\n');
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};
const round = (x: number) => Math.round(x * 10) / 10;

export async function benchMemory(
  o: { sections?: number; files?: number; vectors?: boolean; model?: boolean } = {},
): Promise<MemoryBench> {
  const total = o.sections ?? 10_000;
  const files = o.files ?? Math.ceil(total / SECTIONS_PER_FILE);
  const per = Math.max(1, Math.ceil(total / files));
  const mixed = o.files !== undefined;
  const root = mkdtempSync(join(tmpdir(), 'radome-bench-'));
  const r = rng(42);
  // Markdown in docs/; with --files, every other file is TypeScript, 100 per folder.
  const pathOf = (f: number) =>
    mixed ? `src/m${Math.floor(f / 100)}/${f % 2 ? `c${f}.ts` : `d${f}.md`}` : `docs/d${f}.md`;
  const write = (f: number, version = 0) => {
    const path = pathOf(f);
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(
      join(root, path),
      path.endsWith('.ts') ? code(r, f, version, per) : doc(r, f, version, per),
    );
    return path;
  };
  for (let f = 0; f < files; f++) write(f);
  const embedder: Embedder | undefined = o.model
    ? new WorkerEmbedder({ cacheDir: join(homedir(), '.radome', 'models') })
    : o.vectors
      ? hashEmbedder(384)
      : undefined;
  // With the real model, the default wait: what an agent gets from radomed.
  const k = new Knowledge({
    root,
    git: () => undefined,
    embedder,
    ...(o.model ? {} : { queryWaitMs: 1000 }),
  });
  try {
    let t = performance.now();
    await k.reindex();
    if (o.vectors) await k.embedPending();
    if (o.model) {
      // Load the model and embed a first batch; the rest keeps going while we search.
      await embedder!.embed(['calentar'], 'query');
      await new Promise((r) => setTimeout(r, 3000));
    }
    const indexMs = performance.now() - t;
    const sections = k.stats().sections;

    const qr = rng(7);
    const queries = Array.from({ length: 200 }, () => paragraph(qr, 1 + Math.floor(qr() * 4)).slice(0, -1));
    for (const q of queries.slice(0, 10)) await k.search(q); // calentar sentencias y caché
    const times: number[] = [];
    let mode = '';
    let hybrid = 0;
    for (const q of queries) {
      t = performance.now();
      const res = await k.search(q, { k: 8 });
      times.push(performance.now() - t);
      mode = res.mode;
      if (res.mode === 'hybrid') hybrid += 1;
    }

    const updates: number[] = [];
    for (let i = 1; i <= 10; i++) {
      const path = write(Math.floor(r() * files), i);
      t = performance.now();
      await k.update([path]);
      updates.push(performance.now() - t);
    }

    return {
      sections,
      files,
      indexMs: Math.round(indexMs),
      search: {
        mode,
        hybrid: round((hybrid / times.length) * 100),
        p50: round(pct(times, 50)),
        p95: round(pct(times, 95)),
        max: round(Math.max(...times)),
        queries: times.length,
      },
      updateMs: { p50: round(pct(updates, 50)), max: round(Math.max(...updates)) },
    };
  } finally {
    k.close();
    embedder?.close();
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/').replace(/^\//, '')}`) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const res = await benchMemory({
    sections: Number(arg('--sections') ?? 10_000),
    ...(arg('--files') ? { files: Number(arg('--files')) } : {}),
    vectors: process.argv.includes('--vectors'),
    model: process.argv.includes('--model'),
  });
  console.log(process.argv.includes('--json') ? JSON.stringify(res) : res);
}
