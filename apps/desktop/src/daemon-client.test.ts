import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DaemonClient, DaemonError } from './daemon-client.ts';

/** A WebSocket stand-in: opens at once and lets the test answer each request. */
class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket | undefined;
  readyState = FakeSocket.OPEN;
  sent: { id: number; method: string }[] = [];
  onopen: (() => void) | undefined;
  onerror: (() => void) | undefined;
  onmessage: ((ev: { data: string }) => void) | undefined;
  onclose: ((ev: { reason: string; code: number }) => void) | undefined;
  constructor() {
    FakeSocket.last = this;
    queueMicrotask(() => this.onopen?.());
  }
  send(text: string) {
    this.sent.push(JSON.parse(text) as { id: number; method: string });
  }
  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
  reply(msg: object) {
    this.onmessage?.({ data: JSON.stringify({ jsonrpc: '2.0', ...msg }) });
  }
}

async function connected(): Promise<{ client: DaemonClient; ws: FakeSocket }> {
  const client = new DaemonClient();
  const hello = client.connect({ port: 1, token: 't' });
  const ws = await vi.waitFor(() => {
    const w = FakeSocket.last!;
    if (!w.sent.length) throw new Error('hello not sent yet');
    return w;
  });
  ws.reply({ id: ws.sent[0]!.id, result: { ok: true } });
  await hello;
  return { client, ws };
}

beforeEach(() => vi.stubGlobal('WebSocket', FakeSocket));
afterEach(() => vi.unstubAllGlobals());

describe('DaemonClient errors (issue #5, ADR-0008)', () => {
  it('rejects with the daemon message as is, and code and data for code', async () => {
    const { client, ws } = await connected();
    const call = client.call('session.list', {});
    ws.reply({
      id: ws.sent[1]!.id,
      error: { code: -32012, message: 'gh no tiene sesión iniciada', data: { kind: 'auth' } },
    });
    const e = await call.catch((err: unknown) => err);
    expect(e).toBeInstanceOf(DaemonError);
    expect(e).toBeInstanceOf(Error);
    expect((e as DaemonError).message).toBe('gh no tiene sesión iniciada');
    expect((e as DaemonError).code).toBe(-32012);
    expect((e as DaemonError).data).toEqual({ kind: 'auth' });
  });

  it('leaves data undefined when the daemon sends none', async () => {
    const { client, ws } = await connected();
    const call = client.call('session.list', {});
    ws.reply({ id: ws.sent[1]!.id, error: { code: -32601, message: 'método desconocido' } });
    const e = (await call.catch((err: unknown) => err)) as DaemonError;
    expect(e.message).toBe('método desconocido');
    expect(e.data).toBeUndefined();
  });

  it('still resolves results and delivers notifications', async () => {
    const { client, ws } = await connected();
    const seen: unknown[] = [];
    client.on('rad.event', (p) => seen.push(p));
    const call = client.call('session.list', {});
    ws.reply({ id: ws.sent[1]!.id, result: { sessions: [] } });
    ws.reply({ method: 'rad.event', params: { type: 'x' } });
    await expect(call).resolves.toEqual({ sessions: [] });
    expect(seen).toEqual([{ type: 'x' }]);
  });

  it('keeps local failures as plain errors', async () => {
    const offline = new DaemonClient();
    const e1 = await offline.call('session.list', {}).catch((err: unknown) => err);
    expect(e1).not.toBeInstanceOf(DaemonError);
    expect((e1 as Error).message).toBe('sin conexión con radomed');

    const { client, ws } = await connected();
    const call = client.call('session.list', {});
    ws.close(1006, 'caída');
    const e2 = await call.catch((err: unknown) => err);
    expect(e2).not.toBeInstanceOf(DaemonError);
    expect((e2 as Error).message).toBe('conexión cerrada');
  });
});
