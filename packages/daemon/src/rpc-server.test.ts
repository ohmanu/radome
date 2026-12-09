import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Daemon, type PtyProcess, type SpawnOptions } from './rpc-server.ts';

class FakePty implements PtyProcess {
  static last: FakePty | undefined;
  readonly pid = 4242;
  written: string[] = [];
  size: [number, number];
  killed = false;
  private dataCb: ((d: string) => void) | undefined;
  private exitCb: ((e: { exitCode: number; signal?: number }) => void) | undefined;
  readonly opts: SpawnOptions;
  constructor(opts: SpawnOptions) {
    this.opts = opts;
    this.size = [opts.cols, opts.rows];
    FakePty.last = this;
  }
  onData(cb: (d: string) => void) {
    this.dataCb = cb;
    return { dispose: () => (this.dataCb = undefined) };
  }
  onExit(cb: (e: { exitCode: number; signal?: number }) => void) {
    this.exitCb = cb;
    return { dispose: () => (this.exitCb = undefined) };
  }
  write(d: string) {
    this.written.push(d);
  }
  resize(c: number, r: number) {
    this.size = [c, r];
  }
  kill() {
    this.killed = true;
  }
  emit(d: string) {
    this.dataCb?.(d);
  }
  exit(code: number, signal?: number) {
    this.exitCb?.({ exitCode: code, ...(signal ? { signal } : {}) });
  }
}

function setup(over: Partial<ConstructorParameters<typeof Daemon>[0]> = {}) {
  const daemon = new Daemon({
    token: 'secret',
    version: '9.9.9',
    ptyFactory: (o) => new FakePty(o),
    shell: () => ({ shell: 'fake-sh', args: ['-l'] }),
    cwd: () => '/repo',
    env: () => ({ PATH: '/bin' }),
    now: (() => {
      let t = 1000;
      return () => (t += 500);
    })(),
    ...over,
  });
  const sent: Record<string, unknown>[] = [];
  const closed: [number, string][] = [];
  const h = daemon.connect({
    send: (t) => sent.push(JSON.parse(t) as Record<string, unknown>),
    close: (c, r) => closed.push([c, r]),
  });
  let id = 0;
  const call = async (method: string, params?: unknown) => {
    id += 1;
    await h.onMessage(
      JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }),
    );
    return sent.find((m) => m['id'] === id) as {
      result?: Record<string, unknown>;
      error?: { code: number; message: string };
    };
  };
  return { daemon, h, sent, closed, call };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('authentication', () => {
  it('rejects calls before daemon.hello and closes the connection', async () => {
    const { call, closed } = setup();
    const r = await call('daemon.ping');
    expect(r.error).toMatchObject({ code: -32001, message: 'call daemon.hello first' });
    expect(closed).toEqual([[4401, 'unauthorized']]);
  });

  it('rejects a bad token', async () => {
    const { call, closed } = setup();
    expect((await call('daemon.hello', { token: 'nope', client: 'test' })).error?.message).toBe('bad token');
    expect(closed).toHaveLength(1);
  });

  it('accepts the right token and answers ping', async () => {
    const { call, daemon } = setup();
    expect((await call('daemon.hello', { token: 'secret', client: 'test' })).result).toMatchObject({
      version: '9.9.9',
    });
    expect((await call('daemon.ping')).result).toMatchObject({ pong: true });
    expect(daemon.uptime()).toBeGreaterThan(0);
  });
});

describe('JSON-RPC errors', () => {
  it('reports parse errors, invalid requests, unknown methods and invalid params', async () => {
    const { h, sent, call } = setup();
    await h.onMessage('{not json');
    expect(sent.at(-1)).toMatchObject({ id: null, error: { code: -32700 } });
    await h.onMessage(JSON.stringify({ jsonrpc: '1.0', id: 7, method: 'x' }));
    expect(sent.at(-1)).toMatchObject({ id: 7, error: { code: -32600 } });
    await h.onMessage(JSON.stringify([1, 2]));
    expect(sent.at(-1)).toMatchObject({ id: null, error: { code: -32600 } });
    expect((await call('daemon.selfdestruct')).error?.code).toBe(-32601);
    expect((await call('daemon.hello', { token: 1 })).error?.code).toBe(-32602);
  });
});

describe('PTY lifecycle', () => {
  async function authed() {
    const s = setup();
    await s.call('daemon.hello', { token: 'secret', client: 'test' });
    return s;
  }

  it('spawns with the default shell, session env and terminal env', async () => {
    const { call } = await authed();
    const r = await call('pty.spawn', { cols: 100, rows: 30, sessionId: 'feat-123' });
    expect(r.result).toEqual({ id: 'pty-1', shell: 'fake-sh', pid: 4242 });
    const o = FakePty.last!.opts;
    expect(o).toMatchObject({ shell: 'fake-sh', args: ['-l'], cols: 100, rows: 30, cwd: '/repo' });
    expect(o.env).toMatchObject({
      PATH: '/bin',
      RADOME: '1',
      RADOME_SESSION: 'feat-123',
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
    });
  });

  it('honours an explicit shell and cwd without default args', async () => {
    const { call } = await authed();
    await call('pty.spawn', { cols: 80, rows: 24, shell: 'cmd.exe', cwd: 'C:/x' });
    expect(FakePty.last!.opts).toMatchObject({ shell: 'cmd.exe', args: [], cwd: 'C:/x' });
    expect(FakePty.last!.opts.env['RADOME_SESSION']).toBeUndefined();
  });

  it('writes, resizes and kills; unknown ids are NotFound', async () => {
    const { call } = await authed();
    const { result } = await call('pty.spawn', { cols: 80, rows: 24 });
    const id = result!['id'] as string;
    const p = FakePty.last!;
    await call('pty.write', { id, data: 'ls\r' });
    await call('pty.resize', { id, cols: 120, rows: 40 });
    expect(p.written).toEqual(['ls\r']);
    expect(p.size).toEqual([120, 40]);
    expect((await call('pty.kill', { id })).result).toBeNull();
    expect(p.killed).toBe(true);
    expect((await call('pty.write', { id, data: 'x' })).error).toMatchObject({
      code: -32004,
      message: `no pty ${id}`,
    });
  });

  it('coalesces output and flushes on exit', async () => {
    const { call, sent } = await authed();
    await call('pty.spawn', { cols: 80, rows: 24 });
    const p = FakePty.last!;
    p.emit('hel');
    p.emit('lo');
    expect(sent.filter((m) => m['method'] === 'pty.data')).toHaveLength(0);
    vi.advanceTimersByTime(10);
    expect(sent.filter((m) => m['method'] === 'pty.data').map((m) => m['params'])).toEqual([
      { id: 'pty-1', data: 'hello' },
    ]);
    p.emit('bye');
    p.exit(0);
    const tail = sent.slice(-2).map((m) => [m['method'], m['params']]);
    expect(tail).toEqual([
      ['pty.data', { id: 'pty-1', data: 'bye' }],
      ['pty.exit', { id: 'pty-1', exitCode: 0 }],
    ]);
  });

  it('flushes immediately when the buffer is large and reports exit signals', async () => {
    const { call, sent } = setup({ flushChars: 4 });
    await call('daemon.hello', { token: 'secret', client: 'test' });
    await call('pty.spawn', { cols: 80, rows: 24 });
    FakePty.last!.emit('abcdef');
    expect(sent.at(-1)).toMatchObject({ method: 'pty.data', params: { data: 'abcdef' } });
    FakePty.last!.exit(1, 9);
    expect(sent.at(-1)).toMatchObject({ method: 'pty.exit', params: { exitCode: 1, signal: 9 } });
  });

  it('kills every PTY when the connection closes and stops sending', async () => {
    const { call, h, daemon, sent } = await authed();
    await call('pty.spawn', { cols: 80, rows: 24 });
    const p = FakePty.last!;
    expect(h.ptyCount).toBe(1);
    h.onClose();
    h.onClose();
    expect(p.killed).toBe(true);
    expect(h.ptyCount).toBe(0);
    expect(daemon.connections.size).toBe(0);
    const n = sent.length;
    await h.onMessage(JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'daemon.ping' }));
    expect(sent.length).toBe(n);
  });

  it('shutdown closes every connection and survives a kill that throws', async () => {
    const { call, daemon, closed } = await authed();
    await call('pty.spawn', { cols: 80, rows: 24 });
    FakePty.last!.kill = () => {
      throw new Error('gone');
    };
    daemon.shutdown();
    expect(closed).toEqual([[1001, 'daemon shutting down']]);
  });

  it('maps unexpected errors to Internal', async () => {
    const { call } = setup({
      ptyFactory: () => {
        throw new Error('spawn failed');
      },
    });
    await call('daemon.hello', { token: 'secret', client: 'test' });
    expect((await call('pty.spawn', { cols: 80, rows: 24 })).error).toEqual({
      code: -32603,
      message: 'spawn failed',
    });
  });
});
