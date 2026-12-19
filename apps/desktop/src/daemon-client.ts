import type {
  MethodName,
  MethodParams,
  MethodResult,
  NotificationName,
  NotificationParams,
  RpcError,
} from '@radome/protocol';
import { t } from '@radome/ui';

export interface DaemonEndpoint {
  port: number;
  token: string;
}

/** Find radomed: Tauri asks the Rust side; a plain browser asks the Vite dev middleware. */
export async function findDaemon(): Promise<DaemonEndpoint> {
  if ('__TAURI_INTERNALS__' in window) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<DaemonEndpoint>('daemon_info');
  }
  const r = await fetch('/__radome/daemon');
  if (!r.ok) throw new Error(await r.text());
  return (await r.json()) as DaemonEndpoint;
}

/** A daemon error: the message is for people, `code` and `data` for code (ADR-0008). */
export class DaemonError extends Error {
  readonly code: number;
  readonly data?: unknown;
  constructor(e: RpcError) {
    super(e.message);
    this.name = 'DaemonError';
    this.code = e.code;
    if (e.data !== undefined) this.data = e.data;
  }
}

type Listener<N extends NotificationName> = (p: NotificationParams<N>) => void;

/** JSON-RPC 2.0 client for radomed over a loopback WebSocket. */
export class DaemonClient {
  private ws: WebSocket | undefined;
  private seq = 0;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private readonly listeners = new Map<string, Set<(p: unknown) => void>>();
  onClose: ((reason: string) => void) | undefined;

  async connect(ep: DaemonEndpoint, client = 'desktop'): Promise<MethodResult<'daemon.hello'>> {
    const ws = new WebSocket(`ws://127.0.0.1:${ep.port}`);
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () =>
        reject(new Error(t('no se pudo conectar con radomed en el puerto {port}', { port: ep.port })));
    });
    ws.onmessage = (ev) => this.receive(String(ev.data));
    ws.onclose = (ev) => {
      for (const p of this.pending.values()) p.reject(new Error(t('conexión cerrada')));
      this.pending.clear();
      this.onClose?.(ev.reason || t('código {code}', { code: ev.code }));
    };
    return this.call('daemon.hello', { token: ep.token, client });
  }

  call<M extends MethodName>(method: M, params: MethodParams<M>): Promise<MethodResult<M>> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN)
      return Promise.reject(new Error(t('sin conexión con radomed')));
    this.seq += 1;
    const id = this.seq;
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    return new Promise((resolve, reject) =>
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject }),
    );
  }

  on<N extends NotificationName>(method: N, cb: Listener<N>): () => void {
    let set = this.listeners.get(method);
    if (!set) this.listeners.set(method, (set = new Set()));
    const fn = cb as (p: unknown) => void;
    set.add(fn);
    return () => set.delete(fn);
  }

  close(): void {
    this.ws?.close(1000, 'cliente cerrado');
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
    if (m.error) p.reject(new DaemonError(m.error));
    else p.resolve(m.result);
  }
}
