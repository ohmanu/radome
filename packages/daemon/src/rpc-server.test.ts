import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqliteEventStore } from './event-store.ts';
import type { PtyProcess, SpawnOptions } from './pty-hub.ts';
import { Daemon, type DaemonOptions } from './rpc-server.ts';
import { mayCall } from '@radome/core';
import type { DiagnosticBundle } from '@radome/protocol';

class FakePty implements PtyProcess {
  static all: FakePty[] = [];
  static get last(): FakePty {
    return FakePty.all.at(-1)!;
  }
  readonly pid = 4242;
  written: string[] = [];
  size: [number, number];
  killed = false;
  readonly opts: SpawnOptions;
  private dataCb: ((d: string) => void) | undefined;
  private exitCb: ((e: { exitCode: number; signal?: number }) => void) | undefined;
  constructor(opts: SpawnOptions) {
    this.opts = opts;
    this.size = [opts.cols, opts.rows];
    FakePty.all.push(this);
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

type Msg = Record<string, unknown> & {
  result?: Record<string, unknown> & { sessions?: { id: string }[] };
  error?: { code: number; message: string };
};

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'radome-d-'));
  dirs.push(d);
  return d;
};

function makeDaemon(over: Partial<DaemonOptions> = {}, store = new SqliteEventStore(':memory:')) {
  return new Daemon({
    token: 'secret',
    version: '9.9.9',
    home: 'H:/home',
    store,
    ptyFactory: (o) => new FakePty(o),
    shell: () => ({ shell: 'fake-sh', args: ['-l'] }),
    cwd: () => '/repo',
    env: () => ({ PATH: '/bin' }),
    doctor: async () => [{ id: 'node', label: 'Node.js', status: 'ok', detail: 'v26', required: true }],
    now: (() => {
      let t = 1000;
      return () => (t += 500);
    })(),
    ...over,
  });
}

function client(daemon: Daemon) {
  const sent: Msg[] = [];
  const closed: [number, string][] = [];
  const h = daemon.connect({
    send: (t) => sent.push(JSON.parse(t) as Msg),
    close: (c, r) => closed.push([c, r]),
  });
  let id = 0;
  const call = async (method: string, params?: unknown): Promise<Msg> => {
    id += 1;
    await h.onMessage(
      JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }),
    );
    return sent.find((m) => m['id'] === id)!;
  };
  const notes = (method: string) => sent.filter((m) => m['method'] === method).map((m) => m['params']);
  return { h, sent, closed, call, notes };
}

async function authed(daemon = makeDaemon()) {
  const c = client(daemon);
  await c.call('daemon.hello', { token: 'secret', client: 'test' });
  return { daemon, ...c };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakePty.all = [];
});
afterEach(() => {
  vi.useRealTimers();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('authentication and JSON-RPC', () => {
  it('rejects calls before daemon.hello and bad tokens, closing the connection', async () => {
    const { call, closed } = client(makeDaemon());
    expect((await call('daemon.ping')).error).toMatchObject({
      code: -32001,
      message: 'call daemon.hello first',
    });
    expect(closed).toEqual([[4401, 'unauthorized']]);
    const b = client(makeDaemon());
    expect((await b.call('daemon.hello', { token: 'nope', client: 't' })).error?.message).toBe('bad token');
  });

  it('answers hello, ping and status', async () => {
    const { call } = await authed();
    expect((await call('daemon.ping')).result).toMatchObject({ pong: true });
    expect((await call('daemon.status')).result).toMatchObject({
      version: '9.9.9',
      home: 'H:/home',
      sessions: 0,
      ptys: 0,
      clients: 1,
    });
  });

  it('reports parse errors, invalid requests, unknown methods and invalid params', async () => {
    const { h, sent, call } = client(makeDaemon());
    await h.onMessage('{not json');
    expect(sent.at(-1)).toMatchObject({ id: null, error: { code: -32700 } });
    await h.onMessage(JSON.stringify({ jsonrpc: '1.0', id: 7, method: 'x' }));
    expect(sent.at(-1)).toMatchObject({ id: 7, error: { code: -32600 } });
    await h.onMessage(JSON.stringify([1]));
    expect(sent.at(-1)).toMatchObject({ id: null, error: { code: -32600 } });
    expect((await call('daemon.selfdestruct')).error?.code).toBe(-32601);
    expect((await call('daemon.hello', { token: 1 })).error?.code).toBe(-32602);
  });
});

describe('sessions', () => {
  it('creates, lists, renames, focuses and closes, broadcasting events to every client', async () => {
    const daemon = makeDaemon();
    const a = await authed(daemon);
    const b = await authed(daemon);
    const cwd = tmp();
    const s = (await a.call('session.create', { cwd, name: 'Main' })).result!;
    expect(s).toMatchObject({ id: 'main', name: 'Main', cwd, state: 'open' });
    expect((await a.call('session.create', { cwd })).result).toMatchObject({
      id: expect.stringMatching(/^radome-d-/),
    });
    expect((await a.call('session.rename', { id: 'main', name: 'API' })).result).toMatchObject({
      name: 'API',
    });
    expect((await a.call('session.focus', { id: 'api' })).result).toMatchObject({ id: 'main' });
    expect((await a.call('session.get', { id: 'main' })).result).toMatchObject({ name: 'API' });
    expect((await a.call('session.close', { id: 'main' })).result).toMatchObject({ state: 'closed' });
    expect((await a.call('session.list')).result!.sessions!.map((x) => x.id)).toHaveLength(1);
    expect((await a.call('session.list', { all: true })).result!.sessions).toHaveLength(2);
    expect(b.notes('rad.event').map((e) => (e as { type: string }).type)).toEqual([
      'session.created',
      'session.created',
      'session.renamed',
      'session.focused',
      'session.closed',
    ]);
    const events = (await a.call('events.list', { since: 3 })).result!['events'] as { seq: number }[];
    expect(events.map((e) => e.seq)).toEqual([4, 5]);
  });

  it('maps domain errors to RPC codes', async () => {
    const { call } = await authed();
    const cwd = tmp();
    await call('session.create', { cwd, name: 'web' });
    expect((await call('session.create', { cwd, name: 'WEB' })).error?.code).toBe(-32009);
    expect((await call('session.get', { id: 'nope' })).error?.code).toBe(-32004);
    expect((await call('session.rename', { id: 'web', name: '   ' })).error?.code).toBe(-32602);
    await call('session.close', { id: 'web' });
    expect((await call('session.focus', { id: 'web' })).error?.code).toBe(-32012);
    expect((await call('session.create', { cwd: join(cwd, 'missing') })).error).toMatchObject({
      code: -32012,
    });
  });

  it('persists across daemon restarts through the event store', async () => {
    const db = join(tmp(), 'radome.db');
    const first = await authed(makeDaemon({}, new SqliteEventStore(db)));
    const cwd = tmp();
    await first.call('session.create', { cwd, name: 'uno' });
    await first.call('session.create', { cwd, name: 'dos' });
    await first.call('session.close', { id: 'dos' });
    first.daemon.shutdown();
    const second = await authed(makeDaemon({}, new SqliteEventStore(db)));
    const list = (await second.call('session.list', { all: true })).result!.sessions!;
    expect(list.map((s) => `${s.id}:${(s as unknown as { state: string }).state}`)).toEqual([
      'uno:open',
      'dos:closed',
    ]);
    expect((await second.call('session.create', { cwd, name: 'dos' })).result).toMatchObject({ id: 'dos-2' });
    second.daemon.shutdown();
  });
});

describe('PTYs', () => {
  it('spawns in the session folder with session and terminal env', async () => {
    const { call } = await authed();
    const cwd = tmp();
    await call('session.create', { cwd, name: 'feat' });
    expect((await call('pty.spawn', { cols: 100, rows: 30, sessionId: 'feat' })).result).toEqual({
      id: 'pty-1',
      shell: 'fake-sh',
      pid: 4242,
    });
    expect(FakePty.last.opts).toMatchObject({ shell: 'fake-sh', args: ['-l'], cols: 100, rows: 30, cwd });
    expect(FakePty.last.opts.env).toMatchObject({
      PATH: '/bin',
      RADOME: '1',
      RADOME_SESSION: 'feat',
      TERM: 'xterm-256color',
    });
    expect((await call('pty.list', { sessionId: 'feat' })).result!['ptys']).toHaveLength(1);
    expect((await call('pty.spawn', { cols: 80, rows: 24, sessionId: 'nope' })).error?.code).toBe(-32004);
    expect(FakePty.last.opts.env['RADOME_CELL_RATIO']).toBeUndefined();
    await call('pty.spawn', { cols: 80, rows: 24, sessionId: 'feat', cellRatio: 2.6937 });
    expect(FakePty.last.opts.env['RADOME_CELL_RATIO']).toBe('2.694');
  });

  it('honours an explicit shell and cwd; unknown ids are NotFound', async () => {
    const { call } = await authed();
    await call('pty.spawn', { cols: 80, rows: 24, shell: 'cmd.exe', cwd: 'C:/x' });
    expect(FakePty.last.opts).toMatchObject({ shell: 'cmd.exe', args: [], cwd: 'C:/x' });
    expect(FakePty.last.opts.env['RADOME_SESSION']).toBeUndefined();
    await call('pty.write', { id: 'pty-1', data: 'ls\r' });
    await call('pty.resize', { id: 'pty-1', cols: 120, rows: 40 });
    expect(FakePty.last.written).toEqual(['ls\r']);
    expect(FakePty.last.size).toEqual([120, 40]);
    expect((await call('pty.list')).result!['ptys']).toMatchObject([{ cols: 120, rows: 40 }]);
    await call('pty.kill', { id: 'pty-1' });
    expect(FakePty.last.killed).toBe(true);
    expect((await call('pty.write', { id: 'pty-1', data: 'x' })).error).toMatchObject({ code: -32004 });
  });

  it('coalesces output, keeps scrollback and survives the client: another client reattaches', async () => {
    const daemon = makeDaemon();
    const gui = await authed(daemon);
    await gui.call('pty.spawn', { cols: 80, rows: 24 });
    const p = FakePty.last;
    p.emit('hel');
    p.emit('lo');
    expect(gui.notes('pty.data')).toHaveLength(0);
    vi.advanceTimersByTime(10);
    expect(gui.notes('pty.data')).toEqual([{ id: 'pty-1', data: 'hello' }]);
    gui.h.onClose();
    expect(p.killed).toBe(false);
    p.emit(' world');
    const again = await authed(daemon);
    expect((await again.call('pty.attach', { id: 'pty-1' })).result).toMatchObject({
      pty: { id: 'pty-1' },
      scrollback: 'hello world',
    });
    p.emit('!');
    vi.advanceTimersByTime(10);
    expect(again.notes('pty.data')).toEqual([{ id: 'pty-1', data: '!' }]);
    await again.call('pty.detach', { id: 'pty-1' });
    p.emit('?');
    vi.advanceTimersByTime(10);
    expect(again.notes('pty.data')).toHaveLength(1);
    p.exit(0);
    expect(daemon.hub.size).toBe(0);
  });

  it('flushes on exit and when the buffer is large, and reports signals', async () => {
    const { call, sent } = await authed(makeDaemon({ hub: { flushChars: 4 } }));
    await call('pty.spawn', { cols: 80, rows: 24 });
    FakePty.last.emit('abcdef');
    expect(sent.at(-1)).toMatchObject({ method: 'pty.data', params: { data: 'abcdef' } });
    FakePty.last.emit('xy');
    FakePty.last.exit(1, 9);
    expect(sent.slice(-2).map((m) => m['params'])).toEqual([
      { id: 'pty-1', data: 'xy' },
      { id: 'pty-1', exitCode: 1, signal: 9 },
    ]);
  });

  it('closing a session kills its PTYs; shutdown kills the rest and closes clients', async () => {
    const { call, daemon, closed } = await authed();
    const cwd = tmp();
    await call('session.create', { cwd, name: 's' });
    await call('pty.spawn', { cols: 80, rows: 24, sessionId: 's' });
    const inSession = FakePty.last;
    await call('pty.spawn', { cols: 80, rows: 24 });
    const loose = FakePty.last;
    loose.kill = () => {
      throw new Error('gone');
    };
    await call('session.close', { id: 's' });
    expect(inSession.killed).toBe(true);
    expect((await call('pty.spawn', { cols: 80, rows: 24, sessionId: 's' })).error?.code).toBe(-32012);
    daemon.shutdown();
    expect(daemon.hub.size).toBe(0);
    expect(closed).toEqual([[1001, 'daemon shutting down']]);
  });

  it('maps unexpected errors to Internal', async () => {
    const { call } = await authed(
      makeDaemon({
        ptyFactory: () => {
          throw new Error('spawn failed');
        },
      }),
    );
    expect((await call('pty.spawn', { cols: 80, rows: 24 })).error).toEqual({
      code: -32603,
      message: 'spawn failed',
    });
  });
});

describe('projects, doctor and shutdown', () => {
  it('runs rad init, reads and edits the configuration through the kit', async () => {
    const { call } = await authed();
    const dir = tmp();
    expect((await call('project.init', { dir, stack: ['node-ts'] })).result).toMatchObject({
      stack: ['node-ts'],
    });
    expect((await call('project.init', { dir })).error?.code).toBe(-32009);
    expect((await call('project.config', { dir })).result).toMatchObject({
      config: { stack: ['node-ts'], autonomy: 'L1' },
      composed: { stacks: ['node-ts'] },
    });
    expect((await call('project.configSet', { dir, key: 'autonomy', value: 'L3' })).result).toMatchObject({
      config: { autonomy: 'L3' },
    });
    expect((await call('project.configSet', { dir, key: 'stack', value: '[cobol]' })).error?.code).toBe(
      -32602,
    );
    expect((await call('project.config', { dir: tmp() })).error?.code).toBe(-32004);
    expect((await call('project.init', { dir: tmp() })).error?.code).toBe(-32012);
  });

  it('reports a broken kit as a failed precondition', async () => {
    const { call } = await authed(makeDaemon({ kitDir: tmp() }));
    expect((await call('project.config', { dir: tmp() })).error?.code).toBe(-32012);
  });

  it('runs the doctor and the real kit/project checks', async () => {
    const { call } = await authed();
    expect((await call('doctor.run')).result).toEqual({
      checks: [{ id: 'node', label: 'Node.js', status: 'ok', detail: 'v26', required: true }],
    });
    const real = makeDaemon({ doctor: undefined as never });
    const dir = tmp();
    const checks = await real.doctor(dir);
    expect(checks.find((c) => c.id === 'kit')).toMatchObject({ status: 'ok' });
    expect(checks.find((c) => c.id === 'project')).toMatchObject({ status: 'warn' });
    const broken = await makeDaemon({ doctor: undefined as never, kitDir: tmp() }).doctor();
    expect(broken.find((c) => c.id === 'kit')).toMatchObject({ status: 'fail' });
  }, 30_000);

  it('exports a diagnostic bundle without prompts, paths or secrets (RNF-10)', async () => {
    const home = tmp();
    const token = 'q3Vx9LmT2bKp7RzN4wYs8DcF6hJa1Ue5';
    writeFileSync(
      join(home, 'daemon.log'),
      `radomed escuchando\nhello token=${token}\nGH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789\n`,
    );
    const daemon = makeDaemon({ home });
    const { call } = await authed(daemon);
    await call('session.create', { name: 'cliente secreto', cwd: tmp() });
    daemon.emit({
      type: 'agent.started',
      sessionId: 'x',
      agentRunId: 'analyst-1',
      role: 'analyst',
      engine: 'claude',
      model: '',
      prompt: 'la contraseña de producción es hunter2',
      cwd: 'C:/repo',
      write: false,
    } as never);
    const r = (await call('doctor.export', { dir: tmp() })).result as DiagnosticBundle;
    const text = JSON.stringify(r);
    expect(r).toMatchObject({ format: 'radome-diagnostico/1', radome: { version: '9.9.9', sessions: 1 } });
    expect(r.memory).toBeUndefined();
    expect(r.events.byType).toMatchObject({ 'session.created': 1, 'agent.started': 1 });
    expect(r.events.last.find((e) => e['type'] === 'agent.started')).toMatchObject({
      agentRunId: 'analyst-1',
      engine: 'claude',
    });
    expect(r.redaction.droppedFields).toEqual(expect.arrayContaining(['prompt', 'cwd', 'name']));
    for (const leak of ['hunter2', 'cliente secreto', 'cliente-secreto', token, 'ghp_', 'C:/repo'])
      expect(text).not.toContain(leak);
    expect(r.log).toContain('radomed escuchando');
    expect(mayCall({ kind: 'agent', agentRunId: 'a' }, 'doctor.export')).toBe(false);
  });

  it('answers daemon.shutdown and then calls onShutdown', async () => {
    const onShutdown = vi.fn();
    const { call } = await authed(makeDaemon({ onShutdown }));
    expect((await call('daemon.shutdown')).result).toBeNull();
    expect(onShutdown).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(onShutdown).toHaveBeenCalledOnce();
  });
});

describe('agents graph (RF-M5-03)', () => {
  it('draws the session agents from the log and opens AGENTES as a graph', async () => {
    const store = new SqliteEventStore(':memory:');
    const { call, notes } = await authed(makeDaemon({}, store));
    await call('session.create', { cwd: tmp(), name: 'web' });
    const start = (id: string, sessionId: string) =>
      store.append({
        type: 'agent.started',
        sessionId,
        agentRunId: id,
        role: 'analyst',
        engine: 'codex',
        model: '',
        prompt: 'p',
        cwd: `/w/${id}`,
      });
    start('a1', 'web');
    start('a2', 'otra');
    expect((await call('agents.graph', { sessionId: 'web' })).result).toEqual({
      nodes: [
        { id: 'agent:a1', kind: 'agent', label: 'analyst', sub: 'codex', agentId: 'a1', state: 'starting' },
      ],
      edges: [],
    });
    expect(((await call('agents.graph', { all: true })).result!['nodes'] as unknown[]).length).toBe(2);
    // The focused session by default.
    await call('session.focus', { id: 'web' });
    expect(((await call('agents.graph')).result!['nodes'] as unknown[]).length).toBe(1);
    await call('view.open', { sessionId: 'web', kind: 'agents', mode: 'graph' });
    expect(notes('rad.event').slice(-2)).toMatchObject([
      { type: 'view.opened', viewId: 'agents' },
      { type: 'view.mode', sessionId: 'web', viewId: 'agents', mode: 'graph' },
    ]);
  });
});

describe('docs (M7)', () => {
  it('lists and reads the session folder documents and opens them in the DOCS tab', async () => {
    const { call, notes } = await authed();
    const dir = tmp();
    writeFileSync(join(dir, 'README.md'), '# Hola\n');
    await call('session.create', { cwd: dir, name: 'web' });
    expect((await call('docs.list', { sessionId: 'web' })).result).toEqual({
      root: dir,
      docs: [{ path: 'README.md', title: 'Hola', bytes: 7 }],
    });
    expect((await call('docs.read', { sessionId: 'web', path: 'README.md' })).result).toMatchObject({
      text: '# Hola\n',
    });
    expect((await call('docs.read', { sessionId: 'web', path: '../x.md' })).error).toMatchObject({
      code: -32602,
    });
    expect((await call('docs.open', { sessionId: 'web', path: 'nada.md' })).error).toMatchObject({
      code: -32004,
      message: 'no existe: nada.md',
    });
    const opened = (await call('docs.open', { sessionId: 'web', path: 'README.md' })).result!;
    expect(opened).toMatchObject({ view: { id: 'docs', kind: 'docs' }, path: 'README.md' });
    expect(notes('rad.event').slice(-2)).toMatchObject([
      { type: 'view.opened', viewId: 'docs' },
      { type: 'doc.opened', sessionId: 'web', path: 'README.md' },
    ]);
    // Once open, the tab is focused, not opened again.
    await call('docs.open', { sessionId: 'web' });
    expect(notes('rad.event').at(-1)).toMatchObject({ type: 'view.focused', viewId: 'docs' });
  });
});

describe('views (tabs) and terminals per view', () => {
  it('opens, focuses and closes tabs in the focused session; closing a terminal tab kills its shell', async () => {
    const { call, notes } = await authed();
    expect((await call('view.open', {})).error).toMatchObject({ code: -32004 });
    await call('session.create', { cwd: tmp(), name: 'web' });
    await call('session.focus', { id: 'web' });
    const opened = (await call('view.open', { command: ['lazygit', "it's"] })).result!;
    expect(opened['view']).toEqual({
      id: 'lazygit',
      kind: 'terminal',
      title: 'LAZYGIT',
      command: ['lazygit', "it's"],
    });
    expect(notes('rad.event').at(-1)).toMatchObject({ type: 'view.opened', viewId: 'lazygit' });
    await call('pty.spawn', { cols: 80, rows: 24, sessionId: 'web', viewId: 'lazygit' });
    expect(FakePty.last.opts.args).toEqual(['-l', '-Command', "& 'lazygit' 'it''s'"]);
    expect((await call('pty.list', { sessionId: 'web' })).result!['ptys']).toMatchObject([
      { viewId: 'lazygit' },
    ]);
    expect(
      (await call('pty.spawn', { cols: 80, rows: 24, sessionId: 'web', viewId: 'x' })).error,
    ).toMatchObject({
      code: -32004,
    });
    expect((await call('view.open', { sessionId: 'web', kind: 'config' })).error).toMatchObject({
      code: -32012,
    });
    expect((await call('view.focus', { sessionId: 'web', viewId: 'terminal' })).result).toMatchObject({
      activeView: 'terminal',
    });
    const closed = (await call('view.close', { sessionId: 'web', viewId: 'lazygit' })).result!;
    expect(FakePty.last.killed).toBe(true);
    expect(closed['views']).toEqual([{ id: 'terminal', kind: 'terminal', title: 'TERMINAL' }]);
  });

  it('puts the rad shim first on PATH and reports whether a desktop window is connected', async () => {
    const daemon = makeDaemon({ binDir: 'H:/home/bin', env: () => ({ Path: 'C:/bin' }) });
    const { call } = await authed(daemon);
    expect((await call('daemon.status')).result).toMatchObject({ gui: false });
    const gui = client(daemon);
    await gui.call('daemon.hello', { token: 'secret', client: 'desktop' });
    expect((await call('daemon.status')).result).toMatchObject({ gui: true });
    await call('pty.spawn', { cols: 80, rows: 24 });
    expect(FakePty.last.opts.env['Path']).toBe('H:/home/bin;C:/bin');
  });

  it('plays the splash before the prompt when Python is there and the project allows it', async () => {
    let found: { python: string | undefined; script: string | undefined } = {
      python: 'C:/py.exe',
      script: 'C:/s.py',
    };
    const { call } = await authed(makeDaemon({ splash: () => found }));
    const cwd = tmp();
    await call('session.create', { cwd, name: 'web' });
    expect((await call('ui.splash')).result).toEqual({ enabled: true, animated: true });
    const r = await call('pty.spawn', { cols: 80, rows: 24, sessionId: 'web', splash: true });
    expect(r.result).toMatchObject({ splash: true });
    expect(FakePty.last.opts.args).toEqual(['-l', '-NoExit', '-Command', "& 'C:/py.exe' 'C:/s.py'"]);
    found = { python: undefined, script: 'C:/s.py' };
    expect((await call('ui.splash', { sessionId: 'web' })).result).toEqual({
      enabled: true,
      animated: false,
    });
    expect(
      (await call('pty.spawn', { cols: 80, rows: 24, sessionId: 'web', splash: true })).result,
    ).toMatchObject({
      splash: false,
    });
    expect(FakePty.last.opts.args).toEqual(['-l']);
    await call('project.init', { dir: cwd, stack: ['node-ts'] });
    await call('project.configSet', { dir: cwd, key: 'ui.splash', value: 'false' });
    found = { python: 'C:/py.exe', script: 'C:/s.py' };
    expect((await call('ui.splash', { sessionId: 'web' })).result).toEqual({
      enabled: false,
      animated: false,
    });
  }, 30_000);
});
