import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineInfo } from '@radome/protocol';
import { FakeEngine } from '@radome/providers';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteEventStore } from './event-store.ts';
import { Daemon } from './rpc-server.ts';

type Msg = {
  id?: number;
  method?: string;
  params?: unknown;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
};

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'radome-a-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ENGINES: EngineInfo[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    installed: true,
    path: 'C:/bin/claude.exe',
    auth: 'ok',
    login: [],
    install: '',
  },
  {
    id: 'copilot',
    label: 'Copilot CLI',
    installed: true,
    path: 'C:/bin/copilot.exe',
    auth: 'unknown',
    login: [],
    install: '',
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    installed: false,
    auth: 'unknown',
    login: [],
    install: 'npm install -g @openai/codex',
  },
];

function setup(store = new SqliteEventStore(':memory:'), fake = new FakeEngine()) {
  const home = tmp();
  const daemon = new Daemon({
    token: 't',
    version: '1',
    home,
    store,
    ptyFactory: () => undefined as never,
    shell: () => ({ shell: 'x', args: [] }),
    cwd: () => home,
    env: () => ({ PATH: 'p' }),
    launcher: fake.launcher,
    engines: async () => ENGINES,
  });
  const sent: Msg[] = [];
  const h = daemon.connect({ send: (t) => sent.push(JSON.parse(t) as Msg), close: () => {} });
  let n = 0;
  const call = async (method: string, params?: unknown) => {
    const id = ++n;
    await h.onMessage(
      JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }),
    );
    return sent.find((m) => m.id === id)!;
  };
  return { daemon, fake, call, sent, home };
}

describe('agents', () => {
  it('rad ask: picks the session for the folder, the engine for the role, and records what the engine does', async () => {
    const { call, fake, sent, home } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const dir = tmp();
    await call('project.init', { dir, stack: ['node-ts'] });
    await call('engine.use', { dir, engine: 'copilot', role: 'backend', model: 'gpt-6-luna' });
    const r = (await call('agent.ask', { prompt: 'añade un test', role: 'backend', cwd: dir })).result!;
    expect(r).toMatchObject({
      id: 'backend-1',
      engine: 'copilot',
      model: 'gpt-6-luna',
      state: 'starting',
      cwd: dir,
    });
    const run = fake.last.opts;
    expect(run.engine).toBe('copilot');
    expect(run.path).toBe('C:/bin/copilot.exe');
    expect(run.request).toMatchObject({ cwd: dir, model: 'gpt-6-luna', write: false });
    expect(run.request.prompt).toMatch(
      /^Actúas con el rol «backend» de RADOME\. Objetivo del rol: .+\n\nañade un test$/,
    );
    expect(run.request.usageFile).toBe(join(home, 'agents', 'backend-1.usage.json'));
    expect(run.env).toMatchObject({
      PATH: 'p',
      RADOME: '1',
      RADOME_AGENT: 'backend-1',
      RADOME_SESSION: r['sessionId'],
    });

    fake.last.play(
      { kind: 'session', id: 'cop-1', model: 'gpt-6-luna' },
      { kind: 'thinking' },
      { kind: 'thinking' },
      { kind: 'tool', tool: 'view', target: 'package.json' },
      { kind: 'text', text: '' },
      { kind: 'text', text: 'hecho' },
      { kind: 'context', used: 13000, window: 200000, estimated: true },
      { kind: 'usage', usage: { input: 3, output: 5, cacheRead: 1, cacheWrite: 2, premiumRequests: 1 } },
      { kind: 'limit', window: '5h', utilization: 0.4 },
      { kind: 'limit', window: '5h', utilization: 0.4 },
      { kind: 'done' },
    );
    const a = (await call('agent.get', { id: 'backend-1' })).result!;
    expect(a).toMatchObject({
      state: 'done',
      engineSessionId: 'cop-1',
      text: 'hecho',
      lastTool: 'view package.json',
      context: { usedTokens: 13000, estimated: true },
      usage: { premiumRequests: 1 },
    });
    const types = sent
      .filter((m) => m.method === 'rad.event')
      .map((m) => (m.params as { type: string }).type);
    // thinking (once, deduplicated) and done; the tool shows through agent.tool
    expect(types.filter((t) => t === 'agent.state')).toHaveLength(2);
    expect(types.filter((t) => t === 'engine.limits')).toHaveLength(1);
    expect((await call('agent.list')).result!['agents']).toEqual([]);
    expect((await call('agent.list', { all: true })).result!['agents']).toHaveLength(1);
    const engines = (await call('engine.list', { dir })).result!;
    expect(engines).toMatchObject({ default: 'claude', roles: { backend: { engine: 'copilot' } } });
    expect(engines['limits']).toEqual([{ engine: 'copilot', window: '5h', utilization: 0.4 }]);
    expect((await call('engine.list')).result).toMatchObject({ default: 'claude', roles: {} });
    expect((await call('engine.use', { dir, engine: 'codex' })).result).toMatchObject({
      config: { engines: { default: 'codex' } },
    });
  });

  it('pause, resume on the same engine session, stop, reassign and failures', async () => {
    const { call, fake } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const cwd = tmp();
    await call('session.create', { cwd, name: 'w' });
    const a = (await call('agent.ask', { prompt: 'p', sessionId: 'w', write: true })).result!;
    expect(a).toMatchObject({ id: 'orchestrator-1', engine: 'claude', cwd, write: true });
    const first = fake.last;
    first.play(
      { kind: 'session', id: 'cs-1' },
      { kind: 'usage', usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 } },
    );
    expect((await call('agent.pause', { id: 'orch' })).result).toMatchObject({ state: 'paused' });
    expect(first.stopped).toBe(true);
    first.play({ kind: 'text', text: 'ignored after stop' });
    expect((await call('agent.pause', { id: 'orch' })).error?.code).toBe(-32012);

    await call('agent.resume', { id: 'orchestrator-1' });
    const second = fake.last;
    expect(second.opts.request).toMatchObject({
      resume: 'cs-1',
      prompt: 'Continúa la tarea donde la dejaste.',
    });
    second.play(
      { kind: 'usage', usage: { input: 5, output: 1, cacheRead: 0, cacheWrite: 0 } },
      { kind: 'text', text: 'mitad' },
    );
    expect((await call('agent.get', { id: 'orchestrator-1' })).result!['usage']).toEqual({
      input: 15,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
    });

    expect((await call('agent.reassign', { id: 'orchestrator-1', engine: 'codex' })).error).toMatchObject({
      code: -32012,
      message: expect.stringContaining('npm install -g @openai/codex'),
    });
    const moved = (await call('agent.reassign', { id: 'orchestrator-1', engine: 'copilot', model: 'm' }))
      .result!;
    expect(moved).toMatchObject({
      engine: 'copilot',
      model: 'm',
      previousEngines: ['claude'],
      state: 'starting',
    });
    expect(second.stopped).toBe(true);
    expect(fake.last.opts.request.resume).toBeUndefined();
    expect(fake.last.opts.request.prompt).toContain('Su última respuesta fue:\nmitad');
    fake.last.play({ kind: 'error', message: 'sin cuota' });
    expect((await call('agent.get', { id: 'orchestrator-1' })).result).toMatchObject({
      state: 'failed',
      error: 'sin cuota',
    });
    expect((await call('agent.stop', { id: 'orchestrator-1' })).error?.code).toBe(-32012);

    await call('agent.ask', { prompt: 'q', sessionId: 'w', role: 'analyst' });
    expect((await call('agent.stop', { id: 'analyst-1' })).result).toMatchObject({ state: 'stopped' });
    expect((await call('agent.get', { id: 'nadie' })).error?.code).toBe(-32004);
    await call('session.close', { id: 'w' });
    expect((await call('agent.ask', { prompt: 'q', sessionId: 'w' })).error?.code).toBe(-32012);
    expect((await call('agent.ask', { prompt: 'q', engine: 'codex', cwd })).error?.code).toBe(-32012);
  });

  it('uses the focused session, or creates one, when no folder is given', async () => {
    const { call, home } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    expect((await call('agent.ask', { prompt: 'p' })).result).toMatchObject({ cwd: home });
    const other = tmp();
    await call('session.create', { cwd: other, name: 'otra' });
    await call('session.focus', { id: 'otra' });
    expect((await call('agent.ask', { prompt: 'p' })).result).toMatchObject({
      sessionId: 'otra',
      cwd: other,
    });
  });

  it('pauses running agents on shutdown and marks orphans as failed after a restart', async () => {
    const db = join(tmp(), 'radome.db');
    const one = setup(new SqliteEventStore(db));
    await one.call('daemon.hello', { token: 't', client: 'x' });
    await one.call('agent.ask', { prompt: 'a', role: 'backend' });
    await one.call('agent.ask', { prompt: 'b', role: 'verifier' });
    expect(one.daemon.agentManager.running).toBe(2);
    one.fake.runs[1]!.play({ kind: 'thinking' });
    one.daemon.agentManager.shutdown();
    expect(one.fake.runs.every((r) => r.stopped)).toBe(true);
    // a crash: the store has a running agent the new daemon knows nothing about
    one.daemon.opts.store.append({ type: 'agent.state', agentRunId: 'backend-1', state: 'thinking' });
    one.daemon.shutdown();
    const two = setup(new SqliteEventStore(db));
    await two.call('daemon.hello', { token: 't', client: 'x' });
    expect((await two.call('agent.get', { id: 'backend-1' })).result).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('rad agent resume'),
    });
    expect((await two.call('agent.get', { id: 'verifier-1' })).result).toMatchObject({ state: 'paused' });
    expect((await two.call('daemon.status')).result).toMatchObject({ agents: 0 });
    two.daemon.shutdown();
  });
});
