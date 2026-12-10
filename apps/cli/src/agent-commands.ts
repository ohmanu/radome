import { spawnSync } from 'node:child_process';
import { AgentRun, Engine, FINISHED_STATES, Role, type StoredEvent } from '@radome/protocol';
import { UsageError, flagStr, type Parsed } from './args.ts';
import type { RadClient } from './client.ts';
import { STATE_LABEL, contextBar, engineModel, limitLine, usageLine } from './agents-view.ts';
import { mark, table, type Style } from './output.ts';

export interface AgentEnv {
  cwd: string;
  env: Record<string, string | undefined>;
  style: Style;
  json: boolean;
  /** Live output (`rad ask` streams). */
  write: (line: string) => void;
  /** Ctrl+C while waiting for an agent. Returns an unsubscribe. */
  onInterrupt: (cb: () => void) => () => void;
  /** Runs an engine's own login in this terminal. */
  interactive: (cmd: string, args: string[]) => number;
}

export const defaultInteractive = (cmd: string, args: string[]): number =>
  // Only fixed arguments (the engine's login command): a shell is needed for npm .cmd shims.
  spawnSync(cmd, args, { stdio: 'inherit', shell: /\.(cmd|bat)$/i.test(cmd) }).status ?? 1;

export interface AgentOutcome {
  code: number;
  data?: unknown;
  lines: string[];
}
/** `rad ask` exit code when the agent fails (the engine reported an error or it was stopped). */
export const EXIT_AGENT_FAILED = 6;

const ok = (lines: string[], data?: unknown): AgentOutcome => ({ code: 0, data, lines });

function parseEngine(v: string | undefined): Engine | undefined {
  if (v === undefined) return undefined;
  const r = Engine.safeParse(v);
  if (!r.success) throw new UsageError(`motor desconocido: ${v} (${Engine.options.join(', ')})`);
  return r.data;
}
function parseRole(v: string | undefined): Role | undefined {
  if (v === undefined) return undefined;
  const r = Role.safeParse(v);
  if (!r.success) throw new UsageError(`rol desconocido: ${v} (${Role.options.join(', ')})`);
  return r.data;
}

// ---------------------------------------------------------------- rad engine

export async function engineCmd(c: RadClient, p: Parsed, env: AgentEnv): Promise<AgentOutcome> {
  const action = p.action ?? 'list';
  if (action === 'use') {
    const engine = parseEngine(p.args[0]);
    if (!engine)
      throw new UsageError('uso: rad engine use <claude|codex|copilot> [--role rol] [--model modelo]');
    const role = parseRole(flagStr(p, 'role'));
    const model = flagStr(p, 'model');
    const r = await c.call('engine.use', {
      dir: env.cwd,
      engine,
      ...(role ? { role } : {}),
      ...(model ? { model } : {}),
    });
    const what = role
      ? `rol ${role} → ${engine}${model ? ` · ${model}` : ''}`
      : `motor por defecto → ${engine}`;
    return ok([`${mark('ok', env.style)} ${what} · ${r.path}`], r);
  }
  const r = await c.call('engine.list', { dir: env.cwd });
  if (action === 'login') {
    const id = parseEngine(p.args[0]) ?? r.default;
    const e = r.engines.find((x) => x.id === id)!;
    if (!e.installed || !e.path) return { code: 4, lines: [`${e.label} no está instalado: ${e.install}`] };
    env.write(`Abriendo el inicio de sesión de ${e.label} (RADOME no ve tus credenciales)…`);
    const code = env.interactive(e.path, e.login.slice(1));
    return {
      code: code === 0 ? 0 : 3,
      lines: [
        code === 0 ? `${mark('ok', env.style)} ${e.label}: listo` : `${e.label} terminó con código ${code}`,
      ],
    };
  }
  const roles = Object.entries(r.roles).map(
    ([role, v]) => `${role} → ${v.engine}${v.model ? ` · ${v.model}` : ''}`,
  );
  if (action === 'status') {
    const only = parseEngine(p.args[0]);
    const lines = r.engines
      .filter((e) => !only || e.id === only)
      .flatMap((e) => [
        `${mark(e.installed ? (e.auth === 'none' ? 'warn' : 'ok') : 'warn', env.style)} ${e.label}${e.id === r.default ? '  (por defecto)' : ''}`,
        `    instalado  ${e.installed ? `${e.version ?? 'sí'} · ${e.path}` : `no · ${e.install}`}`,
        `    sesión     ${e.auth === 'ok' ? `iniciada (${e.authDetail ?? ''})` : e.auth === 'none' ? `sin sesión · rad engine login ${e.id}` : 'se comprueba al primer uso'}`,
        ...r.limits.filter((l) => l.engine === e.id).map((l) => `    uso        ${limitLine(l)}`),
      ]);
    return ok([...lines, ...(roles.length ? ['', 'ROLES', ...roles.map((x) => `  ${x}`)] : [])], r);
  }
  return ok(
    [
      ...table(
        ['', 'MOTOR', 'VERSIÓN', 'SESIÓN', 'USO'],
        r.engines.map((e) => [
          e.id === r.default ? '▶' : '',
          e.label,
          e.installed ? (e.version ?? 'instalado') : 'no instalado',
          !e.installed ? '—' : e.auth === 'ok' ? 'INICIADA' : e.auth === 'none' ? 'SIN SESIÓN' : '?',
          r.limits
            .filter((l) => l.engine === e.id)
            .map((l) => `${l.window} ${Math.round(l.utilization * 100)}%`)
            .join(' · '),
        ]),
      ),
      ...(roles.length ? ['', `ROLES  ${roles.join(' · ')}`] : []),
    ],
    r,
  );
}

// ---------------------------------------------------------------- rad ask

export async function askCmd(c: RadClient, p: Parsed, env: AgentEnv): Promise<AgentOutcome> {
  const words = [...p.args];
  const role = words[0]?.startsWith('@') ? parseRole(words.shift()!.slice(1)) : parseRole(flagStr(p, 'role'));
  const prompt = words.join(' ').trim();
  if (!prompt)
    throw new UsageError(
      'uso: rad ask [--role rol] "<instrucción>" [--engine motor] [--model modelo] [--write]',
    );
  const engine = parseEngine(flagStr(p, 'engine'));
  const model = flagStr(p, 'model');
  const sessionId = env.env['RADOME_SESSION'];

  const r = await followAgent(
    c,
    () =>
      c.call('agent.ask', {
        prompt,
        cwd: env.cwd,
        ...(role ? { role } : {}),
        ...(engine ? { engine } : {}),
        ...(model ? { model } : {}),
        ...(sessionId ? { sessionId } : {}),
        ...(p.flags['write'] ? { write: true } : {}),
      }),
    env,
    Boolean(p.flags['detach']),
  );
  return agentOutcome(r.run, env, r.detached);
}

/** The last line of `rad ask`: done with its usage, or why it failed. */
export function agentOutcome(final: AgentRun, env: AgentEnv, detached = false): AgentOutcome {
  if (detached)
    return ok(
      [`${mark('ok', env.style)} ${final.id} trabajando en ${engineModel(final)} · rad agents para seguirlo`],
      final,
    );
  const failed = final.state !== 'done';
  const summary = usageLine(final);
  return {
    code: failed ? EXIT_AGENT_FAILED : 0,
    data: final,
    lines: [
      failed
        ? `${mark('fail', env.style)} ${final.id} ${STATE_LABEL[final.state]}${final.error ? `: ${final.error}` : ''}`
        : `${mark('ok', env.style)} ${final.id} hecho${summary ? ` · ${summary}` : ''}`,
    ],
  };
}

/**
 * Start an agent and stream what it does until it finishes (Ctrl+C stops it). Returns the
 * final run and its whole last answer (the run keeps only the first 4 000 characters).
 */
export async function followAgent(
  c: RadClient,
  start: () => Promise<AgentRun>,
  env: AgentEnv,
  detach = false,
): Promise<{ run: AgentRun; text: string; detached: boolean }> {
  // Subscribe first: the engine may answer before the call does.
  const seen: StoredEvent[] = [];
  let wake: (() => void) | undefined;
  const off = c.on('rad.event', (e) => {
    seen.push(e as StoredEvent);
    wake?.();
  });
  try {
    const a = await start();
    if (detach) return { run: a, text: '', detached: true };
    if (!env.json)
      env.write(`▸ ${a.id} · ${engineModel(a)} · ${a.cwd}${a.write ? ' · puede editar' : ' · solo lectura'}`);
    let text = '';
    const stopOnCtrlC = env.onInterrupt(() => void c.call('agent.stop', { id: a.id }).catch(() => undefined));
    try {
      let i = 0;
      for (;;) {
        for (; i < seen.length; i++) {
          const e = seen[i]!;
          if (!('agentRunId' in e) || e.agentRunId !== a.id) continue;
          if (e.type === 'agent.message') text = e.text;
          if (env.json) continue;
          if (e.type === 'agent.tool') env.write(`  · ${e.tool}${e.target ? ` ${e.target}` : ''}`);
          if (e.type === 'agent.message')
            env.write(`
${e.text}
`);
          if (e.type === 'agent.session' && e.model) env.write(`  modelo ${e.model}`);
        }
        const last = seen.findLast((e) => e.type === 'agent.state' && e.agentRunId === a.id);
        if (last && last.type === 'agent.state' && FINISHED_STATES.includes(last.state)) break;
        await new Promise<void>((r) => (wake = r));
      }
    } finally {
      stopOnCtrlC();
    }
    return { run: AgentRun.parse(await c.call('agent.get', { id: a.id })), text, detached: false };
  } finally {
    off();
  }
}

// ---------------------------------------------------------------- rad agent

export async function agentCmd(c: RadClient, p: Parsed, env: AgentEnv): Promise<AgentOutcome> {
  const action = p.action ?? 'list';
  if (action === 'list') {
    const { agents } = await c.call('agent.list', { all: Boolean(p.flags['all']) });
    if (!agents.length)
      return ok(['No hay agentes trabajando. Lanza uno con: rad ask [--role rol] "<instrucción>"'], {
        agents,
      });
    return ok(
      table(
        ['ID', 'MOTOR', 'ESTADO', 'CONTEXTO', 'ÚLTIMO'],
        agents.map((a) => [
          a.id,
          engineModel(a),
          STATE_LABEL[a.state],
          contextBar(a.context),
          a.error ?? a.lastTool ?? '',
        ]),
      ),
      { agents },
    );
  }
  const id = p.args[0];
  if (!id)
    throw new UsageError(
      `uso: rad agent ${action} <agente>${action === 'reassign' ? ' --engine motor' : ''}`,
    );
  let a: AgentRun;
  switch (action) {
    case 'pause':
      a = await c.call('agent.pause', { id });
      break;
    case 'resume': {
      const prompt = p.args.slice(1).join(' ');
      a = await c.call('agent.resume', { id, ...(prompt ? { prompt } : {}) });
      break;
    }
    case 'stop':
      a = await c.call('agent.stop', { id });
      break;
    default: {
      const engine = parseEngine(flagStr(p, 'engine'));
      if (!engine) throw new UsageError('uso: rad agent reassign <agente> --engine motor [--model modelo]');
      const model = flagStr(p, 'model');
      a = await c.call('agent.reassign', { id, engine, ...(model ? { model } : {}) });
    }
  }
  return ok([`${mark('ok', env.style)} ${a.id} · ${engineModel(a)} · ${STATE_LABEL[a.state]}`], a);
}
