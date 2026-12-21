import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Daemon, SqliteEventStore } from '@radome/daemon';
import { afterEach, describe, expect, it } from 'vitest';
import { RAD_COMMANDS } from '@radome/protocol';
import { ACTIONS, UsageError, parseArgs } from './args.ts';
import type { RadClient } from './client.ts';
import { DaemonUnavailable, RpcCallError, readInfo } from './client.ts';
import { Exit, exitFor, getPath, run, viewKind, type Env } from './commands.ts';
import { completionScript } from './completion.ts';
import { HELP, VERSION, mark, table } from './output.ts';

describe('parseArgs (ADR-0006)', () => {
  it('reads resource, action, args and flags', () => {
    expect(parseArgs(['session', 'new', 'mi', 'sesión', '--cwd', 'x', '--json'])).toEqual({
      resource: 'session',
      action: 'new',
      args: ['mi', 'sesión'],
      flags: { cwd: 'x', json: true },
    });
    expect(parseArgs(['init', '--stack=node-ts,python', '-f'])).toMatchObject({
      resource: 'init',
      action: undefined,
      flags: { stack: 'node-ts,python', force: true },
    });
  });

  it('normalises single-dash words', () => {
    expect(parseArgs(['-session', '-list', '-all'])).toMatchObject({
      resource: 'session',
      action: 'list',
      flags: { all: true },
    });
    expect(parseArgs(['-agents', '-graphic'])).toMatchObject({
      resource: 'agents',
      flags: { graphic: true },
    });
    expect(parseArgs(['config', 'set', '--', '--odd', 'v'])).toMatchObject({ args: ['--odd', 'v'] });
  });

  it('rejects unknown short flags and missing values', () => {
    expect(() => parseArgs(['-z'])).toThrow(UsageError);
    expect(() => parseArgs(['init', '--stack'])).toThrow('--stack necesita un valor');
  });
});

describe('output', () => {
  it('aligns tables and marks status with or without colour', () => {
    expect(table(['A', 'BB'], [['xxx', 'y']])).toEqual(['A    BB', 'xxx  y']);
    expect(mark('ok', { color: false })).toBe('■');
    expect(mark('fail', { color: true })).toContain('\x1b[38;2;163;39;28m');
    expect(completionScript()).toContain("'session' = @('new', 'list', 'switch', 'close', 'rename')");
    expect(getPath({ a: { b: 1 } }, 'a.b')).toBe(1);
  });

  it('maps errors to exit codes', () => {
    expect(exitFor(new UsageError('x'))).toBe(Exit.Usage);
    expect(exitFor(new DaemonUnavailable('x'))).toBe(Exit.Daemon);
    const rpc = (code: number) => new RpcCallError({ code, message: 'm' });
    expect([-32602, -32004, -32009, -32012, -32013, -32603].map((c) => exitFor(rpc(c)))).toEqual([
      1, 4, 5, 3, 8, 10,
    ]);
    expect(exitFor(new Error('x'))).toBe(Exit.Internal);
  });
});

/** In-process daemon behind a RadClient-shaped adapter: the CLI's real code paths, no sockets. */
function fakeClient(daemon: Daemon): RadClient {
  const sent: string[] = [];
  const h = daemon.connect({ send: (t) => sent.push(t), close: () => {} });
  let id = 0;
  const raw = async (method: string, params?: unknown) => {
    const n = (id += 1);
    await h.onMessage(
      JSON.stringify({ jsonrpc: '2.0', id: n, method, ...(params === undefined ? {} : { params }) }),
    );
    const m = sent.map((s) => JSON.parse(s)).find((x) => x.id === n);
    if (m.error) throw new RpcCallError(m.error);
    return m.result;
  };
  const hello = raw('daemon.hello', { token: 't', client: 'test' });
  hello.catch(() => {}); // a command that fails before calling closes the client first
  const call = async (method: string, params?: unknown) => {
    await hello;
    return raw(method, params);
  };
  return { call, close: () => h.onClose() } as unknown as RadClient;
}

const dirs: string[] = [];
const daemons: Daemon[] = [];
afterEach(() => {
  for (const d of daemons.splice(0)) d.memory.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(version = VERSION) {
  const cwd = mkdtempSync(join(tmpdir(), 'radome-cli-'));
  dirs.push(cwd);
  const daemon = new Daemon({
    token: 't',
    version,
    home: cwd,
    store: new SqliteEventStore(':memory:'),
    ptyFactory: () => {
      throw new Error('no pty');
    },
    shell: () => ({ shell: 'x', args: [] }),
    cwd: () => cwd,
    doctor: async () => [
      { id: 'node', label: 'Node.js', status: 'ok', detail: 'v26', required: true },
      { id: 'codex', label: 'Codex', status: 'warn', detail: 'no', required: false },
    ],
    memory: { embedder: null, watch: false, git: () => undefined },
  });
  daemons.push(daemon);
  const env: Env = { cwd, env: {}, style: { color: false }, connect: async () => fakeClient(daemon) };
  const rad = (...argv: string[]) => run(parseArgs(argv), env);
  return { cwd, daemon, env, rad };
}

describe('rad commands', () => {
  it('help and version need no daemon', async () => {
    const { rad } = setup();
    expect((await rad()).lines.join('\n')).toContain('CÓDIGOS DE SALIDA');
    expect((await rad('--version')).data).toEqual({ version: VERSION });
    await expect(rad('session', 'bogus')).rejects.toThrow('acción desconocida');
    await expect(rad('nope')).rejects.toThrow('comando desconocido');
    await expect(rad('completion', 'bash')).rejects.toThrow(UsageError);
    expect((await rad('completion', 'powershell')).lines[0]).toContain('autocompletado');
  });

  it('init, config and status', async () => {
    const { rad } = setup();
    await expect(rad('init', '--engine', 'gpt')).rejects.toThrow('motor desconocido');
    expect(
      (await rad('init', '--stack', 'node-ts', '--engine', 'codex', '--project', 'demo')).data,
    ).toMatchObject({
      stack: ['node-ts'],
    });
    await expect(rad('init')).rejects.toMatchObject({ code: -32009 });
    expect((await rad('config', 'get', 'engines.default')).lines).toEqual(['codex']);
    expect((await rad('config', 'get', 'nada')).code).toBe(Exit.NotFound);
    expect((await rad('config', 'set', 'autonomy', 'L3')).lines[0]).toContain('autonomy = "L3"');
    expect((await rad('config', 'validate')).data).toMatchObject({ valid: true });
    expect((await rad('config', 'path')).lines[0]).toMatch(/radome\.yaml$/);
    expect((await rad('config')).lines.join('\n')).toContain('AUTONOMÍA L3');
    await expect(rad('config', 'set', 'autonomy')).rejects.toThrow(UsageError);
    await expect(rad('config', 'get')).rejects.toThrow(UsageError);
    expect((await rad('status')).lines.join('\n')).toContain(
      'PROYECTO demo · node-ts · autonomía L3 · motor codex',
    );
  });

  it('warns when radomed version differs', async () => {
    const { rad } = setup('0.0.9');
    const out = await rad('status');
    expect(out.lines.at(-1)).toContain(`rad ${VERSION}`);
    expect(out.lines.at(-1)).toContain('radomed 0.0.9');
    expect(out.lines.at(-1)).toContain('rad daemon restart');
    expect(out.lines.at(-1)).toMatch(/cierra las terminales|cierra.*terminales/i);
  });

  it('keeps status output unchanged when versions match', async () => {
    const { rad } = setup();
    const out = await rad('status');
    const normalized = [...out.lines];
    normalized[0] = normalized[0]!.replace(/pid \d+ · \d+ s/, 'pid <pid> · <uptime> s');
    expect(normalized).toEqual([
      `RADOMED  ${VERSION} · pid <pid> · <uptime> s · 0 sesiones · 0 terminales · 1 clientes`,
      'SESIÓN   ninguna (fuera de una terminal de RADOME)',
      'PROYECTO sin .radome/ (rad init)',
      'GIT      no es un repositorio git',
      'TAREA    — (rad task pick)',
    ]);
    expect(out.lines.join('\n')).not.toContain('AVISO');
  });

  it('includes CLI and daemon versions in status JSON', async () => {
    const matching = await setup().rad('status', '--json');
    expect(matching.data).toMatchObject({
      versions: { rad: VERSION, radomed: VERSION, match: true },
    });

    const differing = await setup('0.0.9').rad('status', '--json');
    expect(differing.data).toMatchObject({
      versions: { rad: VERSION, radomed: '0.0.9', match: false },
    });
    expect(differing.data).toHaveProperty('daemon');
    expect(differing.data).toHaveProperty('session');
    expect(differing.data).toHaveProperty('project');
    expect(differing.data).toHaveProperty('git');
  });

  it('session lifecycle and doctor', async () => {
    const { rad, env } = setup();
    expect((await rad('session', 'list')).lines[0]).toContain('No hay sesiones');
    expect((await rad('session', 'new', 'Mi', 'API')).data).toMatchObject({ id: 'mi-api' });
    await rad('session', 'new', '--name', 'otra');
    env.env['RADOME_SESSION'] = 'mi-api';
    expect((await rad('session')).lines.join('\n')).toMatch(/▶ +mi-api/);
    expect((await rad('session', 'rename', 'Nueva')).data).toMatchObject({ name: 'Nueva' });
    expect((await rad('session', 'rename', 'otra', 'Otra', 'más')).data).toMatchObject({ name: 'Otra más' });
    expect((await rad('session', 'switch', 'otra')).lines[0]).toContain('sesión activa');
    expect((await rad('status')).lines[1]).toContain('Nueva (mi-api)');
    expect((await rad('session', 'close')).data).toMatchObject({ id: 'mi-api', state: 'closed' });
    expect((await rad('session', 'list', '--all')).lines.join('\n')).toContain('CERRADA');
    delete env.env['RADOME_SESSION'];
    await expect(rad('session', 'close')).rejects.toThrow(UsageError);
    await expect(rad('session', 'rename')).rejects.toThrow(UsageError);
    const doc = await rad('doctor');
    expect(doc.code).toBe(Exit.OK);
    expect(doc.lines.join('\n')).toContain('Codex (opcional)');
  });

  it('doctor fails when something required is missing', async () => {
    const { env } = setup();
    const daemon = new Daemon({
      token: 't',
      version: 'x',
      home: env.cwd,
      store: new SqliteEventStore(':memory:'),
      ptyFactory: () => undefined as never,
      shell: () => ({ shell: 'x', args: [] }),
      cwd: () => env.cwd,
      doctor: async () => [{ id: 'git', label: 'Git', status: 'fail', detail: 'no', required: true }],
    });
    const out = await run(parseArgs(['doctor']), { ...env, connect: async () => fakeClient(daemon) });
    expect(out.code).toBe(Exit.Invalid);
    expect(out.data).toMatchObject({ ok: false });
  });
});

describe('rad open (RF-M1-03)', () => {
  it('keeps the app and its arguments together and knows views by id or tab title', () => {
    expect(parseArgs(['open', '--session', 's', 'lazygit', '--debug', '-v'])).toMatchObject({
      resource: 'open',
      args: ['lazygit', '--debug', '-v'],
      flags: { session: 's' },
    });
    expect(parseArgs(['open', 'x', '--', 'y'])).toMatchObject({ args: ['x', '--', 'y'] });
    // Options of `rad open` itself may also follow the view or the app.
    expect(parseArgs(['open', 'git', '--session', 's', '--title=Git', '-j'])).toMatchObject({
      args: ['git'],
      flags: { session: 's', title: 'Git', json: true },
    });
    expect(parseArgs(['open', 'lazygit', '--session', 's'])).toMatchObject({
      args: ['lazygit'],
      flags: { session: 's' },
    });
    // Anything else after the app keeps it all for the app.
    expect(parseArgs(['open', 'git', 'log', '--session', 's'])).toMatchObject({
      args: ['git', 'log', '--session', 's'],
      flags: {},
    });
    expect(['agents', 'AGENTES', 'memoria', 'lazygit'].map(viewKind)).toEqual([
      'agents',
      'agents',
      'memory',
      undefined,
    ]);
  });

  it('opens tabs in the session of the terminal when a RADOME window is connected', async () => {
    const { rad, env, daemon } = setup();
    await rad('session', 'new', 'web');
    env.env['RADOME_SESSION'] = 'web';
    const gui = daemon.connect({ send: () => {}, close: () => {} });
    await gui.onMessage(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'daemon.hello',
        params: { token: 't', client: 'desktop' },
      }),
    );
    expect((await rad('open', 'lazygit', '--debug')).data).toMatchObject({
      view: { id: 'lazygit', command: ['lazygit', '--debug'] },
    });
    expect((await rad('open', '--title', 'Agentes', 'AGENTES')).lines[0]).toContain(
      'Agentes · pestaña de la sesión web',
    );
    expect((await rad('open')).data).toMatchObject({ view: { id: 'terminal-2', kind: 'terminal' } });
    expect((await rad('open', 'config')).lines[0]).toBe('la vista CONFIG llega en una fase posterior');
  });

  it('runs the app right here without a RADOME window', async () => {
    const { rad, env } = setup();
    const runs: string[][] = [];
    env.interactive = (cmd, args) => (runs.push([cmd, ...args]), 7);
    expect((await rad('open', 'git', 'log', "it's")).code).toBe(7);
    expect(runs[0]).toEqual(['powershell.exe', '-NoLogo', '-NoProfile', '-Command', "& 'git' 'log' 'it''s'"]);
    expect((await rad('open')).code).toBe(Exit.Invalid);
    expect((await rad('open', 'agents')).lines[0]).toContain('No hay agentes');
  });

  it('every palette command parses as a rad command', () => {
    for (const c of RAD_COMMANDS) {
      const p = parseArgs(c.insert.trim().split(/\s+/).slice(1));
      expect(completionScript()).toContain(`'${p.resource}'`);
      if (p.action) expect(ACTIONS[p.resource!]).toContain(p.action);
      expect(HELP).toContain(`rad ${p.resource}`);
    }
  });
});

describe('rad docs (M7)', () => {
  it('lists or prints documents here, and opens them in the DOCS tab with a window', async () => {
    const { rad, cwd, env, daemon } = setup();
    expect((await rad('docs')).lines).toEqual(['Este proyecto no tiene documentos Markdown.']);
    mkdirSync(join(cwd, 'docs'));
    writeFileSync(join(cwd, 'docs', 'guia.md'), '# Guía\n\nhola');
    expect((await rad('docs')).lines.slice(0, 2)).toEqual([
      expect.stringMatching(/^DOCUMENTO\s+TÍTULO$/),
      expect.stringMatching(/^docs\/guia\.md\s+Guía$/),
    ]);
    // Relative to where you are.
    await expect(rad('docs', 'guia.md')).rejects.toMatchObject({ message: 'no existe: guia.md' });
    env.cwd = join(cwd, 'docs');
    expect((await rad('docs', 'guia.md')).lines).toEqual(['# Guía', '', 'hola']);
    await rad('session', 'new', 'web', '--cwd', cwd);
    env.env['RADOME_SESSION'] = 'web';
    const gui = daemon.connect({ send: () => {}, close: () => {} });
    await gui.onMessage(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'daemon.hello',
        params: { token: 't', client: 'desktop' },
      }),
    );
    expect((await rad('docs', './guia.md')).lines).toEqual([
      '■ DOCS · docs/guia.md · pestaña de la sesión web',
    ]);
  });
});

describe('rad memory (M6)', () => {
  it('searches, shows, maps and reports on the project of the current folder', async () => {
    const { rad, cwd } = setup();
    await expect(rad('memory', 'search', 'x')).rejects.toMatchObject({
      message: expect.stringContaining('rad init'),
    });
    await rad('init', '--stack', 'node-ts');
    mkdirSync(join(cwd, 'docs'));
    writeFileSync(
      join(cwd, 'docs', 'auth.md'),
      '# Autenticación\n\nEl cliente envía el token en daemon.hello.\n',
    );
    const r = await rad('memory', 'reindex');
    expect(r.lines[0]).toMatch(/^■ \d+ ficheros reindexados en/);
    const s = await rad('memory', 'search', 'token', 'daemon', '--kind', 'doc');
    expect(s.lines[0]).toMatch(/^■ 1 secciones · ~\d+ t · búsqueda léxica/);
    expect(s.lines[1]).toContain('docs/auth.md#autenticación');
    expect((await rad('memory', 'search', 'kubernetes')).lines[0]).toContain('hueco de documentación');
    await expect(rad('memory', 'search', 'x', '--kind', 'otro')).rejects.toThrow('--kind');
    await expect(rad('memory', 'search')).rejects.toThrow(UsageError);
    expect((await rad('memory', 'show', 'docs/auth.md#autenticación')).lines.join('\n')).toContain(
      'daemon.hello',
    );
    expect((await rad('memory', 'map')).lines.join('\n')).toContain('auth.md — Autenticación');
    const st = (await rad('memory', 'stats')).lines.join('\n');
    expect(st).toContain('huecos      «kubernetes»');
    expect(st).toContain('desactivados (memory.embeddings: off)');
  });

  it('remembers into the project by default, recalls, promotes and forgets', async () => {
    const { rad } = setup();
    await rad('init', '--stack', 'node-ts');
    expect((await rad('memory', 'remember', 'Usamos', 'pnpm', '--evidence', 'package.json')).lines[0]).toBe(
      '■ recordado f-1 en la memoria del proyecto',
    );
    expect((await rad('memory', 'remember', 'Algo temporal', '--scope', 'session')).lines[0]).toMatch(
      /de la sesión hasta el \d{4}-/,
    );
    await expect(rad('memory', 'remember', 'x', '--scope', 'todo')).rejects.toThrow('--scope');
    expect((await rad('memory', 'recall', 'pnpm')).lines[0]).toMatch(
      /^ {2}f-1 {3}Usamos pnpm {2}\(evidencia: package\.json\) {2}— PROYECTO · \d{4}/,
    );
    expect((await rad('memory', 'promote', 'f-2')).lines[0]).toBe(
      '■ aprobado para el proyecto: f-2 Algo temporal',
    );
    expect((await rad('memory', 'forget', 'f-1')).lines[0]).toBe('■ olvidado: f-1 Usamos pnpm');
    await expect(rad('memory', 'forget')).rejects.toThrow(UsageError);
    expect((await rad('memory', 'recall', '--limit', '5')).lines).toHaveLength(1);
    await expect(rad('memory', 'recall', '--limit', '0')).rejects.toThrow('--limit');
  });
});

describe('the token rad shows (RNF-06)', () => {
  it("uses the person's token, and inside an agent only that agent's credential", () => {
    const home = mkdtempSync(join(tmpdir(), 'radome-info-'));
    try {
      writeFileSync(
        join(home, 'daemon.json'),
        JSON.stringify({ port: 1, token: 'person', pid: 2, version: '1' }),
      );
      expect(readInfo(home, {})?.token).toBe('person');
      expect(readInfo(home, { RADOME_AGENT: 'backend-1', RADOME_AGENT_CREDENTIAL: 'c' })?.token).toBe('c');
      // An agent whose engine dropped the credential gets nothing it can use.
      expect(readInfo(home, { RADOME_AGENT: 'backend-1' })?.token).toBe('');
      expect(readInfo(join(home, 'nope'), {})).toBeUndefined();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
