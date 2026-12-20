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

function doc(r: () => number, f: number, version = 0) {
  const out = [`# Documento ${f}${version ? ` v${version}` : ''}`, '', paragraph(r, 30), ''];
  for (let s = 1; s < SECTIONS_PER_FILE; s++)
    out.push(`## Apartado ${f}-${s}`, '', paragraph(r, 40), '', paragraph(r, 25), '');
  return out.join('\n');
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};
const round = (x: number) => Math.round(x * 10) / 10;

export async function benchMemory(
  o: { sections?: number; vectors?: boolean; model?: boolean } = {},
): Promise<MemoryBench> {
  const files = Math.ceil((o.sections ?? 10_000) / SECTIONS_PER_FILE);
  const root = mkdtempSync(join(tmpdir(), 'radome-bench-'));
  const r = rng(42);
  mkdirSync(join(root, 'docs'));
  for (let f = 0; f < files; f++) writeFileSync(join(root, 'docs', `d${f}.md`), doc(r, f));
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
      const f = Math.floor(r() * files);
      writeFileSync(join(root, 'docs', `d${f}.md`), doc(r, f, i));
      t = performance.now();
      await k.update([`docs/d${f}.md`]);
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
    vectors: process.argv.includes('--vectors'),
    model: process.argv.includes('--model'),
  });
  console.log(process.argv.includes('--json') ? JSON.stringify(res) : res);
}
