import {
  Methods,
  RpcErrorCode,
  RpcRequest,
  type MethodName,
  type NotificationName,
  type NotificationParams,
  type RpcError,
} from '@radome/protocol';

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

export interface Connection {
  send(text: string): void;
  close(code: number, reason: string): void;
}

export interface DaemonOptions {
  token: string;
  version: string;
  ptyFactory: PtyFactory;
  shell: () => { shell: string; args: string[] };
  cwd: () => string;
  env?: () => Record<string, string>;
  /** PTY output is coalesced for this long before it is sent (ms). */
  flushMs?: number;
  /** Flush immediately once this many characters are buffered. */
  flushChars?: number;
  now?: () => number;
}

class RpcFailure extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

interface PtyEntry {
  proc: PtyProcess;
  buffer: string;
  timer: ReturnType<typeof setTimeout> | undefined;
  subs: Disposable[];
}

/**
 * JSON-RPC router for one daemon. Each connection must authenticate with
 * `daemon.hello` before any other call. PTYs belong to the connection that spawned
 * them and are killed when it closes (reattach comes with sessions in F1).
 */
export class Daemon {
  private readonly started: number;
  private seq = 0;
  readonly connections = new Set<ConnectionHandler>();
  readonly opts: DaemonOptions;

  constructor(opts: DaemonOptions) {
    this.opts = opts;
    this.started = (opts.now ?? Date.now)();
  }

  connect(conn: Connection): ConnectionHandler {
    const h = new ConnectionHandler(this, conn);
    this.connections.add(h);
    return h;
  }

  uptime(): number {
    return (this.opts.now ?? Date.now)() - this.started;
  }

  nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  shutdown(): void {
    for (const c of this.connections) c.close(1001, 'daemon shutting down');
  }
}

export class ConnectionHandler {
  private authed = false;
  private readonly ptys = new Map<string, PtyEntry>();
  private closed = false;
  private readonly daemon: Daemon;
  private readonly conn: Connection;

  constructor(daemon: Daemon, conn: Connection) {
    this.daemon = daemon;
    this.conn = conn;
  }

  get ptyCount(): number {
    return this.ptys.size;
  }

  async onMessage(text: string): Promise<void> {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return this.reply(null, undefined, { code: RpcErrorCode.ParseError, message: 'parse error' });
    }
    const req = RpcRequest.safeParse(raw);
    if (!req.success) {
      const id =
        typeof raw === 'object' && raw !== null && 'id' in raw
          ? ((raw as { id: unknown }).id as string | number)
          : null;
      return this.reply(id ?? null, undefined, {
        code: RpcErrorCode.InvalidRequest,
        message: 'invalid request',
      });
    }
    const { id, method, params } = req.data;
    try {
      const result = await this.dispatch(method, params);
      this.reply(id, result ?? null);
    } catch (e) {
      if (e instanceof RpcFailure) {
        this.reply(id, undefined, {
          code: e.code,
          message: e.message,
          ...(e.data === undefined ? {} : { data: e.data }),
        });
        if (e.code === RpcErrorCode.Unauthorized) this.close(4401, 'unauthorized');
      } else {
        this.reply(id, undefined, { code: RpcErrorCode.Internal, message: (e as Error).message });
      }
    }
  }

  onClose(): void {
    if (this.closed) return;
    this.closed = true;
    for (const id of [...this.ptys.keys()]) this.killPty(id);
    this.daemon.connections.delete(this);
  }

  close(code: number, reason: string): void {
    this.conn.close(code, reason);
    this.onClose();
  }

  private async dispatch(method: string, params: unknown): Promise<unknown> {
    if (!(method in Methods))
      throw new RpcFailure(RpcErrorCode.MethodNotFound, `method not found: ${method}`);
    const name = method as MethodName;
    const parsed = Methods[name].params.safeParse(params);
    if (!parsed.success)
      throw new RpcFailure(RpcErrorCode.InvalidParams, 'invalid params', parsed.error.issues);
    if (name !== 'daemon.hello' && !this.authed)
      throw new RpcFailure(RpcErrorCode.Unauthorized, 'call daemon.hello first');
    const p = parsed.data as Record<string, unknown>;
    switch (name) {
      case 'daemon.hello': {
        if (p['token'] !== this.daemon.opts.token)
          throw new RpcFailure(RpcErrorCode.Unauthorized, 'bad token');
        this.authed = true;
        return { version: this.daemon.opts.version, pid: process.pid };
      }
      case 'daemon.ping':
        return { pong: true, uptimeMs: this.daemon.uptime() };
      case 'pty.spawn':
        return this.spawn(
          p as { cols: number; rows: number; cwd?: string; shell?: string; sessionId?: string },
        );
      case 'pty.write':
        this.pty(p['id'] as string).proc.write(p['data'] as string);
        return null;
      case 'pty.resize':
        this.pty(p['id'] as string).proc.resize(p['cols'] as number, p['rows'] as number);
        return null;
      case 'pty.kill':
        this.pty(p['id'] as string);
        this.killPty(p['id'] as string);
        return null;
    }
  }

  private spawn(p: { cols: number; rows: number; cwd?: string; shell?: string; sessionId?: string }) {
    const o = this.daemon.opts;
    const def = o.shell();
    const shell = p.shell ?? def.shell;
    const args = p.shell ? [] : def.args;
    const env: Record<string, string> = {
      ...(o.env?.() ?? {}),
      RADOME: '1',
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
    };
    if (p.sessionId) env['RADOME_SESSION'] = p.sessionId;
    const proc = o.ptyFactory({ shell, args, cols: p.cols, rows: p.rows, cwd: p.cwd ?? o.cwd(), env });
    const id = this.daemon.nextId('pty');
    const entry: PtyEntry = { proc, buffer: '', timer: undefined, subs: [] };
    entry.subs.push(
      proc.onData((data) => this.bufferData(id, entry, data)),
      proc.onExit(({ exitCode, signal }) => {
        this.flush(id, entry);
        this.cleanup(id, entry);
        this.notify('pty.exit', { id, exitCode, ...(signal ? { signal } : {}) });
      }),
    );
    this.ptys.set(id, entry);
    return { id, shell, pid: proc.pid };
  }

  private bufferData(id: string, e: PtyEntry, data: string) {
    e.buffer += data;
    if (e.buffer.length >= (this.daemon.opts.flushChars ?? 32_768)) return this.flush(id, e);
    e.timer ??= setTimeout(() => this.flush(id, e), this.daemon.opts.flushMs ?? 8);
  }

  private flush(id: string, e: PtyEntry) {
    if (e.timer) clearTimeout(e.timer);
    e.timer = undefined;
    if (!e.buffer) return;
    const data = e.buffer;
    e.buffer = '';
    this.notify('pty.data', { id, data });
  }

  private pty(id: string): PtyEntry {
    const e = this.ptys.get(id);
    if (!e) throw new RpcFailure(RpcErrorCode.NotFound, `no pty ${id}`);
    return e;
  }

  private cleanup(id: string, e: PtyEntry) {
    if (e.timer) clearTimeout(e.timer);
    for (const s of e.subs) s.dispose();
    this.ptys.delete(id);
  }

  private killPty(id: string) {
    const e = this.ptys.get(id);
    if (!e) return;
    this.cleanup(id, e);
    try {
      e.proc.kill();
    } catch {
      /* already gone */
    }
  }

  private notify<N extends NotificationName>(method: N, params: NotificationParams<N>) {
    if (!this.closed) this.conn.send(JSON.stringify({ jsonrpc: '2.0', method, params }));
  }

  private reply(id: string | number | null, result: unknown, error?: RpcError) {
    if (this.closed) return;
    this.conn.send(JSON.stringify(error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result }));
  }
}
