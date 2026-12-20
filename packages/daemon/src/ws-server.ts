import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import type { EventStore } from './event-store.ts';
import { Daemon, type PtyFactory } from './rpc-server.ts';
import { defaultShell } from './shell.ts';

/** Origins allowed to open a WebSocket: the Tauri webview, local dev servers and non-browser clients. */
export function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // CLI / TUI (no browser origin)
  return /^(tauri:\/\/localhost|https?:\/\/tauri\.localhost|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(
    origin,
  );
}

export interface ServerOptions {
  port: number;
  version: string;
  ptyFactory: PtyFactory;
  endPty?: (pid: number) => void;
  token?: string;
  home: string;
  store: EventStore;
  kitDir?: string;
  onShutdown?: () => void;
  binDir?: string;
}

export interface RunningServer {
  port: number;
  token: string;
  daemon: Daemon;
  close(): Promise<void>;
}

export async function startServer(o: ServerOptions): Promise<RunningServer> {
  const token = o.token ?? randomBytes(24).toString('base64url');
  const daemon = new Daemon({
    token,
    version: o.version,
    home: o.home,
    store: o.store,
    ...(o.kitDir ? { kitDir: o.kitDir } : {}),
    ...(o.onShutdown ? { onShutdown: o.onShutdown } : {}),
    ...(o.binDir ? { binDir: o.binDir } : {}),
    ptyFactory: o.ptyFactory,
    ...(o.endPty ? { endPty: o.endPty } : {}),
    shell: () => defaultShell(process.env, existsSync),
    cwd: () => process.cwd(),
    env: () =>
      Object.fromEntries(
        Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
      ),
  });
  const wss = new WebSocketServer({
    host: '127.0.0.1',
    port: o.port,
    maxPayload: 4 * 1024 * 1024,
    verifyClient: (info: { origin?: string }) => originAllowed(info.origin),
  });
  await new Promise<void>((resolve, reject) => {
    wss.once('listening', resolve);
    wss.once('error', reject);
  });
  wss.on('connection', (ws) => {
    const h = daemon.connect({ send: (t) => ws.send(t), close: (c, r) => ws.close(c, r) });
    ws.on('message', (m) => void h.onMessage(m.toString()));
    ws.on('close', () => h.onClose());
  });
  const port = (wss.address() as AddressInfo).port;
  return {
    port,
    token,
    daemon,
    close: () =>
      new Promise<void>((resolve) => {
        try {
          daemon.shutdown();
        } finally {
          for (const c of wss.clients) c.terminate();
          wss.close(() => resolve());
        }
      }),
  };
}
