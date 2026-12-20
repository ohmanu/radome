import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type {
  MethodName,
  MethodParams,
  MethodResult,
  NotificationName,
  NotificationParams,
  RpcError,
} from '@radome/protocol';
import WebSocket from 'ws';

export interface DaemonInfo {
  port: number;
  token: string;
  pid: number;
  version: string;
}

/** Same rule as the daemon: $RADOME_HOME or ~/.radome. */
export const radomeHome = (env: Record<string, string | undefined> = process.env): string =>
  env['RADOME_HOME'] ?? join(homedir(), '.radome');

/**
 * Port and token of the running daemon. Inside an agent (`RADOME_AGENT`), `rad` shows the
 * agent's own credential, never the person's token: radomed then lets it do only what an agent
 * may (core/caller.ts).
 */
export function readInfo(
  home = radomeHome(),
  env: Record<string, string | undefined> = process.env,
): DaemonInfo | undefined {
  try {
    const info = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as DaemonInfo;
    return env['RADOME_AGENT'] ? { ...info, token: env['RADOME_AGENT_CREDENTIAL'] ?? '' } : info;
  } catch {
    return undefined;
  }
}

export class RpcCallError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(e: RpcError) {
    super(e.message);
    this.code = e.code;
    this.data = e.data;
  }
}

export class DaemonUnavailable extends Error {}

/** JSON-RPC client over the loopback WebSocket. */
export class RadClient {
  private ws: WebSocket | undefined;
  private seq = 0;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private readonly listeners = new Map<string, Set<(p: unknown) => void>>();
  hello: MethodResult<'daemon.hello'> | undefined;

  async connect(info: DaemonInfo, client = 'rad'): Promise<this> {
    const ws = new WebSocket(`ws://127.0.0.1:${info.port}`);
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', (e) =>
        reject(new DaemonUnavailable(`radomed no responde en el puerto ${info.port}: ${e.message}`)),
      );
    });
    ws.on('message', (m) => this.receive(m.toString()));
    ws.on('close', () => {
      for (const p of this.pending.values()) p.reject(new DaemonUnavailable('conexión con radomed cerrada'));
      this.pending.clear();
    });
    try {
      this.hello = await this.call('daemon.hello', { token: info.token, client });
    } catch (e) {
      const agent = process.env['RADOME_AGENT'];
      if (agent && e instanceof RpcCallError && e.code === -32001)
        throw new RpcCallError({
          code: e.code,
          message: `este rad se ejecuta dentro del agente ${agent} sin una credencial válida: su motor no la pasó o el agente ya terminó. Un agente no puede usar el token de la persona.`,
        });
      throw e;
    }
    return this;
  }

  call<M extends MethodName>(method: M, params?: MethodParams<M>): Promise<MethodResult<M>> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN)
      return Promise.reject(new DaemonUnavailable('sin conexión con radomed'));
    this.seq += 1;
    const id = this.seq;
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }));
    return new Promise((resolve, reject) =>
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject }),
    );
  }

  on<N extends NotificationName>(method: N, cb: (p: NotificationParams<N>) => void): () => void {
    let set = this.listeners.get(method);
    if (!set) this.listeners.set(method, (set = new Set()));
    const fn = cb as (p: unknown) => void;
    set.add(fn);
    return () => set.delete(fn);
  }

  close(): void {
    this.ws?.close(1000, 'rad terminado');
  }

  private receive(text: string) {
    const m = JSON.parse(text) as {
      id?: number;
      result?: unknown;
      error?: RpcError;
      method?: string;
      params?: unknown;
    };
    if (m.method) {
      for (const cb of this.listeners.get(m.method) ?? []) cb(m.params);
      return;
    }
    const p = m.id === undefined ? undefined : this.pending.get(m.id);
    if (!p || m.id === undefined) return;
    this.pending.delete(m.id);
    if (m.error) p.reject(new RpcCallError(m.error));
    else p.resolve(m.result);
  }
}

/** Entry point of radomed inside the workspace (resolved, not imported: clients only speak protocol). */
export function daemonEntry(): string {
  // The installed app runs bundles: each entry point is next to the others (scripts/sidecar.ts).
  if (process.env['RADOME_ENTRY_RADOMED']) return process.env['RADOME_ENTRY_RADOMED'];
  const pkg = createRequire(import.meta.url).resolve('@radome/daemon/package.json');
  return join(dirname(pkg), 'src', 'main.ts');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Start radomed detached, logging to ~/.radome/daemon.log, and wait for its connection file. */
export async function startDaemon(home = radomeHome(), timeoutMs = 10_000): Promise<DaemonInfo> {
  const before = readInfo(home);
  mkdirSync(home, { recursive: true });
  const log = openSync(join(home, 'daemon.log'), 'a');
  const child = spawn(process.execPath, [daemonEntry()], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, RADOME_HOME: home },
  });
  child.unref();
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    await sleep(150);
    const info = readInfo(home);
    if (info && (info.pid !== before?.pid || info.pid === child.pid)) return info;
  }
  throw new DaemonUnavailable(
    `radomed no arrancó en ${timeoutMs / 1000} s (mira ${join(home, 'daemon.log')})`,
  );
}

/** Connect to the running daemon, starting it on demand unless `autostart` is false. */
export async function connect(o: { autostart?: boolean; home?: string } = {}): Promise<RadClient> {
  const home = o.home ?? radomeHome();
  const info = readInfo(home);
  if (info) {
    try {
      return await new RadClient().connect(info);
    } catch (e) {
      if (!(e instanceof DaemonUnavailable) || o.autostart === false) throw e;
    }
  } else if (o.autostart === false) {
    throw new DaemonUnavailable(`radomed no está en marcha (no existe ${join(home, 'daemon.json')})`);
  }
  return new RadClient().connect(await startDaemon(home));
}

export const daemonInfoExists = (home = radomeHome()) => existsSync(join(home, 'daemon.json'));
