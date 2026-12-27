import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineInfo } from '@radome/protocol';
import { FakeEngine } from '@radome/providers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqliteEventStore } from './event-store.ts';
import { agentEnv } from './agents.ts';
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
const daemons: Daemon[] = [];
afterEach(() => {
  // Close the memory indexes before removing their folders (Windows keeps open files).
  for (const d of daemons.splice(0)) d.memory.close();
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

function setup(store = new SqliteEventStore(':memory:'), fake = new FakeEngine(), kitDir?: string) {
  const home = tmp();
  const daemon = new Daemon({
    token: 't',
    version: '1',
    home,
    ...(kitDir ? { kitDir } : {}),
    store,
    ptyFactory: () => undefined as never,
    shell: () => ({ shell: 'x', args: [] }),
    cwd: () => home,
    env: () => ({ PATH: 'p' }),
    launcher: fake.launcher,
    engines: async () => ENGINES,
    memory: { embedder: null, watch: false, git: () => undefined },
  });
  daemons.push(daemon);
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
  /** Another client of the same daemon (an agent's rad or radome-memory). */
  const connect = () => {
    const out: Msg[] = [];
    const c = daemon.connect({ send: (t) => out.push(JSON.parse(t) as Msg), close: () => {} });
    let k = 0;
    return async (method: string, params?: unknown) => {
      const id = ++k;
      await c.onMessage(
        JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }),
      );
      return out.find((m) => m.id === id)!;
    };
  };
  return { daemon, fake, call, sent, home, connect };
}

describe('agents', () => {
  it('AC1: includes only installed skills for the agent role in its brief', async () => {
    const { call, fake } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const dir = tmp();
    await call('project.init', { dir, stack: ['node-ts'] });
    const skillsDir = join(dir, '.radome', 'skills');
    for (const [pack, name] of [
      ['radome', 'implement-feature'],
      ['addy', 'test-driven-development'],
      ['radome', 'intake'],
    ] as const) {
      mkdirSync(join(skillsDir, pack, name), { recursive: true });
      writeFileSync(join(skillsDir, pack, name, 'SKILL.md'), `# ${name}\n`);
    }
    writeFileSync(
      join(dir, '.radome', 'skills.lock.yaml'),
      'version: 1\npacks:\n  radome:\n    source: local:kit/skills\n    commit: v1\n    path: skills\n    skills:\n      implement-feature: sha\n      test-driven-development: sha\n      intake: sha\n  addy:\n    source: github:addyosmani/agent-skills\n    commit: abc\n    path: skills\n    skills:\n      test-driven-development: sha\ngenerated: []\n',
    );
    const r = await call('agent.ask', { prompt: 'Implementa', role: 'backend', cwd: dir });
    expect(r.error).toBeUndefined();
    const prompt = fake.last.opts.request.prompt;
    expect(prompt).toContain(
      'Skills de tu rol (léelas cuando la tarea lo pida):\n- implement-feature: .radome/skills/radome/implement-feature/SKILL.md\n- test-driven-development: .radome/skills/addy/test-driven-development/SKILL.md',
    );
    expect(prompt.indexOf('Skills de tu rol')).toBeLessThan(prompt.indexOf('Tarea:'));
    expect(prompt).not.toContain('intake: .radome/skills/radome/intake/SKILL.md');
  });

  it('AC4: an invalid skills lock does not stop the agent and omits the skills section', async () => {
    const { call, fake } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const dir = tmp();
    await call('project.init', { dir, stack: ['node-ts'] });
    writeFileSync(join(dir, '.radome', 'skills.lock.yaml'), 'version: 2\npacks: []\ngenerated: []\n');

    const r = await call('agent.ask', { prompt: 'Implementa', role: 'backend', cwd: dir });
    expect(r.error).toBeUndefined();
    expect(fake.last.opts.request.prompt).not.toContain('Skills de tu rol');
    expect(fake.last.opts.request.prompt).toMatch(/\n\nTarea:\nImplementa$/);
  });

  it('AC4: an unreadable kit does not stop an agent without a project', async () => {
    const home = tmp();
    const { call, fake } = setup(undefined, undefined, join(home, 'missing-kit'));
    await call('daemon.hello', { token: 't', client: 'x' });

    const r = await call('agent.ask', { prompt: 'Implementa', role: 'backend', cwd: home });
    expect(r.error).toBeUndefined();
    expect(fake.last.opts.request.prompt).toBe('Implementa');
  });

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
    expect(run.request.prompt).toMatch(/^Actúas con el rol «backend» de RADOME\. Objetivo del rol: .+\n\n/);
    expect(run.request.prompt).toContain(
      '«radome-memory» con las herramientas search, read_section, related, recall',
    );
    expect(run.request.prompt).toContain('# Mapa de conocimiento');
    expect(run.request.prompt).toMatch(/\n\nTarea:\nañade un test$/);
    expect(run.request.mcp).toMatchObject({
      name: 'radome-memory',
      command: process.execPath,
      tools: ['search', 'read_section', 'related', 'recall'],
    });
    expect(run.request.mcp!.args).toEqual(
      expect.arrayContaining([
        '--agent',
        'backend-1',
        '--dir',
        dir,
        '--tools',
        'search,read_section,related,recall',
      ]),
    );
    expect(r['briefTokens']).toBeGreaterThan(100);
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
    const [listed] = (await call('agent.list', { all: true })).result!['agents'] as { id: string }[];
    expect((await call('agent.list', { ids: [listed!.id, 'nadie-1'] })).result!['agents']).toEqual([listed]);
    expect((await call('agent.list', { ids: [] })).result!['agents']).toEqual([]);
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

  it('rad compact: the agent summarises, the summary goes to memory and it restarts clean', async () => {
    const { call, fake, sent } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const dir = tmp();
    await call('project.init', { dir, stack: ['node-ts'] });
    const events = () =>
      sent.filter((m) => m.method === 'rad.event').map((m) => m.params as Record<string, unknown>);
    const agent = async (id: string) => (await call('agent.get', { id })).result!;

    // Over the policy's 85 %, it compacts on its own: summary in its own engine session, read-only.
    // An estimate never does: it can overshoot, and compacting makes the agent repeat its work.
    await call('agent.ask', { prompt: 'refactoriza el login', role: 'analyst', cwd: dir });
    const first = fake.last;
    first.play(
      { kind: 'session', id: 's-1' },
      { kind: 'context', used: 190_000, window: 200_000, estimated: true },
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(fake.runs).toHaveLength(1);
    first.play(
      { kind: 'text', text: 'Llevo la mitad' },
      { kind: 'context', used: 170_000, window: 200_000, estimated: false },
    );
    await vi.waitFor(() => expect(fake.runs).toHaveLength(2));
    expect(first.stopped).toBe(true);
    expect(fake.last.opts.request).toMatchObject({ resume: 's-1', write: false });
    expect(fake.last.opts.request.mcp).toBeUndefined();
    expect(fake.last.opts.request.prompt).toMatch(/^Tu contexto está casi lleno/);
    expect(await agent('analyst-1')).toMatchObject({ state: 'compacting' });
    fake.last.play(
      { kind: 'text', text: 'Hecho: login.ts. Falta: tests.' },
      { kind: 'usage', usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } },
      { kind: 'done' },
    );
    await vi.waitFor(() => expect(fake.runs).toHaveLength(3));
    const restart = fake.last.opts.request;
    expect(restart.resume).toBeUndefined();
    expect(restart.prompt).toContain('refactoriza el login\n\nYa habías empezado esta tarea');
    expect(restart.prompt).toContain('<<<\nHecho: login.ts. Falta: tests.\n>>>');
    expect(await agent('analyst-1')).toMatchObject({
      state: 'starting',
      compactions: 1,
      text: 'Llevo la mitad',
    });
    expect((await agent('analyst-1'))['context']).toBeUndefined();
    const compacted = events().find((e) => e['type'] === 'agent.compacted')!;
    expect(compacted).toMatchObject({ by: 'agent', auto: true, usedTokens: 170_000, factId: 'f-1' });
    expect(events().some((e) => e['type'] === 'memory.fact' && e['action'] === 'remembered')).toBe(true);

    // Without an engine session (or if the summary fails), RADOME writes it.
    await call('agent.ask', { prompt: 'documenta', role: 'architect', cwd: dir });
    await call('agent.compact', { id: 'architect-1' });
    await vi.waitFor(() =>
      expect(fake.last.opts.request.prompt).toContain('RADOME no pudo pedirte el resumen'),
    );
    fake.last.play(
      { kind: 'session', id: 's-2' },
      { kind: 'context', used: 1000, window: 200_000, estimated: false },
    );
    await call('agent.compact', { id: 'architect-1' });
    fake.last.play({ kind: 'error', message: 'sin cuota' });
    await vi.waitFor(() => expect(fake.last.opts.request.resume).toBeUndefined());
    expect(
      events()
        .filter((e) => e['type'] === 'agent.compacted')
        .map((e) => e['by']),
    ).toEqual(['agent', 'radome', 'radome']);

    // Without id: the fullest context of the session; a finished agent cannot be compacted.
    fake.last.play({ kind: 'context', used: 50_000, window: 200_000, estimated: false });
    const pick = (await call('agent.compact', {})).result!;
    expect(pick['id']).toBe('architect-1');
    await vi.waitFor(() => expect(fake.last.opts.request.resume).toBeUndefined());
    fake.last.play({ kind: 'done' });
    await vi.waitFor(async () => expect((await agent('architect-1'))['state']).toBe('done'));
    expect((await call('agent.compact', { id: 'architect-1' })).error?.message).toContain(
      'no se puede compactar',
    );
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

describe('who is calling (RNF-06, RNF-07)', () => {
  it('gives each agent run its own credential, lets it do only what an agent may and revokes it when it ends', async () => {
    const { call, sent, fake, connect } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const dir = tmp();
    await call('project.init', { dir, stack: ['node-ts'] });
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'docs', 'a.md'), '# Puertos\n\nEl daemon escucha en local.\n');
    const id = (await call('agent.ask', { prompt: 'p', role: 'analyst', cwd: dir })).result!['id'] as string;
    const run = fake.last;
    const credential = run.opts.env['RADOME_AGENT_CREDENTIAL']!;
    expect(credential).toMatch(/^[\w-]{32}$/);
    // Its radome-memory gets the same one.
    const args = run.opts.request.mcp!.args;
    expect(args[args.indexOf('--credential') + 1]).toBe(credential);

    const agent = connect();
    expect((await agent('daemon.hello', { token: credential, client: 'rad' })).result).toMatchObject({
      caller: { kind: 'agent', agentRunId: id },
    });
    // It reads and searches, as itself whatever it claims to be.
    await agent('memory.search', { dir, agentRunId: 'reviewer-9', query: 'daemon' });
    const q = sent.filter((m) => (m.params as { type?: string })?.type === 'memory.query').at(-1)!;
    expect(q.params).toMatchObject({ agentRunId: id });
    expect((await agent('agent.list')).result).toBeDefined();
    // What a person decides is refused, and recorded.
    for (const [method, params] of [
      ['flow.approve', { taskId: '1' }],
      ['memory.forget', { dir, id: 'f-1' }],
      ['pty.write', { id: 'p', data: 'x' }],
      ['agent.ask', { prompt: 'p', role: 'analyst', cwd: dir }],
    ] as const) {
      const r = await agent(method, params);
      expect(r.error, method).toMatchObject({ code: -32013 });
    }
    const denied = sent.filter((m) => (m.params as { type?: string })?.type === 'policy.denied');
    expect(denied.at(-1)!.params).toMatchObject({ action: 'agent.ask', rule: 'person_only' });

    // The person's connection is unaffected.
    expect((await call('daemon.hello', { token: 't', client: 'x' })).result).toMatchObject({
      caller: { kind: 'person' },
    });

    run.play({ kind: 'done', text: 'ok' } as never);
    await run.finished;
    await new Promise((r) => setTimeout(r, 0));
    const late = connect();
    expect((await late('daemon.hello', { token: credential, client: 'rad' })).error).toMatchObject({
      code: -32001,
    });
  });
});

describe("an agent's environment", () => {
  it('drops forge credentials and says who the agent is', () => {
    const env = agentEnv(
      { PATH: 'p', GH_TOKEN: 'x', github_token: 'y', GITLAB_TOKEN: 'z', ANTHROPIC_API_KEY: 'k' },
      { id: 'backend-1', sessionId: 's' },
      'c',
    );
    expect(env).toEqual({
      PATH: 'p',
      ANTHROPIC_API_KEY: 'k',
      RADOME: '1',
      RADOME_SESSION: 's',
      RADOME_AGENT: 'backend-1',
      RADOME_AGENT_CREDENTIAL: 'c',
    });
  });
});

describe('shared memory', () => {
  const docs = (dir: string) => {
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(
      join(dir, 'docs', 'auth.md'),
      '# Autenticación\n\nEl cliente envía el token en daemon.hello.\n\n## Puertos\n\nEl daemon escucha en el 47321 en local.\n',
    );
  };

  it('serves search, sections and facts to an agent within its budget, and records every query', async () => {
    const { call, sent, daemon } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const dir = tmp();
    await call('project.init', { dir, stack: ['node-ts'] });
    writeFileSync(
      join(dir, '.radome', 'radome.yaml'),
      `${readFileSync(join(dir, '.radome', 'radome.yaml'), 'utf8')}memory:\n  budget: 60\n`,
    );
    docs(dir);
    const agent = (await call('agent.ask', { prompt: 'p', role: 'analyst', cwd: dir })).result!;
    const id = agent['id'] as string;

    const s = (await call('memory.search', { agentRunId: id, query: 'token daemon' })).result!;
    expect(s).toMatchObject({ mode: 'lexical', budgetLeft: 60 - (s['tokens'] as number) });
    expect((s['hits'] as { ref: string }[])[0]!.ref).toBe('docs/auth.md#autenticación');
    const q = sent.find(
      (m) => m.method === 'rad.event' && (m.params as { type: string }).type === 'memory.query',
    )!.params;
    expect(q).toMatchObject({
      tool: 'search',
      agentRunId: id,
      query: 'token daemon',
      tokensServed: s['tokens'],
    });

    const read = (await call('memory.read', { agentRunId: id, ref: 'docs/auth.md#puertos' })).result!;
    expect(read['section']).toMatchObject({ anchor: 'puertos', body: expect.stringContaining('47321') });
    const used = daemon.agents.agents.get(id)!.memoryTokens!;
    expect(used).toBeGreaterThan(s['tokens'] as number);

    // Spend the rest: searches come back empty and reads are refused.
    while (((daemon.agents.agents.get(id)!.memoryTokens ?? 0) as number) < 60)
      await call('memory.read', { agentRunId: id, ref: 'docs/auth.md' });
    expect((await call('memory.search', { agentRunId: id, query: 'token' })).result).toMatchObject({
      hits: [],
      budgetLeft: 0,
    });
    expect((await call('memory.read', { agentRunId: id, ref: 'docs/auth.md' })).error!.message).toContain(
      'agotado',
    );

    // People are not budgeted.
    expect(
      ((await call('memory.search', { dir, query: 'token' })).result!['hits'] as unknown[]).length,
    ).toBeGreaterThan(0);
    expect(
      (
        (await call('memory.related', { dir, ref: 'docs/auth.md#puertos' })).result!['hits'] as {
          ref: string;
        }[]
      )[0]!.ref,
    ).toBe('docs/auth.md#autenticación');
    expect((await call('memory.read', { dir, ref: 'docs/nada.md' })).error).toMatchObject({ code: -32004 });
  });

  it("lets a person explore the index, a section's neighbourhood and who read it (RF-M6-08, RF-M7-05)", async () => {
    const { call } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const dir = tmp();
    await call('project.init', { dir, stack: ['node-ts'] });
    docs(dir);
    await call('memory.reindex', { dir });
    const id = (await call('agent.ask', { prompt: 'p', role: 'analyst', cwd: dir })).result!['id'] as string;
    await call('memory.read', { agentRunId: id, ref: 'docs/auth.md#puertos' });
    await call('memory.read', { dir, ref: 'docs/auth.md#puertos' });
    const outline = (await call('memory.outline', { dir })).result!;
    expect(outline['files']).toContainEqual(expect.objectContaining({ path: 'docs/auth.md', sections: 2 }));
    expect(
      (
        (await call('memory.outline', { dir, path: 'docs/auth.md' })).result!['sections'] as { ref: string }[]
      ).map((h) => h.ref),
    ).toEqual(['docs/auth.md#autenticación', 'docs/auth.md#puertos']);
    const f = (await call('memory.remember', { dir, fact: 'El 47321 es fijo', evidence: 'docs/auth.md' }))
      .result!;
    const g = (await call('memory.graph', { dir, ref: 'docs/auth.md#puertos' })).result!;
    expect(g['center']).toMatchObject({ ref: 'docs/auth.md#puertos' });
    expect(g['links']).toEqual([expect.objectContaining({ relation: 'near' })]);
    expect(g['facts']).toEqual([expect.objectContaining({ id: f['id'] })]);
    expect(g['usage']).toEqual([
      expect.objectContaining({
        ref: 'docs/auth.md#puertos',
        reads: 2,
        readers: [expect.objectContaining({ who: 'persona' }), expect.objectContaining({ who: id })],
      }),
    ]);
    expect((await call('memory.usage', { dir, limit: 1 })).result!['sections']).toHaveLength(1);
    expect(
      (await call('memory.edit', { dir, id: f['id'], fact: 'El 47321 es el de siempre' })).result,
    ).toMatchObject({ text: 'El 47321 es el de siempre', evidence: 'docs/auth.md' });
    expect((await call('memory.edit', { agentRunId: id, id: f['id'], fact: 'x' })).error!.message).toContain(
      'solo una persona',
    );
  });

  it('agents remember into the session only; people approve or forget', async () => {
    const { call, sent } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const dir = tmp();
    await call('project.init', { dir, stack: ['node-ts'] });
    const id = (await call('agent.ask', { prompt: 'p', role: 'orchestrator', cwd: dir })).result![
      'id'
    ] as string;
    const tools = ['search', 'remember'];
    const f = (
      await call('memory.remember', {
        agentRunId: id,
        tools,
        fact: 'Se usa el puerto 47400',
        scope: 'project',
      })
    ).result!;
    expect(f).toMatchObject({ id: 'f-1', scope: 'session', agentRunId: id, sessionId: expect.any(String) });
    expect(
      (await call('memory.remember', { agentRunId: id, tools: ['search'], fact: 'x' })).error!.message,
    ).toContain('no puede guardar');
    expect((await call('memory.promote', { agentRunId: id, id: 'f-1' })).error!.message).toContain(
      'solo una persona',
    );
    expect((await call('memory.promote', { dir, id: 'f-1' })).result).toMatchObject({ scope: 'project' });
    expect(
      ((await call('memory.recall', { dir, topic: 'puerto' })).result!['facts'] as unknown[]).length,
    ).toBe(1);
    // The MEMORY view lists the facts on every query: its listing is no query, or it would loop.
    const queries = () =>
      sent.filter(
        (m) =>
          m.method === 'rad.event' &&
          (m.params as { type: string; tool?: string }).type === 'memory.query' &&
          (m.params as { tool?: string }).tool === 'recall',
      ).length;
    const before = queries();
    await call('memory.recall', { dir, limit: 50 });
    expect(queries()).toBe(before);
    await call('memory.recall', { dir, topic: 'puerto' });
    expect(queries()).toBe(before + 1);
    expect((await call('memory.forget', { dir, id: 'f-1' })).result).toMatchObject({ id: 'f-1' });
    const actions = sent
      .filter((m) => m.method === 'rad.event' && (m.params as { type: string }).type === 'memory.fact')
      .map((m) => (m.params as { action: string }).action);
    expect(actions).toEqual(['remembered', 'promoted', 'forgotten']);
  });

  it('reindexes, reports stats and the map, and needs a project', async () => {
    const { call } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const dir = tmp();
    await call('project.init', { dir, stack: ['node-ts'] });
    docs(dir);
    const r = (await call('memory.reindex', { dir })).result!;
    expect(r['stats']).toMatchObject({ files: 2, vectors: 'off' });
    expect((await call('memory.stats', { dir })).result).toMatchObject({ docs: 2 });
    expect((await call('memory.map', { dir })).result!['text'] as string).toContain(
      'auth.md — Autenticación',
    );
    const loose = tmp();
    expect((await call('memory.search', { dir: loose, query: 'x' })).error).toMatchObject({
      code: -32012,
      message: expect.stringContaining('rad init'),
    });
    // Without a project the agent still runs, just without memory.
    await call('agent.ask', { prompt: 'p', role: 'analyst', cwd: loose });
  });
});
