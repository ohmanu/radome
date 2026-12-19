import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Turns text into unit vectors (cosine distance in sqlite-vec). */
export interface Embedder {
  readonly model: string;
  embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]>;
  /** False while the model is not loaded (a call would take ~1 s). Absent: always ready. */
  ready?(): boolean;
  close(): void;
}

export const DEFAULT_MODEL = 'Xenova/multilingual-e5-small';

/**
 * Deterministic bag-of-words embedder for tests: words hashed into `dim` buckets. Texts that
 * share words land close together, which is all the tests need.
 */
export function hashEmbedder(dim = 64): Embedder {
  return {
    model: `hash-${dim}`,
    embed: async (texts) =>
      texts.map((t) => {
        const v = new Float32Array(dim);
        for (const w of t
          .toLowerCase()
          .normalize('NFD')
          .replace(/\p{M}/gu, '')
          .split(/[^\p{L}\p{N}]+/u))
          if (w.length > 2) {
            let h = 2166136261;
            for (const c of w) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
            v[(h >>> 0) % dim]! += 1;
          }
        const n = Math.hypot(...v) || 1;
        return v.map((x) => x / n);
      }),
    close: () => undefined,
  };
}

interface Reply {
  id: number;
  data?: Float32Array;
  dim?: number;
  error?: string;
}

/**
 * Local ONNX embeddings (transformers.js) in a child process, as the F0 spike asked: the model
 * takes ~370 MB, so it stays out of radomed and is unloaded after a while without work.
 */
export class WorkerEmbedder implements Embedder {
  readonly model: string;
  private readonly cacheDir: string;
  private readonly idleMs: number;
  private readonly workerPath: string;
  private child: ChildProcess | undefined;
  /** The current child has answered once: its model is in memory. */
  private loaded = false;
  private seq = 0;
  private readonly pending = new Map<
    number,
    { resolve: (v: Float32Array[]) => void; reject: (e: Error) => void; n: number }
  >();
  private idle: NodeJS.Timeout | undefined;

  constructor(o: { model?: string | undefined; cacheDir: string; idleMs?: number; workerPath?: string }) {
    this.model = o.model ?? DEFAULT_MODEL;
    this.cacheDir = o.cacheDir;
    this.idleMs = o.idleMs ?? 10 * 60_000;
    this.workerPath =
      o.workerPath ??
      process.env['RADOME_ENTRY_EMBED'] ??
      fileURLToPath(new URL('./embed-worker.ts', import.meta.url));
  }

  embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]> {
    if (!texts.length) return Promise.resolve([]);
    const child = this.worker();
    clearTimeout(this.idle);
    this.seq += 1;
    const id = this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, n: texts.length });
      child.send({ id, texts, kind, model: this.model, cacheDir: this.cacheDir });
    });
  }

  ready(): boolean {
    return !!this.child && this.loaded;
  }

  close(): void {
    clearTimeout(this.idle);
    this.child?.kill();
    this.child = undefined;
    this.loaded = false;
  }

  private worker(): ChildProcess {
    if (this.child) return this.child;
    const child = fork(this.workerPath, [], {
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      windowsHide: true,
    });
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    child.on('message', (m: Reply) => {
      if (this.child === child && !m.error) this.loaded = true;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error || !m.data || !m.dim) p.reject(new Error(m.error ?? 'embedding vacío'));
      else {
        const dim = m.dim;
        p.resolve(Array.from({ length: p.n }, (_, i) => m.data!.slice(i * dim, (i + 1) * dim)));
      }
      if (!this.pending.size) this.idle = setTimeout(() => this.close(), this.idleMs).unref();
    });
    child.on('exit', (code) => {
      if (this.child === child) {
        this.child = undefined;
        this.loaded = false;
      }
      for (const p of this.pending.values())
        p.reject(
          new Error(
            `el proceso de embeddings terminó (${code ?? 'señal'}): ${stderr.trim().split('\n').at(-1) ?? ''}`,
          ),
        );
      this.pending.clear();
    });
    this.child = child;
    return child;
  }
}
