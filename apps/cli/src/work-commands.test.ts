import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Daemon, SqliteEventStore } from '@radome/daemon';
import { realExec, type Exec } from '@radome/git';
import { FakeEngine } from '@radome/providers';
import { afterEach, describe, expect, it } from 'vitest';
import { parseArgs } from './args.ts';
import { RpcCallError, type RadClient } from './client.ts';
import { run, type Env } from './commands.ts';

const testCodes: number[] = [];

const dirs: string[] = [];
const daemons: Daemon[] = [];
afterEach(() => {
  for (const d of daemons.splice(0)) d.memory.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'radome-cw-')));
  dirs.push(d);
  return d;
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** In-process daemon behind a RadClient that also delivers `rad.event`. */
function client(daemon: Daemon): RadClient {
  const handlers = new Set<(e: unknown) => void>();
  const pending = new Map<
    number,
    (m: { result?: unknown; error?: { code: number; message: string } }) => void
  >();
  const h = daemon.connect({
    send: (t) => {
      const m = JSON.parse(t);
      if (m.method === 'rad.event') for (const f of handlers) f(m.params);
      else if (m.id !== undefined) pending.get(m.id)?.(m);
    },
    close: () => {},
  });
  let id = 0;
  const raw = (method: string, params?: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      const n = ++id;
      pending.set(n, (m) => (m.error ? reject(new RpcCallError(m.error)) : resolve(m.result)));
      void h.onMessage(
        JSON.stringify({ jsonrpc: '2.0', id: n, method, ...(params === undefined ? {} : { params }) }),
      );
    });
  const hello = raw('daemon.hello', { token: 't', client: 'test' });
  return {
    call: async (m: string, p?: unknown) => (await hello, raw(m, p)),
    on: (_n: string, f: (e: unknown) => void) => (handlers.add(f), () => handlers.delete(f)),
    close: () => h.onClose(),
  } as unknown as RadClient;
}

const issue = {
  number: 12,
  title: 'Login',
  body: 'b',
  labels: [],
  assignees: [],
  state: 'OPEN',
  url: 'https://github.com/o/r/issues/12',
};

function gh() {
  const prs: Record<string, unknown>[] = [];
  const ok = (v: unknown) => ({ code: 0, stdout: JSON.stringify(v), stderr: '' });
  const exec: Exec = async (cmd, args, o) => {
    if (cmd !== 'gh') return realExec(cmd, args, o);
    const [a, b, c] = args;
    if (a === 'issue' && b === 'list') return ok([issue]);
    if (a === 'issue' && b === 'view')
      return c === '12' ? ok(issue) : { code: 1, stdout: '', stderr: 'not found' };
    if (a === 'pr' && b === 'list') return ok(prs);
    if (a === 'pr' && b === 'view') return ok(prs[0]);
    if (a === 'pr' && b === 'comment')
      return { code: 0, stdout: 'https://github.com/o/r/pull/1#c\n', stderr: '' };
    if (a === 'pr' && b === 'create') {
      const head = args[args.indexOf('--head') + 1];
      prs.push({
        number: 1,
        title: args[args.indexOf('--title') + 1],
        url: 'https://github.com/o/r/pull/1',
        state: 'OPEN',
        isDraft: args.includes('--draft'),
        headRefName: head,
        baseRefName: 'main',
        headRefOid: git(o.cwd, 'rev-parse', `refs/remotes/origin/${head}`),
        reviewDecision: '',
        mergeable: 'MERGEABLE',
        statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }],
      });
      return { code: 0, stdout: 'https://github.com/o/r/pull/1\n', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: 'unexpected' };
  };
  return { exec, prs };
}

async function setup() {
  const home = tmp();
  const fake = new FakeEngine();
  const forge = gh();
  const daemon = new Daemon({
    token: 't',
    version: '1',
    home,
    store: new SqliteEventStore(':memory:'),
    ptyFactory: () => undefined as never,
    shell: () => ({ shell: 'x', args: [] }),
    cwd: () => home,
    launcher: fake.launcher,
    engines: async () => [
      {
        id: 'claude',
        label: 'Claude Code',
        installed: true,
        path: 'C:/bin/claude.exe',
        auth: 'ok',
        login: [],
        install: '',
      },
    ],
    memory: { embedder: null, watch: false, git: () => undefined },
    work: {
      exec: forge.exec,
      // Exit codes queued for the stack's test command; everything else passes.
      shell: async ({ command }) => ({
        code: /\btest\b/.test(command) ? (testCodes.shift() ?? 0) : 0,
        ms: 1,
      }),
    },
  });
  daemons.push(daemon);
  const dir = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'r@x');
  git(dir, 'config', 'user.name', 'R');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'a.ts'), 'a\n');
  writeFileSync(join(dir, 'package.json'), '{}');
  const c = client(daemon);
  await c.call('project.init', { dir, stack: ['node-ts'] });
  await c.call('project.configSet', { dir, key: 'git', value: '{provider: github}' });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'inicio');
  const origin = tmp();
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', '-u', 'origin', 'main');
  const written: string[] = [];
  const answers: string[] = [];
  const asked: string[] = [];
  const base: Env = {
    cwd: dir,
    env: {},
    style: { color: false },
    connect: async () => client(daemon),
    write: (l) => written.push(l),
    onInterrupt: () => () => {},
    ask: async (q) => (asked.push(q), answers.shift()),
  };
  const rad = (over: Partial<Env>, ...argv: string[]) => run(parseArgs(argv), { ...base, ...over });
  return { dir, daemon, fake, forge, rad, written, answers, asked };
}

describe('rad task, branch, analyze and mr', () => {
  it(
    'AC3 · muestra el aviso antes de confirmar y lo devuelve en data para JSON',
    { timeout: 60_000 },
    async () => {
      const { rad, forge } = await setup();
      await rad({}, 'task', 'new', 'Skip CI', '--type', 'feat');
      const branch = await rad({}, 'branch', 'new', 'L1');
      const wt = (branch.data as { worktree: string }).worktree;
      writeFileSync(join(wt, 'src', 'a.ts'), 'b\n');
      git(wt, 'commit', '-q', '-am', 'feat: skip pipeline\n\n[skip ci]');

      const timeline: string[] = [];
      const preview = await rad(
        {
          cwd: wt,
          write: (line) => timeline.push(`write:${line}`),
          ask: async (question) => (timeline.push(`ask:${question}`), 'n'),
        },
        'mr',
        'create',
      );
      const warning = timeline.findIndex((line) => line.includes('feat: skip pipeline'));
      const question = timeline.findIndex((line) => line.startsWith('ask:'));
      expect(warning).toBeGreaterThanOrEqual(0);
      expect(warning).toBeLessThan(question);
      expect(forge.prs).toHaveLength(0);
      expect(preview.lines).toEqual(['No se ha publicado nada.']);

      const json = await rad({ cwd: wt, json: true }, 'mr', 'create');
      expect(json.code).toBe(7);
      expect((json.data as { warnings?: string[] }).warnings).toEqual([
        'el commit «feat: skip pipeline» pide saltarse CI',
      ]);
    },
  );

  it('walks a task to a validated MR from the terminal', { timeout: 60_000 }, async () => {
    const { dir, rad, fake, forge, written, answers, asked } = await setup();

    expect(
      (await rad({}, 'task', 'new', 'Ordenar', '--type', 'refactor', '--label', 'ui')).lines[0],
    ).toContain('tarea L1 · Ordenar');
    const list = await rad({}, 'task');
    expect(list.lines[0]).toMatch(/^ID\s+TIPO\s+TÍTULO/);
    expect(list.lines.join('\n')).toMatch(/L1\s+refactor\s+Ordenar\s+ui/);
    expect(list.lines.join('\n')).toMatch(/#12\s+feat\s+Login/);
    await expect(rad({}, 'task', '--state', 'nope')).rejects.toThrow('--state');
    await expect(rad({}, 'task', 'new', 'x', '--type', 'magia')).rejects.toThrow('--type');

    // Pick by number from the list, in a RADOME session.
    const s = await rad({}, 'session', 'new', 'trabajo');
    const sid = (s.data as { id: string }).id;
    answers.push('2');
    const pick = await rad({ env: { RADOME_SESSION: sid } }, 'task', 'pick');
    expect(asked[0]).toContain('Número');
    expect(pick.lines[0]).toContain('#12 · Login');
    expect((await rad({ env: { RADOME_SESSION: sid } }, 'status')).lines.join('\n')).toMatch(
      /TAREA\s+#12 · Login/,
    );

    const br = await rad({}, 'branch', 'new', '12');
    expect(br.lines[0]).toContain('rama feat/12-login desde main');
    const wt = (br.data as { worktree: string }).worktree;
    expect((await rad({ cwd: wt }, 'task', 'show', '12')).lines.join('\n')).toContain(
      'rama     feat/12-login',
    );
    expect((await rad({}, 'branch')).lines.join('\n')).toMatch(/feat\/12-login\s+sin subir/);

    // Analysis in the background.
    const an = await rad({ cwd: wt }, 'analyze', '12', '--detach');
    expect(an.lines[0]).toContain('analyst-1 trabajando');
    fake.last.play({ kind: 'done' });

    writeFileSync(join(wt, 'src', 'a.ts'), 'b\n');
    git(wt, 'commit', '-q', '-am', 'feat: login');
    expect((await rad({}, 'branch', 'graph')).lines.join('\n')).toContain('feat: login');

    // MR: answering no publishes nothing; JSON without --yes asks for approval; --yes opens it.
    answers.push('n');
    expect((await rad({ cwd: wt }, 'mr', 'create')).lines).toEqual(['No se ha publicado nada.']);
    expect(written.join('\n')).toContain('Se abrirá la MR en borrador «feat: Login (#12)»');
    expect(forge.prs).toHaveLength(0);
    expect((await rad({ cwd: wt, json: true }, 'mr', 'create')).code).toBe(7);
    const mr = await rad({ cwd: wt }, 'mr', 'create', '--yes');
    expect(mr.lines[0]).toContain('MR 1 · feat: Login (#12)');
    expect((await rad({ cwd: wt }, 'mr', 'create')).lines[0]).toContain('ya hay una MR abierta');
    expect((await rad({ cwd: wt }, 'mr')).lines.join('\n')).toContain('CI ci ■');

    const v = await rad({ cwd: wt }, 'mr', 'validate');
    expect(v.code).toBe(3);
    expect(v.lines.join('\n')).toMatch(/evidence\s+BLOCKED/);
    expect(v.lines.at(-1)).toContain('siguiente: evidence');

    // The runner, its checks followed live.
    const ver = await rad({ cwd: wt }, 'run', 'verify');
    expect(written.join('\n')).toMatch(/gate:tests\s+PASS/);
    expect(ver.lines.join('\n')).toContain('EVIDENCIA · tarea 12');
    expect(ver.lines.at(-1)).toContain('.radome/tasks/12/evidence.json');
    // Tests that only pass when repeated: green, with a warning that they are intermittent.
    testCodes.push(1, 0);
    const flaky = await rad({ cwd: wt }, 'run', 'verify');
    expect(flaky.code).toBe(0);
    expect(flaky.lines.join('\n')).toMatch(
      /gate:tests\s+PASS\s+intermitente: falló con código 1 y pasó al repetirlo/,
    );
    await expect(rad({ cwd: wt }, 'run', 'nada')).rejects.toThrow('acción desconocida');

    // The workflow of the task, as text.
    const fs = await rad({ cwd: wt }, 'flow', 'start');
    expect(fs.lines[0]).toBe('FLUJO · tarea 12 · feature · NEW');
    expect(fs.lines.at(-1)).toBe('siguiente: rad flow advance 12');
    const fa = await rad({ cwd: wt }, 'flow', 'advance');
    expect(fa.lines[0]).toContain('pasa a PLANNED');
    const fw = await rad({ cwd: wt }, 'flow', 'advance');
    expect(fw.code).toBe(3);
    expect(fw.lines[0]).toContain('sigue en PLANNED: falta scope_approved');
    expect((await rad({}, 'flow', 'list')).lines.join('\n')).toMatch(/12\s+feature\s+PLANNED/);
    expect((await rad({ cwd: wt }, 'flow', 'reject', '--gate', 'scope_approved')).lines.join('\n')).toContain(
      'rechazado por una persona',
    );
    const rej = await rad({ cwd: wt }, 'flow', 'advance');
    expect(rej.code).toBe(7);
    expect(rej.lines[0]).toContain('BLOCKED: failed: scope_approved');
    // The scheduler takes it (nothing to do while BLOCKED), then lets go.
    const auto = await rad({ cwd: wt }, 'flow', 'run');
    expect(auto.code).toBe(0);
    expect(auto.lines.join('\n')).toContain('auto     el scheduler la mueve');
    expect(auto.lines.at(-1)).toBe('rad flow stop 12 la detiene · rad flow list para seguirla');
    expect((await rad({}, 'flow', 'list')).lines.join('\n')).toMatch(/12\s+feature\s+BLOCKED\s+sí/);
    expect((await rad({ cwd: wt }, 'flow', 'stop')).lines.join('\n')).not.toContain('auto ');

    // Review, followed live, then published with --yes.
    const runs = fake.runs.length;
    const p = rad({ cwd: wt }, 'mr', 'review', '--publish', '--yes');
    while (fake.runs.length === runs) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 50));
    fake.last.play({ kind: 'text', text: '- [MENOR] x\nVEREDICTO: APTO' }, { kind: 'done' });
    const rv = await p;
    expect(rv.code).toBe(0);
    expect(rv.lines.at(-1)).toContain('publicada · https://github.com/o/r/pull/1#c');
    expect(written.join('\n')).toContain('VEREDICTO: APTO');
    void dir;
  });

  it('explains usage mistakes', async () => {
    const { rad } = await setup();
    for (const argv of [
      ['task', 'show'],
      ['task', 'new'],
      ['branch', 'new'],
      ['analyze'],
      ['mr', 'status', 'abc'],
      ['task', '--source', 'x'],
      ['analyze', '1', '--engine', 'x'],
    ])
      await expect(rad({}, ...argv)).rejects.toThrow();
    await expect(rad({ ask: async () => undefined }, 'task', 'pick')).rejects.toThrow(
      'sin terminal interactiva',
    );
    expect((await rad({}, 'mr', 'status')).lines[0]).toContain('No hay MR para main');
  });
});

describe('rad skills', () => {
  it('lists, adds, pins, syncs and removes packs', { timeout: 60_000 }, async () => {
    const { dir, rad } = await setup();
    const repo = tmp();
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.email', 'p@x');
    git(repo, 'config', 'user.name', 'P');
    mkdirSync(join(repo, 'skills', 'test-driven-development'), { recursive: true });
    writeFileSync(
      join(repo, 'skills', 'test-driven-development', 'SKILL.md'),
      '---\nname: test-driven-development\ndescription: Test primero.\n---\n',
    );
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'v1');
    const c1 = git(repo, 'rev-parse', 'HEAD');

    let r = await rad({}, 'skills');
    expect(r.code).toBe(0);
    expect(r.lines[0]).toMatch(/^PACK\s+FUENTE\s+COMMIT\s+LICENCIA/);
    expect(r.lines.join('\n')).toMatch(/▲\s+intake\s+sin instalar\s+.*analyst/);

    r = await rad({}, 'skills', 'sync');
    expect(r.lines.join('\n')).toContain(
      'Generados: CLAUDE.md, AGENTS.md, .github/copilot-instructions.md y',
    );
    r = await rad(
      {},
      'skills',
      'add',
      `git:${repo}`,
      '--name',
      'addy',
      '--include',
      'test-driven-development',
    );
    expect(r.code).toBe(0);
    expect(r.lines.join('\n')).toMatch(new RegExp(`addy\\s+${c1.slice(0, 12)}\\s+1\\s+—`));
    expect(r.lines).toContain('  + addy:test-driven-development');
    expect(r.lines.join('\n')).toContain('▲ addy: el repositorio no tiene LICENSE');
    expect((await rad({}, 'skills')).lines.join('\n')).toMatch(
      /■\s+addy:test-driven-development\s+ok\s+frontend, backend, stack:node-ts/,
    );

    writeFileSync(join(dir, '.radome', 'skills', 'addy', 'test-driven-development', 'SKILL.md'), 'otro\n');
    r = await rad({}, 'skills');
    expect(r.code).toBe(3);
    expect(r.lines.join('\n')).toMatch(/✕\s+addy:test-driven-development\s+modificada/);
    await expect(rad({}, 'skills', 'sync')).rejects.toThrow('modificadas a mano');
    expect((await rad({}, 'skills', 'sync', '--force')).code).toBe(0);
    expect((await rad({}, 'skills', 'pin', 'addy', '--ref', 'main')).lines.join('\n')).not.toContain(
      'Cambios:',
    );
    expect((await rad({}, 'skills', 'remove', 'addy')).lines).toContain('  - addy:test-driven-development');
    await expect(rad({}, 'skills', 'add')).rejects.toThrow('uso: rad skills add');
    await expect(rad({}, 'skills', 'pin')).rejects.toThrow('uso: rad skills pin');
    await expect(rad({}, 'skills', 'remove')).rejects.toThrow('uso: rad skills remove');
  });
});

describe('rad compact and rad reflect', () => {
  it('compacts an agent and turns recurring failures into proposals', { timeout: 60_000 }, async () => {
    const { dir, rad, daemon, fake } = await setup();
    await expect(rad({}, 'compact')).rejects.toThrow('no hay agentes con contexto');
    await rad({}, 'ask', '--role', 'analyst', 'revisa', '--detach');
    fake.last.play(
      { kind: 'session', id: 's-1' },
      { kind: 'context', used: 100_000, window: 200_000, estimated: false },
    );
    const c = await rad({}, 'compact', 'analyst-1');
    expect(c.lines[0]).toBe('■ analyst-1 · claude · COMPACTANDO · contexto 50 %');
    expect(fake.last.opts.request.resume).toBe('s-1');

    expect((await rad({}, 'reflect')).lines.at(-1)).toBe('Nada se repite lo bastante: no hay propuestas.');
    for (const t of ['L1', 'L2', 'L3'])
      daemon.emit({ type: 'gate.result', taskId: t, repo: dir, gate: 'verify.gate:lint', status: 'FAIL' });
    let r = await rad({}, 'reflect', '--days', '7');
    expect(r.lines[0]).toMatch(
      /^REFLEXIÓN · 3 fallos desde \d{4}-\d{2}-\d{2} · patrones con 3\+ repeticiones/,
    );
    expect(r.lines[2]).toMatch(
      /^▲ r-[0-9a-f]{8} {2}regla {2}El gate lint falla a menudo \(3 veces en 3 tareas\)$/,
    );
    expect(r.lines).toContain('      → se añade a las reglas');
    expect(r.lines.at(-1)).toBe('rad reflect --apply aplica las 1 nuevas (o rad reflect --apply <id>…)');
    r = await rad({}, 'reflect', '--apply');
    expect(r.lines.join('\n')).toMatch(/■ aplicada r-[0-9a-f]{8} → \.radome\/rules\.md/);
    expect((await rad({}, 'reflect')).lines.join('\n')).toContain('→ aplicada');
    await expect(rad({}, 'reflect', 'r-1')).rejects.toThrow('uso: rad reflect');
    await expect(rad({}, 'reflect', '--min', '1')).rejects.toThrow('--min es 2 o más');
    await expect(rad({}, 'reflect', '--days', 'x')).rejects.toThrow('--days espera un entero positivo');
  });
});
