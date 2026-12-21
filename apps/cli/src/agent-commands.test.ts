import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Daemon, SqliteEventStore } from '@radome/daemon';
import type { EngineInfo } from '@radome/protocol';
import { FakeEngine } from '@radome/providers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UsageError, parseArgs } from './args.ts';
import { RpcCallError, type RadClient } from './client.ts';
import { Exit, run, type Env } from './commands.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ENGINES: EngineInfo[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    installed: true,
    version: '2.1.330',
    path: 'C:/bin/claude.exe',
    auth: 'ok',
    authDetail: 'claude.ai',
    login: ['claude', 'auth', 'login'],
    install: 'x',
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    installed: false,
    auth: 'unknown',
    login: ['codex', 'login'],
    install: 'npm install -g @openai/codex',
  },
  {
    id: 'copilot',
    label: 'Copilot CLI',
    installed: true,
    path: 'C:/bin/copilot.cmd',
    auth: 'none',
    login: ['copilot', 'login'],
    install: 'y',
  },
];

/** RadClient over an in-process daemon, notifications included. */
function client(daemon: Daemon): RadClient {
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const waiting = new Map<number, (m: { result?: unknown; error?: never }) => void>();
  const h = daemon.connect({
    send: (t) => {
      const m = JSON.parse(t);
      if (m.method) for (const cb of listeners.get(m.method) ?? []) cb(m.params);
      else waiting.get(m.id)?.(m);
    },
    close: () => {},
  });
  let n = 0;
  const raw = (method: string, params?: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++n;
      waiting.set(id, (m) => (m.error ? reject(new RpcCallError(m.error)) : resolve(m.result)));
      void h.onMessage(
        JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }),
      );
    });
  const hello = raw('daemon.hello', { token: 't', client: 'test' });
  hello.catch(() => {});
  return {
    call: async (m: string, p?: unknown) => (await hello, raw(m, p)),
    on: (m: string, cb: (p: unknown) => void) => {
      if (!listeners.has(m)) listeners.set(m, new Set());
      listeners.get(m)!.add(cb);
      return () => listeners.get(m)!.delete(cb);
    },
    close: () => h.onClose(),
  } as unknown as RadClient;
}

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), 'radome-ac-'));
  dirs.push(cwd);
  const fake = new FakeEngine();
  const daemon = new Daemon({
    token: 't',
    version: '1',
    home: cwd,
    store: new SqliteEventStore(':memory:'),
    ptyFactory: () => undefined as never,
    shell: () => ({ shell: 'x', args: [] }),
    cwd: () => cwd,
    launcher: fake.launcher,
    engines: async () => ENGINES,
  });
  const out: string[] = [];
  let interrupt: (() => void) | undefined;
  const interactive = vi.fn(() => 0);
  const env: Env = {
    cwd,
    env: {},
    style: { color: false },
    connect: async () => client(daemon),
    write: (l) => out.push(l),
    onInterrupt: (cb) => {
      interrupt = cb;
      return () => (interrupt = undefined);
    },
    interactive,
  };
  const rad = (...argv: string[]) => run(parseArgs(argv), env);
  return { cwd, fake, env, rad, out, interactive, ctrlC: () => interrupt?.() };
}

const until = async (f: () => boolean) => {
  for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
};

describe('rad engine', () => {
  it('lists, shows status, assigns per role and logs in through the official CLI', async () => {
    const { rad, interactive, out } = setup();
    await rad('init', '--stack', 'node-ts');
    const list = await rad('engine');
    expect(list.lines.join('\n')).toMatch(/▶ +Claude Code +2\.1\.330 +INICIADA/);
    expect(list.lines.join('\n')).toMatch(/Copilot CLI +instalado +SIN SESIÓN/);
    expect(
      (await rad('engine', 'use', 'copilot', '--role', 'verifier', '--model', 'gpt-6-luna')).lines[0],
    ).toContain('rol verifier → copilot · gpt-6-luna');
    expect((await rad('engine', 'use', 'claude')).lines[0]).toContain('motor por defecto → claude');
    const st = (await rad('engine', 'status')).lines.join('\n');
    expect(st).toContain('sesión     iniciada (claude.ai)');
    expect(st).toContain('sin sesión · rad engine login copilot');
    expect(st).toContain('no · npm install -g @openai/codex');
    expect(st).toContain('verifier → copilot · gpt-6-luna');
    expect((await rad('engine', 'status', 'codex')).lines.slice(0, 3)).toEqual([
      '▲ Codex CLI',
      '    instalado  no · npm install -g @openai/codex',
      '    sesión     se comprueba al primer uso',
    ]);
    expect((await rad('engine', 'login', 'copilot')).code).toBe(0);
    expect(interactive).toHaveBeenCalledWith('C:/bin/copilot.cmd', ['login']);
    expect(out[0]).toContain('RADOME no ve tus credenciales');
    expect((await rad('engine', 'login', 'codex')).code).toBe(4);
    interactive.mockReturnValueOnce(1);
    expect((await rad('engine', 'login')).code).toBe(3);
    await expect(rad('engine', 'use')).rejects.toThrow(UsageError);
    await expect(rad('engine', 'use', 'gemini')).rejects.toThrow('motor desconocido');
    await expect(rad('engine', 'use', 'claude', '--role', 'pilot')).rejects.toThrow('rol desconocido');
  });
});

describe('rad ask and rad agent', () => {
  it('streams tools and the answer, then sums up', async () => {
    const { rad, fake, out } = setup();
    const p = rad('ask', '@analyst', '¿qué', 'hace?', '--model', 'haiku');
    await until(() => fake.runs.length === 1);
    fake.last.play(
      { kind: 'session', id: 'cs', model: 'claude-haiku-5-5' },
      { kind: 'tool', tool: 'Read', target: 'a.ts' },
      { kind: 'text', text: 'Suma dos números.' },
      { kind: 'context', used: 40_000, window: 1_000_000, estimated: false },
      { kind: 'usage', usage: { input: 4, output: 97, cacheRead: 60_000, cacheWrite: 12_000 } },
      { kind: 'done' },
    );
    const r = await p;
    expect(r.code).toBe(0);
    expect(fake.last.opts.request.prompt).toContain('¿qué hace?');
    expect(out).toEqual([
      expect.stringMatching(/^▸ analyst-1 · claude · haiku · .+ · solo lectura$/),
      '  modelo claude-haiku-5-5',
      '  · Read a.ts',
      '\nSuma dos números.\n',
    ]);
    expect(r.lines[0]).toBe(
      '■ analyst-1 hecho · contexto 40k de 1.0M · 4 entrada · 97 salida · 72k de caché',
    );
  });

  it('reports failures with exit 6, stops on Ctrl+C, detaches and prints JSON', async () => {
    const { rad, fake, ctrlC, env } = setup();
    const failing = rad('ask', 'x', '--engine', 'copilot', '--write');
    await until(() => fake.runs.length === 1);
    expect(fake.last.opts.request.write).toBe(true);
    fake.last.play({ kind: 'error', message: 'sin cuota' });
    expect(await failing).toMatchObject({
      code: Exit.AgentFailed,
      lines: ['✕ orchestrator-1 FALLIDO: sin cuota'],
    });

    const stopped = rad('ask', 'y');
    await until(() => fake.runs.length === 2);
    ctrlC();
    expect((await stopped).code).toBe(Exit.AgentFailed);
    expect(fake.last.stopped).toBe(true);

    expect((await rad('ask', '--detach', 'z')).lines[0]).toContain('orchestrator-3 trabajando en claude');
    env.json = true;
    const quiet = rad('ask', 'w');
    await until(() => fake.runs.length === 4);
    fake.last.play({ kind: 'done' });
    expect((await quiet).data).toMatchObject({ id: 'orchestrator-4', state: 'done' });
    await expect(rad('ask')).rejects.toThrow(UsageError);
    await expect(rad('ask', '@pilot', 'x')).rejects.toThrow('rol desconocido');
  });

  it('lists and controls agents; rad agents without a terminal prints the table', async () => {
    const { rad, fake, env } = setup();
    expect((await rad('agent')).lines[0]).toContain('No hay agentes');
    await rad('ask', '--detach', '@backend', 'tarea');
    fake.last.play({ kind: 'session', id: 'cs' }, { kind: 'tool', tool: 'Bash', target: 'pnpm test' });
    expect((await rad('agent', 'list')).lines.join('\n')).toMatch(
      /backend-1 +claude +HERRAMIENTA +▕·+▏ +— +Bash pnpm test/,
    );
    expect((await rad('agent', 'pause', 'backend-1')).lines[0]).toBe('■ backend-1 · claude · EN PAUSA');
    await rad('agent', 'resume', 'backend-1', 'sigue', 'con', 'los', 'tests');
    expect(fake.last.opts.request).toMatchObject({ resume: 'cs', prompt: 'sigue con los tests' });
    expect(
      (await rad('agent', 'reassign', 'backend-1', '--engine', 'copilot', '--model', 'm')).lines[0],
    ).toContain('copilot · m · ARRANCANDO');
    await rad('agent', 'resume', 'backend-1').catch((e: RpcCallError) => expect(e.code).toBe(-32012));
    expect((await rad('agent', 'stop', 'backend-1')).lines[0]).toContain('DETENIDO');
    expect((await rad('agents')).lines.join('\n')).toContain('DETENIDO');
    expect((await rad('agents', '--graphic')).lines).toEqual([
      'backend',
      '',
      '* trabajando · con una ventana de RADOME abierta, rad agents --graphic lo dibuja en la pestaña AGENTES.',
    ]);
    expect((await rad('agents', '--graphic', '--cute')).lines).toEqual([
      'La oficina está vacía: no hay agentes.',
    ]);
    const skins = await rad('agents', '--skins');
    expect(skins.lines.join('\n')).toContain('verifier          gorra y portapapeles');
    expect((skins.data as { skins: unknown[] }).skins).toHaveLength(9);
    const tui = vi.fn(async () => {});
    env.tui = tui;
    expect(await rad('agents')).toEqual({ code: 0, lines: [] });
    expect(tui).toHaveBeenCalledOnce();
    await expect(rad('agent', 'stop')).rejects.toThrow(UsageError);
    await expect(rad('agent', 'reassign', 'backend-1')).rejects.toThrow(UsageError);
  });
});
