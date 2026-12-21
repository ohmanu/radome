import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { findProjectRoot } from '@radome/config';
import type { MemoryTool, RadEvent, RadomeConfig, SectionRef, StoredEvent } from '@radome/protocol';
import { Knowledge, watchProject, WorkerEmbedder, type Embedder, type Git } from '@radome/knowledge';

/** Default tokens of memory one agent may be served, unless `memory.budget` says otherwise. */
export const DEFAULT_AGENT_BUDGET = 20_000;
/** Most a single answer may take: a search page or one section. */
export const ANSWER_BUDGET = { search: 1_500, read: 4_000 };

export class NoProject extends Error {}

export interface MemoryHubOptions {
  home: string;
  emit: (e: RadEvent) => StoredEvent;
  /** The project's configuration (`memory.*`), if it has a valid one. */
  config: (root: string) => RadomeConfig | undefined;
  /** Embeddings (tests pass a fake or `null` for none). Default: the ONNX worker. */
  embedder?: Embedder | null | undefined;
  /** Follow file changes (off in tests). */
  watch?: boolean | undefined;
  git?: Git | undefined;
  now?: () => number;
}

interface Open {
  k: Knowledge;
  ready: Promise<{ changed: number; ms: number }>;
  stop: () => void;
}

/**
 * The memory of every project radomed has been asked about: one index per project root, opened
 * on first use, kept current by a watcher. The embedding worker is shared and starts only when
 * a project with `memory.embeddings: local` (the default) needs it.
 */
export class MemoryHub {
  private readonly o: MemoryHubOptions;
  private readonly open = new Map<string, Open>();
  private worker: Embedder | undefined;

  constructor(o: MemoryHubOptions) {
    this.o = o;
  }

  /** The project folder for a directory: the nearest one with `.radome/`. */
  rootFor(dir: string): string {
    const root = findProjectRoot(dir);
    if (!root)
      throw new NoProject(
        `no hay un proyecto de RADOME en ${resolve(dir)}: ejecuta rad init para darle memoria`,
      );
    return root;
  }

  private embedderFor(root: string): Embedder | undefined {
    if (this.o.embedder === null) return undefined;
    if (this.o.config(root)?.memory?.embeddings === 'off') return undefined;
    if (this.o.embedder) return this.o.embedder;
    const model = this.o.config(root)?.memory?.model;
    this.worker ??= new WorkerEmbedder({ model, cacheDir: join(this.o.home, 'models') });
    return this.worker;
  }

  /** The open index of a project, indexed at least once. */
  async get(root: string): Promise<Knowledge> {
    let o = this.open.get(root.toLowerCase());
    if (!o) {
      const k = new Knowledge({
        root,
        embedder: this.embedderFor(root),
        project: this.o.config(root)?.project,
        ...(this.o.git ? { git: this.o.git } : {}),
        ...(this.o.now ? { now: this.o.now } : {}),
      });
      const ready = this.reindex(k);
      const w =
        this.o.watch === false
          ? undefined
          : watchProject(root, { onChange: (paths) => void this.changed(k, paths) });
      o = { k, ready, stop: () => w?.close() };
      this.open.set(root.toLowerCase(), o);
    }
    await o.ready;
    return o.k;
  }

  /** `rad memory reindex`: the first indexing when the project was not open yet, another pass otherwise. */
  async reindexRoot(root: string, full = false): Promise<{ k: Knowledge; changed: number; ms: number }> {
    const fresh = !this.open.has(root.toLowerCase());
    const k = await this.get(root);
    const r = fresh && !full ? await this.open.get(root.toLowerCase())!.ready : await this.reindex(k, full);
    return { k, ...r };
  }

  async reindex(k: Knowledge, full = false): Promise<{ changed: number; ms: number }> {
    const r = await k.reindex({ full });
    this.indexed(k, r.changed, r.ms);
    return r;
  }

  private async changed(k: Knowledge, paths: string[]) {
    const t = performance.now();
    try {
      const changed = await k.update(paths);
      if (changed) this.indexed(k, changed, performance.now() - t);
    } catch {
      /* a file that vanished mid-read: the next change catches up */
    }
  }

  private indexed(k: Knowledge, changed: number, ms: number) {
    if (!changed) return;
    const s = k.stats();
    this.o.emit({
      type: 'memory.indexed',
      root: k.root,
      files: s.files,
      sections: s.sections,
      changed,
      corpusTokens: s.corpusTokens,
      mapTokens: s.mapTokens,
      ms: Math.round(ms),
    });
  }

  /** Tokens an agent may still be served. */
  budgetLeft(root: string, served: number | undefined): number {
    return (this.o.config(root)?.memory?.budget ?? DEFAULT_AGENT_BUDGET) - (served ?? 0);
  }

  /** Log a query (metrics) and record it as an event (the agent's memory tokens, the HUD). */
  record(
    k: Knowledge,
    q: {
      tool: 'search' | 'read_section' | 'related' | 'recall';
      query: string;
      hits: SectionRef[];
      tokens: number;
      ms: number;
      agentRunId?: string | undefined;
      sessionId?: string | undefined;
    },
  ): void {
    k.logQuery({ ...q, hits: q.hits.length });
    this.o.emit({
      type: 'memory.query',
      root: k.root,
      tool: q.tool,
      query: q.query.slice(0, 300),
      hits: q.hits.slice(0, 20),
      tokensServed: q.tokens,
      ms: Math.round(q.ms * 10) / 10,
      ...(q.agentRunId ? { agentRunId: q.agentRunId } : {}),
      ...(q.sessionId ? { sessionId: q.sessionId } : {}),
    });
  }

  /**
   * Close the index of every task worktree (`.radome/worktrees/…`) that no open session works
   * in: the worktree is usually removed next, and an open index keeps its files locked. Another
   * query opens it again. Returns the roots it closed.
   */
  releaseUnused(inUse: readonly string[]): string[] {
    const norm = (p: string) => resolve(p).replace(/\\/g, '/').toLowerCase();
    const dirs = inUse.map(norm);
    const closed: string[] = [];
    for (const [key, o] of this.open) {
      const root = norm(o.k.root);
      if (!root.includes('/.radome/worktrees/')) continue;
      if (dirs.some((d) => d === root || d.startsWith(`${root}/`))) continue;
      o.stop();
      o.k.close();
      this.open.delete(key);
      closed.push(o.k.root);
    }
    return closed;
  }

  close(): void {
    for (const o of this.open.values()) {
      o.stop();
      o.k.close();
    }
    this.open.clear();
    this.worker?.close();
  }
}

/** Memory tools of a role: its own list, or the kit's default. */
export function roleTools(
  roles:
    | {
        defaults: { memory_tools: string[] };
        roles: Partial<Record<string, { memory_tools?: string[] | undefined }>>;
      }
    | undefined,
  role: string,
): MemoryTool[] {
  const list = roles?.roles[role]?.memory_tools ??
    roles?.defaults.memory_tools ?? ['search', 'read_section', 'related', 'recall'];
  return list.filter((t): t is MemoryTool =>
    ['search', 'read_section', 'related', 'remember', 'recall'].includes(t),
  );
}

/** Where radome-memory's entry point is (resolved, so it works from any working folder). */
export function mcpEntry(): string {
  // The installed app runs bundles: each entry point is next to the others (scripts/sidecar.ts).
  if (process.env['RADOME_ENTRY_MEMORY']) return process.env['RADOME_ENTRY_MEMORY'];
  return join(
    dirname(createRequire(import.meta.url).resolve('@radome/mcp-memory/package.json')),
    'src',
    'main.ts',
  );
}
