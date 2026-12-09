import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { SqliteEventStore } from './event-store.ts';
import type { PtyProcess } from './rpc-server.ts';
import { startServer, type RunningServer } from './ws-server.ts';

const echoPty = (): PtyProcess => {
  let data: ((d: string) => void) | undefined;
  return {
    pid: 1,
    onData: (cb) => ((data = cb), { dispose: () => undefined }),
    onExit: () => ({ dispose: () => undefined }),
    write: (d) => data?.(`echo:${d}`),
    resize: () => undefined,
    kill: () => undefined,
  };
};

let server: RunningServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

function client(port: number, origin?: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, origin ? { origin } : {});
  const inbox: Record<string, unknown>[] = [];
  const waiters: (() => void)[] = [];
  ws.on('message', (m) => {
    inbox.push(JSON.parse(m.toString()) as Record<string, unknown>);
    waiters.splice(0).forEach((w) => w());
  });
  const next = async (pred: (m: Record<string, unknown>) => boolean) => {
    for (;;) {
      const hit = inbox.find(pred);
      if (hit) return hit;
      await new Promise<void>((r) => waiters.push(r));
    }
  };
  return { ws, next, open: new Promise<void>((r, j) => (ws.once('open', () => r()), ws.once('error', j))) };
}

describe('startServer (real WebSocket, fake PTY)', () => {
  it('authenticates, spawns and streams PTY output over loopback', async () => {
    server = await startServer({
      port: 0,
      version: 't',
      ptyFactory: echoPty,
      token: 'tok',
      home: '.',
      store: new SqliteEventStore(':memory:'),
    });
    const c = client(server.port, 'http://localhost:1420');
    await c.open;
    c.ws.send(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'daemon.hello',
        params: { token: 'tok', client: 'test' },
      }),
    );
    expect(await c.next((m) => m['id'] === 1)).toMatchObject({ result: { version: 't' } });
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'pty.spawn', params: { cols: 80, rows: 24 } }));
    const spawned = (await c.next((m) => m['id'] === 2)) as { result: { id: string } };
    c.ws.send(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'pty.write',
        params: { id: spawned.result.id, data: 'hi' },
      }),
    );
    expect(await c.next((m) => m['method'] === 'pty.data')).toMatchObject({ params: { data: 'echo:hi' } });
    c.ws.close();
  });

  it('refuses foreign browser origins', async () => {
    server = await startServer({
      port: 0,
      version: 't',
      ptyFactory: echoPty,
      home: '.',
      store: new SqliteEventStore(':memory:'),
    });
    const c = client(server.port, 'https://evil.example');
    await expect(c.open).rejects.toThrow(/401/);
  });
});
