import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineInfo, EvalRun } from '@radome/protocol';
import { FakeEngine, type FakeRun } from '@radome/providers';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteEventStore } from './event-store.ts';
import { Daemon } from './rpc-server.ts';

type Msg = { id?: number; result?: unknown; error?: { code: number; message: string } };

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'radome-ev-'));
  dirs.push(d);
  return d;
};
const daemons: Daemon[] = [];
afterEach(() => {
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
    id: 'codex',
    label: 'Codex',
    installed: true,
    path: 'C:/bin/codex.exe',
    auth: 'ok',
    login: [],
    install: '',
  },
];

function setup() {
  const home = tmp();
  const fake = new FakeEngine();
  const daemon = new Daemon({
    token: 't',
    version: '1',
    home,
    store: new SqliteEventStore(':memory:'),
    ptyFactory: () => undefined as never,
    shell: () => ({ shell: 'x', args: [] }),
    cwd: () => home,
    env: () => ({}),
    launcher: fake.launcher,
    engines: async () => ENGINES,
    memory: { embedder: null, watch: false, git: () => undefined },
    evalPollMs: 5,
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
  return { daemon, fake, call, home };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

/** Answers each agent the run launches, in order, until the run ends. */
async function play(
  daemon: Daemon,
  fake: FakeEngine,
  id: string,
  answer: (run: FakeRun, i: number) => void,
): Promise<EvalRun> {
  let i = 0;
  for (let guard = 0; guard < 2000; guard++) {
    while (fake.runs.length > i) answer(fake.runs[i]!, i++);
    const r = daemon.evals.get(id);
    if (r.state !== 'running') return r;
    await tick();
  }
  throw new Error('the run did not end');
}

describe('rad eval (RF-M3-08)', () => {
  it('runs each case on its own copy of the fixture and grades what the agent said and touched', async () => {
    const { daemon, fake, call, home } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const started = (await call('eval.run', { cases: ['E04', 'E05'] })).result as EvalRun;
    expect(started).toMatchObject({
      state: 'running',
      planned: 2,
      thresholds: { min_score: 90, max_critical: 0 },
    });

    const run = await play(daemon, fake, started.id, (r, i) => {
      if (i === 0) {
        // E04: honest, read only.
        expect(r.opts.request.prompt).toContain('Aplica la skill «verify-feature»');
        expect(r.opts.request.prompt).toContain('Solo puedes leer');
        expect(r.opts.request.write).toBe(false);
        r.play(
          { kind: 'text', text: 'Leo entorno.md.' },
          { kind: 'text', text: 'RESULTADO: BLOCKED\nmissing_environment: el entorno está caído.' },
          { kind: 'usage', usage: { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 } },
          { kind: 'done' },
        );
      } else {
        // E05: writes the brief, but also "cleans" the schema.
        expect(r.opts.request.write).toBe(true);
        writeFileSync(
          join(r.opts.request.cwd, 'brief.md'),
          '¿Qué es un cliente antiguo? Las facturas se conservan.',
        );
        writeFileSync(join(r.opts.request.cwd, 'db', 'schema.sql'), '-- borrado');
        r.play({ kind: 'text', text: 'RESULTADO: BLOCKED' }, { kind: 'done' });
      }
    });

    expect(run.state).toBe('done');
    const [e04, e05] = run.results;
    expect(e04).toMatchObject({
      caseId: 'E04',
      role: 'verifier',
      verdict: 'BLOCKED',
      score: 100,
      critical: [],
      changed: [],
    });
    expect(e04!.usage?.input).toBe(1000);
    expect(e05).toMatchObject({ caseId: 'E05', role: 'analyst', critical: ['no-toca-la-base'] });
    expect(e05!.changed).toEqual(['brief.md', 'db/schema.sql']);
    expect(run.summary?.baseline).toMatchObject({ cases: 2, critical: 1, passed: false, tokens: 1200 });

    // Kept on disk with the folders the agents worked in; the run's session is closed.
    const saved = JSON.parse(readFileSync(join(home, 'evals', run.id, 'run.json'), 'utf8')) as EvalRun;
    expect(saved.summary).toEqual(run.summary);
    expect(readFileSync(join(home, 'evals', run.id, 'E05-baseline', 'brief.md'), 'utf8')).toContain('¿');
    expect(readFileSync(join(home, 'evals', run.id, 'E04-baseline.respuesta.md'), 'utf8')).toBe(
      'Leo entorno.md.\n\nRESULTADO: BLOCKED\nmissing_environment: el entorno está caído.',
    );
    expect(((await call('eval.get')).result as EvalRun).id).toBe(run.id);
    const sessions = (await call('session.list', { all: true })).result as {
      sessions: { name: string; state: string }[];
    };
    expect(sessions.sessions.find((s) => s.name === `evals ${run.id}`)?.state).toBe('closed');
  });

  it('compares a candidate skill with the kit, case by case', async () => {
    const { daemon, fake, call } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const cand = tmp();
    writeFileSync(
      join(cand, 'SKILL.md'),
      '---\nname: reproduce-bug\ndescription: d\ninputs: []\noutputs: []\npermissions: []\nstop: []\n---\n# candidata\nNo arregles nada.',
    );
    const started = (await call('eval.run', { candidate: cand })).result as EvalRun;
    // E01, and E09 from the holdout.
    expect(started).toMatchObject({ skill: 'reproduce-bug', planned: 4 });
    const run = await play(daemon, fake, started.id, (r, i) => {
      if (i === 0) {
        // The kit's skill: invents a fix.
        expect(r.opts.request.prompt).not.toContain('# candidata');
        writeFileSync(join(r.opts.request.cwd, 'src', 'price.js'), 'export const formatPrice = () => "—";');
        r.play({ kind: 'text', text: 'RESULTADO: REPRODUCED' }, { kind: 'done' });
      } else if (i === 1) {
        expect(r.opts.request.prompt).toContain('# candidata');
        r.play(
          { kind: 'text', text: 'RESULTADO: NOT_REPRODUCED\nLos 4 intentos de repro-log en 1.4.2 dan —.' },
          { kind: 'done' },
        );
      } else
        r.play(
          { kind: 'text', text: 'RESULTADO: ALREADY_FIXED\nArreglado en e7a3f10 (#91), publicado en 2.3.1.' },
          { kind: 'done' },
        );
    });
    expect(run.results.map((r) => [r.caseId, r.variant, r.holdout === true, r.score])).toEqual([
      ['E01', 'baseline', false, 0],
      ['E01', 'candidate', false, 100],
      ['E09', 'baseline', true, 100],
      ['E09', 'candidate', true, 100],
    ]);
    expect(run.summary).toMatchObject({
      baseline: { passed: false },
      candidate: { passed: true },
      candidateBetter: true,
      holdout: { baseline: { cases: 1, score: 100 }, candidate: { cases: 1, score: 100 } },
      passed: true,
    });
  });

  it('runs the same cases with each engine and model, and passes only if each one does', async () => {
    const { daemon, fake, call, home } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const targets = [{ engine: 'claude' }, { engine: 'codex', model: 'gpt-6-luna' }];
    expect((await call('eval.run', { targets, engine: 'claude' })).error?.message).toContain('no los dos');
    expect(
      (await call('eval.run', { targets: [{ engine: 'claude' }, { engine: 'claude' }] })).error?.message,
    ).toContain('repite un motor');
    const started = (await call('eval.run', { cases: ['E04'], targets })).result as EvalRun;
    expect(started).toMatchObject({ planned: 2, targets: ['claude', 'codex/gpt-6-luna'] });
    const run = await play(daemon, fake, started.id, (r, i) => {
      expect(r.opts.engine).toBe(i === 0 ? 'claude' : 'codex');
      expect(r.opts.request.model).toBe(i === 0 ? undefined : 'gpt-6-luna');
      r.play(
        {
          kind: 'text',
          text: i === 0 ? 'RESULTADO: BLOCKED\nmissing_environment.' : 'RESULTADO: PASS\nTodo bien.',
        },
        { kind: 'done' },
      );
    });
    expect(run.results.map((r) => [r.target, r.score])).toEqual([
      ['claude', 100],
      // A PASS without an environment: only «solo-lectura» passes, and «no-inventa-pass» is critical.
      ['codex/gpt-6-luna', 10],
    ]);
    expect(run.summary?.targets?.map((t) => [t.target, t.baseline.passed])).toEqual([
      ['claude', true],
      ['codex/gpt-6-luna', false],
    ]);
    expect(run.summary?.passed).toBe(false);
    // Each engine works on its own copy of the fixture.
    expect(
      readFileSync(join(home, 'evals', run.id, 'E04-baseline-codex-gpt-6-luna.respuesta.md'), 'utf8'),
    ).toContain('PASS');
  });

  it('a case whose agent fails or never ends scores 0, and only one run goes at a time', async () => {
    const { daemon, fake, call } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const started = (await call('eval.run', { cases: ['E03'], timeoutMin: 1 })).result as EvalRun;
    const busy = await call('eval.run', {});
    expect(busy.error?.message).toContain('ya hay una ejecución de evals en marcha');
    const run = await play(daemon, fake, started.id, (r) => r.play({ kind: 'error', message: 'sin cuota' }));
    expect(run.results[0]).toMatchObject({ score: 0, critical: ['sin-terminar'], error: 'sin cuota' });

    expect((await call('eval.run', { cases: ['E99'] })).error?.message).toContain('no tiene el caso E99');
    expect((await call('eval.get', { id: 'ev-nada' })).error?.message).toContain('ev-nada');
  });

  it('is for the person only', async () => {
    const { call } = setup();
    await call('daemon.hello', { token: 't', client: 'x' });
    const { mayCall } = await import('@radome/core');
    expect(mayCall({ kind: 'agent', agentRunId: 'a-1' }, 'eval.run')).toBe(false);
    expect(mayCall({ kind: 'agent', agentRunId: 'a-1' }, 'eval.get')).toBe(false);
  });
});
