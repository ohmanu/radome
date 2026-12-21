/**
 * Relevancia de la memoria con consultas reales de agentes: qué tal coloca la búsqueda la sección
 * que el agente acabó leyendo.
 *
 *   node packages/knowledge/bench/relevance.ts [--root .] [--weights 6,2,2,1] [--grid] [--model] [--json]
 *
 * Los casos salen de dos sitios:
 * - el registro de consultas del índice del proyecto (`.radome/memory/index.db`): cada `search` de
 *   un agente seguido de sus `read_section` es un caso, y las secciones leídas son las relevantes;
 * - `relevance-cases.json`, junto a este fichero: casos escritos a mano para el repositorio de
 *   RADOME, con la misma forma.
 *
 * Indexa el proyecto en una base temporal y mide recall@5 y MRR@10. Sin más, solo BM25: los pesos
 * que se ajustan son los suyos, y `--grid` prueba varias combinaciones y las ordena por MRR. Con
 * `--model`, la búsqueda híbrida con el modelo real de radomed (de `~/.radome/models`, ya
 * descargado): es la que usan los agentes.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WorkerEmbedder, type Embedder } from '../src/embedder.ts';
import { DEFAULT_WEIGHTS, Knowledge, type Bm25Weights } from '../src/knowledge.ts';

export interface RelevanceCase {
  query: string;
  /** `path#anchor` of the relevant sections, or `path` for any section of that file. */
  relevant: string[];
  source: 'agents' | 'manual';
}

export interface RelevanceResult {
  weights: Bm25Weights;
  cases: number;
  recallAt5: number;
  mrr: number;
  misses: { query: string; relevant: string[]; got: string[] }[];
}

/** Agent searches followed by the sections they read, from a project's query log. */
export function harvest(dbPath: string): RelevanceCase[] {
  if (!existsSync(dbPath)) return [];
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db
      .prepare('select tool, query, agent_id from query_log where agent_id is not null order by agent_id, id')
      .all() as { tool: string; query: string; agent_id: string }[];
    const byQuery = new Map<string, Set<string>>();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      if (r.tool !== 'search' || !r.query.trim()) continue;
      for (let j = i + 1; j < rows.length; j++) {
        const n = rows[j]!;
        if (n.agent_id !== r.agent_id || n.tool !== 'read_section') break;
        const set = byQuery.get(r.query) ?? new Set<string>();
        set.add(n.query);
        byQuery.set(r.query, set);
      }
    }
    return [...byQuery].map(([query, refs]) => ({ query, relevant: [...refs], source: 'agents' as const }));
  } finally {
    db.close();
  }
}

export function manualCases(): RelevanceCase[] {
  const file = new URL('./relevance-cases.json', import.meta.url);
  return (JSON.parse(readFileSync(file, 'utf8')) as Omit<RelevanceCase, 'source'>[]).map((c) => ({
    ...c,
    source: 'manual' as const,
  }));
}

const hitsRef = (relevant: string[], ref: string) =>
  relevant.some((r) => (r.includes('#') ? r === ref : ref === r || ref.startsWith(`${r}#`)));

/** Index `root` once, then score every weight set on the same index. */
export async function benchRelevance(
  root: string,
  cases: RelevanceCase[],
  weightSets: Bm25Weights[] = [DEFAULT_WEIGHTS],
  o: { embedder?: Embedder | undefined } = {},
): Promise<RelevanceResult[]> {
  const tmp = mkdtempSync(join(tmpdir(), 'radome-relevance-'));
  const dbPath = join(tmp, 'index.db');
  const embedder = o.embedder;
  try {
    // The project's real git: what it ignores (builds, copies) is not indexed.
    const base = new Knowledge({ root, dbPath, embedder });
    await base.reindex();
    if (embedder) await base.embedPending();
    base.close();
    const out: RelevanceResult[] = [];
    for (const weights of weightSets) {
      // A vector that arrives late would make the run depend on the machine's load.
      const k = new Knowledge({ root, dbPath, weights, embedder, queryWaitMs: 30_000 });
      let found5 = 0;
      let rr = 0;
      const misses: RelevanceResult['misses'] = [];
      for (const c of cases) {
        const hits = (await k.search(c.query, { k: 10 })).hits;
        const refs = hits.map((h) => h.ref);
        const rank = refs.findIndex((ref) => hitsRef(c.relevant, ref));
        if (rank >= 0 && rank < 5) found5 += 1;
        if (rank >= 0) rr += 1 / (rank + 1);
        else misses.push({ query: c.query, relevant: c.relevant, got: refs.slice(0, 3) });
      }
      k.close();
      const n = Math.max(1, cases.length);
      out.push({
        weights,
        cases: cases.length,
        recallAt5: Math.round((found5 / n) * 1000) / 1000,
        mrr: Math.round((rr / n) * 1000) / 1000,
        misses,
      });
    }
    return out.sort((a, b) => b.mrr - a.mrr || b.recallAt5 - a.recallAt5);
  } finally {
    embedder?.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Weight sets around the default: title, heading and summary against the body. */
export function grid(): Bm25Weights[] {
  const out: Bm25Weights[] = [];
  for (const title of [1, 3, 6, 10])
    for (const heading of [1, 2, 4]) for (const summary of [1, 2, 4]) out.push([title, heading, summary, 1]);
  return out;
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/').replace(/^\//, '')}`) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const root = resolve(arg('--root') ?? '.');
  const cases = [...harvest(join(root, '.radome', 'memory', 'index.db')), ...manualCases()];
  const weights = arg('--weights')?.split(',').map(Number) as Bm25Weights | undefined;
  const res = await benchRelevance(
    root,
    cases,
    process.argv.includes('--grid') ? grid() : [weights ?? DEFAULT_WEIGHTS],
    process.argv.includes('--model')
      ? { embedder: new WorkerEmbedder({ cacheDir: join(homedir(), '.radome', 'models') }) }
      : {},
  );
  if (process.argv.includes('--json')) console.log(JSON.stringify(res));
  else {
    const agents = cases.filter((c) => c.source === 'agents').length;
    console.log(`${cases.length} casos (${agents} de agentes, ${cases.length - agents} a mano)`);
    for (const r of res.slice(0, 8))
      console.log(`pesos ${r.weights.join(',')}: recall@5 ${r.recallAt5} · MRR ${r.mrr}`);
    for (const m of res[0]!.misses)
      console.log(`  falla «${m.query}»: quería ${m.relevant.join(' | ')}; dio ${m.got.join(', ')}`);
  }
}
