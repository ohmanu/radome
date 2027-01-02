import type { PtyInfo } from '@radome/protocol';
import { Scrollback } from './scrollback.ts';

export interface Disposable {
  dispose(): void;
}

/** Minimal PTY surface the daemon needs (node-pty compatible). */
export interface PtyProcess {
  readonly pid: number;
  onData(cb: (data: string) => void): Disposable;
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): Disposable;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export interface SpawnOptions {
  shell: string;
  args: string[];
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
}
export type PtyFactory = (o: SpawnOptions) => PtyProcess;

/** Whoever wants a PTY's output: one per client connection. */
export interface PtySubscriber {
  ptyData(id: string, data: string): void;
  ptyExit(id: string, exitCode: number, signal?: number): void;
}

export interface HubOptions {
  /** Output is coalesced for this long before it is sent (ms). */
  flushMs?: number;
  /** Flush at once when this many characters are buffered. */
  flushChars?: number;
  /** Recent output kept per PTY for reattaching clients (characters). */
  scrollback?: number;
}

interface Entry {
  info: PtyInfo;
  proc: PtyProcess;
  subs: Set<PtySubscriber>;
  pending: string;
  scrollback: Scrollback;
  timer: ReturnType<typeof setTimeout> | undefined;
  disposables: Disposable[];
}

/**
 * PTYs belong to the daemon, not to a client: they outlive the GUI, and any client can
 * reattach and get the recent scrollback. They end when the shell exits, when they are
 * killed, or when their session closes.
 */
export class PtyHub {
  private readonly ptys = new Map<string, Entry>();
  private seq = 0;
  private readonly flushMs: number;
  private readonly flushChars: number;
  private readonly keep: number;

  constructor(o: HubOptions = {}) {
    this.flushMs = o.flushMs ?? 8;
    this.flushChars = o.flushChars ?? 32_768;
    this.keep = o.scrollback ?? 200_000;
  }

  get size(): number {
    return this.ptys.size;
  }

  spawn(
    factory: PtyFactory,
    o: SpawnOptions,
    meta: { shell: string; sessionId?: string | undefined; viewId?: string | undefined },
    owner: PtySubscriber,
  ): PtyInfo {
    const proc = factory(o);
    this.seq += 1;
    const id = `pty-${this.seq}`;
    const info: PtyInfo = {
      id,
      shell: meta.shell,
      pid: proc.pid,
      cols: o.cols,
      rows: o.rows,
      ...(meta.sessionId ? { sessionId: meta.sessionId } : {}),
      ...(meta.viewId ? { viewId: meta.viewId } : {}),
    };
    const e: Entry = {
      info,
      proc,
      subs: new Set([owner]),
      pending: '',
      scrollback: new Scrollback(this.keep),
      timer: undefined,
      disposables: [],
    };
    e.disposables.push(
      proc.onData((d) => this.onData(e, d)),
      proc.onExit(({ exitCode, signal }) => {
        this.flush(e);
        this.remove(e);
        for (const s of e.subs) s.ptyExit(id, exitCode, signal);
      }),
    );
    this.ptys.set(id, e);
    return info;
  }

  list(sessionId?: string): PtyInfo[] {
    return [...this.ptys.values()].map((e) => e.info).filter((i) => !sessionId || i.sessionId === sessionId);
  }

  has(id: string): boolean {
    return this.ptys.has(id);
  }

  attach(id: string, sub: PtySubscriber): { pty: PtyInfo; scrollback: string; splash?: true; logo?: true } {
    const e = this.get(id);
    this.flush(e);
    e.subs.add(sub);
    return {
      pty: e.info,
      scrollback: e.scrollback.toString(),
      ...(e.scrollback.playing ? { splash: true as const } : {}),
      ...(e.scrollback.hasLogo ? { logo: true as const } : {}),
    };
  }

  detach(id: string, sub: PtySubscriber): void {
    this.ptys.get(id)?.subs.delete(sub);
  }

  /** A client went away: it stops receiving output, the PTYs keep running. */
  detachAll(sub: PtySubscriber): void {
    for (const e of this.ptys.values()) e.subs.delete(sub);
  }

  write(id: string, data: string): void {
    this.get(id).proc.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const e = this.get(id);
    e.proc.resize(cols, rows);
    if (cols !== e.info.cols || rows !== e.info.rows) e.scrollback.resized();
    e.info = { ...e.info, cols, rows };
  }

  kill(id: string): void {
    const e = this.get(id);
    this.remove(e);
    try {
      e.proc.kill();
    } catch {
      /* already gone */
    }
  }

  killSession(sessionId: string): number {
    const ids = this.list(sessionId).map((p) => p.id);
    ids.forEach((id) => this.kill(id));
    return ids.length;
  }

  /** Terminals of one tab. PTYs from before views existed belong to the first terminal. */
  killView(sessionId: string, viewId: string): number {
    const ids = this.list(sessionId)
      .filter((p) => (p.viewId ?? 'terminal') === viewId)
      .map((p) => p.id);
    ids.forEach((id) => this.kill(id));
    return ids.length;
  }

  killAll(): void {
    for (const id of [...this.ptys.keys()]) this.kill(id);
  }

  /**
   * radomed is leaving: each shell is ended by `end` (its process tree) and the PTY itself is not
   * closed. On Windows, closing a pseudoconsole can block the thread for good, and the process
   * exit releases it anyway.
   */
  releaseAll(end: (pid: number) => void): void {
    for (const e of [...this.ptys.values()]) {
      this.remove(e);
      try {
        end(e.proc.pid);
      } catch {
        /* already gone */
      }
    }
  }

  private get(id: string): Entry {
    const e = this.ptys.get(id);
    if (!e) throw new PtyNotFound(id);
    return e;
  }

  private onData(e: Entry, data: string) {
    e.pending += data;
    if (e.pending.length >= this.flushChars) return this.flush(e);
    e.timer ??= setTimeout(() => this.flush(e), this.flushMs);
  }

  private flush(e: Entry) {
    if (e.timer) clearTimeout(e.timer);
    e.timer = undefined;
    if (!e.pending) return;
    const data = e.pending;
    e.pending = '';
    e.scrollback.append(data);
    for (const s of e.subs) s.ptyData(e.info.id, data);
  }

  private remove(e: Entry) {
    if (e.timer) clearTimeout(e.timer);
    e.timer = undefined;
    for (const d of e.disposables) d.dispose();
    this.ptys.delete(e.info.id);
  }
}

export class PtyNotFound extends Error {
  constructor(id: string) {
    super(`no pty ${id}`);
  }
}
