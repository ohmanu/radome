import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Engine,
  RpcErrorCode,
  VIEW_CATALOG,
  ViewKind,
  type DoctorCheck,
  type Session,
} from '@radome/protocol';
import {
  DEFAULT_INKS,
  DRESS,
  ENGINES,
  ENGINE_FILL,
  FILL_LABEL,
  ROLES,
  activityOf,
  ansiGallery,
  legendLines,
} from '@radome/viz-office';
import { graphLines } from './agent-graph-text.ts';
import { ACTIONS, UsageError, flagList, flagStr, type Parsed } from './args.ts';
import {
  DaemonUnavailable,
  RpcCallError,
  connect,
  readInfo,
  radomeHome,
  startDaemon,
  type RadClient,
} from './client.ts';
import {
  EXIT_AGENT_FAILED,
  agentCmd,
  askCmd,
  defaultInteractive,
  engineCmd,
  type AgentEnv,
} from './agent-commands.ts';
import { completionScript } from './completion.ts';
import { memoryCmd } from './memory-commands.ts';
import {
  EXIT_APPROVAL,
  analyzeCmd,
  branchCmd,
  mrCmd,
  runCmd,
  taskCmd,
  type WorkEnv,
} from './work-commands.ts';
import { flowCmd } from './flow-commands.ts';
import { compactCmd, reflectCmd } from './reflect-commands.ts';
import { evalCmd } from './eval-commands.ts';
import { skillsCmd } from './skills-commands.ts';
import { HELP, VERSION, mark, table, type Style } from './output.ts';

/**
 * Exit codes (ADR-0006):
 * 0 OK · 1 incorrect usage · 2 daemon unavailable · 3 validation or diagnosis failed ·
 * 4 not found · 5 conflict or invalid state · 6 the agent failed or was stopped ·
 * 7 needs the person's approval (repeat with --yes) · 8 the policy forbids it · 10 internal error.
 */
export const Exit = {
  OK: 0,
  Usage: 1,
  Daemon: 2,
  Invalid: 3,
  NotFound: 4,
  Conflict: 5,
  AgentFailed: EXIT_AGENT_FAILED,
  Approval: EXIT_APPROVAL,
  Policy: 8,
  Internal: 10,
} as const;

export interface Outcome {
  code: number;
  data?: unknown;
  lines: string[];
}

export interface Env {
  cwd: string;
  env: Record<string, string | undefined>;
  style: Style;
  /** Injected for tests; defaults to a real connection that starts radomed on demand. */
  connect?: (autostart: boolean) => Promise<RadClient>;
  json?: boolean;
  write?: (line: string) => void;
  onInterrupt?: (cb: () => void) => () => void;
  interactive?: (cmd: string, args: string[]) => number;
  /** Live viewer for `rad agents` (Ink); undefined when stdout is not a terminal. */
  tui?: ((c: RadClient) => Promise<void>) | undefined;
  /** A question to the person in this terminal; undefined without one (no TTY). */
  ask?: ((question: string) => Promise<string | undefined>) | undefined;
}

function workEnv(env: Env): WorkEnv {
  return { ...agentEnv(env), ask: env.ask ?? (async () => undefined) };
}

function agentEnv(env: Env): AgentEnv {
  return {
    cwd: env.cwd,
    env: env.env,
    style: env.style,
    json: env.json ?? false,
    write:
      env.write ??
      ((l) =>
        process.stdout.write(`${l}
`)),
    onInterrupt:
      env.onInterrupt ??
      ((cb) => {
        process.once('SIGINT', cb);
        return () => process.off('SIGINT', cb);
      }),
    interactive: env.interactive ?? defaultInteractive,
  };
}

const ok = (lines: string[], data?: unknown): Outcome => ({ code: Exit.OK, data, lines });

export function exitFor(e: unknown): number {
  if (e instanceof UsageError) return Exit.Usage;
  if (e instanceof DaemonUnavailable) return Exit.Daemon;
  if (e instanceof RpcCallError)
    switch (e.code) {
      case RpcErrorCode.InvalidParams:
        return Exit.Usage;
      case RpcErrorCode.NotFound:
        return Exit.NotFound;
      case RpcErrorCode.Conflict:
        return Exit.Conflict;
      case RpcErrorCode.FailedPrecondition:
        return Exit.Invalid;
      case RpcErrorCode.PolicyDenied:
        return Exit.Policy;
      default:
        return Exit.Internal;
    }
  return Exit.Internal;
}

export async function run(p: Parsed, env: Env): Promise<Outcome> {
  if (p.flags['version'] && !p.resource) return ok([`rad ${VERSION}`], { version: VERSION });
  if (!p.resource || p.resource === 'help' || p.flags['help']) return ok(HELP.split('\n'));
  const actions = ACTIONS[p.resource];
  if (actions && p.action && !actions.includes(p.action))
    throw new UsageError(`acción desconocida: rad ${p.resource} ${p.action} (${actions.join(', ')})`);

  switch (p.resource) {
    case 'splash':
      return splash(p, env);
    case 'completion':
      return completion(p);
    case 'daemon':
      return daemon(p, env);
  }

  const client = await (env.connect ?? ((a) => connect({ autostart: a })))(true);
  try {
    switch (p.resource) {
      case 'init':
        return await init(client, p, env);
      case 'doctor':
        return p.flags['export'] ? await doctorExport(client, p, env) : await doctor(client, env);
      case 'session':
        return await session(client, p, env);
      case 'status':
        return await status(client, env);
      case 'config':
        return await config(client, p, env);
      case 'engine':
        return await engineCmd(client, p, agentEnv(env));
      case 'ask':
        return await askCmd(client, p, agentEnv(env));
      case 'agent':
        return await agentCmd(client, p, agentEnv(env));
      case 'open':
        return await open(client, p, env);
      case 'docs':
        return await docsCmd(client, p, env);
      case 'memory':
        return await memoryCmd(client, p, env);
      case 'task':
        return await taskCmd(client, p, workEnv(env));
      case 'branch':
        return await branchCmd(client, p, workEnv(env));
      case 'analyze':
        return await analyzeCmd(client, p, workEnv(env));
      case 'mr':
        return await mrCmd(client, p, workEnv(env));
      case 'run':
        return await runCmd(client, p, workEnv(env));
      case 'flow':
        return await flowCmd(client, p, workEnv(env));
      case 'skills':
        return await skillsCmd(client, p, workEnv(env));
      case 'compact':
        return await compactCmd(client, p, workEnv(env));
      case 'reflect':
        return await reflectCmd(client, p, workEnv(env));
      case 'eval':
        return await evalCmd(client, p, workEnv(env));
      case 'agents':
        if (p.flags['skins']) return await officeCmd(client, p, env, 'skins');
        if (p.flags['cute']) return await officeCmd(client, p, env, 'office');
        if (p.flags['graphic']) return await graphCmd(client, p, env);
        if (env.json || !env.tui)
          return await agentCmd(
            client,
            { ...p, action: 'list', flags: { ...p.flags, all: true } },
            agentEnv(env),
          );
        await env.tui(client);
        return { code: Exit.OK, lines: [] };
      default:
        throw new UsageError(`comando desconocido: rad ${p.resource} (rad help)`);
    }
  } finally {
    client.close();
  }
}

// ---------------------------------------------------------------- init / doctor / status

async function init(c: RadClient, p: Parsed, env: Env): Promise<Outcome> {
  const engine = flagStr(p, 'engine');
  if (engine !== undefined && !Engine.safeParse(engine).success)
    throw new UsageError(`motor desconocido: ${engine} (${Engine.options.join(', ')})`);
  const r = await c.call('project.init', {
    dir: env.cwd,
    ...(flagList(p, 'stack') ? { stack: flagList(p, 'stack')! } : {}),
    ...(engine ? { engine: engine as Engine } : {}),
    ...(flagStr(p, 'project') ? { project: flagStr(p, 'project')! } : {}),
    ...(p.flags['force'] ? { force: true } : {}),
  });
  return ok(
    [
      `${mark('ok', env.style)} .radome/ creado en ${r.dir}`,
      `  stack: ${r.stack.join(', ')}${r.detected ? ' (detectado)' : ''}`,
      ...r.files.map((f) => `  + ${f}`),
    ],
    r,
  );
}

async function doctor(c: RadClient, env: Env): Promise<Outcome> {
  const { checks } = await c.call('doctor.run', { dir: env.cwd });
  const failed = checks.some((k: DoctorCheck) => k.required && k.status === 'fail');
  return {
    code: failed ? Exit.Invalid : Exit.OK,
    data: { checks, ok: !failed },
    lines: [
      ...table(
        ['', 'COMPROBACIÓN', 'DETALLE'],
        checks.map((k: DoctorCheck) => [
          mark(k.status, env.style),
          `${k.label}${k.required ? '' : ' (opcional)'}`,
          k.detail,
        ]),
      ),
      '',
      failed ? 'FAIL · falta algo imprescindible' : 'OK · RADOME puede funcionar en este equipo',
    ],
  };
}

/** `rad doctor --export [fichero]` (RNF-10): the diagnostic bundle, to attach to an issue. */
async function doctorExport(c: RadClient, p: Parsed, env: Env): Promise<Outcome> {
  const b = await c.call('doctor.export', { dir: env.cwd });
  const stamp = b.createdAt.slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const file = resolve(env.cwd, flagStr(p, 'export') ?? p.args[0] ?? `radome-diagnostico-${stamp}.json`);
  const text = `${JSON.stringify(b, null, 2)}\n`;
  writeFileSync(file, text);
  const kb = Math.ceil(Buffer.byteLength(text) / 1024);
  return ok(
    [
      `OK · diagnóstico en ${file} (${kb} KB)`,
      `     ${b.checks.length} comprobaciones · ${b.events.last.length} de ${b.events.total} eventos · ${b.log.length} líneas de daemon.log`,
      `     sin prompts, mensajes, consultas ni rutas; tokens, claves y correos tapados; tu carpeta de usuario es ~`,
      `     ${b.redaction.droppedFields.length} campos de evento omitidos: ${b.redaction.droppedFields.slice(0, 8).join(', ')}${b.redaction.droppedFields.length > 8 ? '…' : ''}`,
      '     revísalo antes de compartirlo',
    ],
    { path: file, bytes: Buffer.byteLength(text), events: b.events.last.length },
  );
}

async function status(c: RadClient, env: Env): Promise<Outcome> {
  const d = await c.call('daemon.status');
  const current = env.env['RADOME_SESSION'];
  const session = current ? await c.call('session.get', { id: current }).catch(() => undefined) : undefined;
  const project = await c.call('project.config', { dir: env.cwd }).catch(() => undefined);
  const repo = await c.call('git.status', { dir: env.cwd }).catch(() => undefined);
  const versions = { rad: VERSION, radomed: d.version, match: VERSION === d.version };
  const data = {
    daemon: d,
    session: session ?? null,
    project: project ?? null,
    git: repo ?? null,
    versions,
  };
  const task = session?.task;
  const lines = [
    `RADOMED  ${d.version} · pid ${d.pid} · ${Math.round(d.uptimeMs / 1000)} s · ${d.sessions} sesiones · ${d.ptys} terminales · ${d.clients} clientes`,
    `SESIÓN   ${session ? `${session.name} (${session.id}) · ${session.cwd}` : 'ninguna (fuera de una terminal de RADOME)'}`,
    `PROYECTO ${project ? `${project.config.project} · ${project.config.stack.join(', ')} · autonomía ${project.config.autonomy} · motor ${project.config.engines?.default ?? '—'}` : 'sin .radome/ (rad init)'}`,
    `GIT      ${repo ? `${repo.branch ?? `HEAD ${repo.head.slice(0, 7)}`}${repo.upstream ? ` ↑${repo.ahead} ↓${repo.behind}` : ''}${repo.dirty ? ` · ${repo.dirty} cambios` : ''}${repo.worktree ? ' · worktree' : ''} · ${repo.forge === 'none' ? 'sin forja' : `${repo.forge} ${repo.remote ?? ''}`.trim()}` : 'no es un repositorio git'}`,
    `TAREA    ${task ? `${/^L/.test(task.id) ? task.id : `#${task.id}`} · ${task.title}${task.branch ? ` · ${task.branch}` : ''}` : '— (rad task pick)'}`,
  ];
  if (!versions.match)
    lines.push(
      `AVISO    rad ${versions.rad} · radomed ${versions.radomed}. Ejecuta «rad daemon restart» para reiniciar; el reinicio cierra las terminales.`,
    );
  return ok(
    lines,
    data,
  );
}

// ---------------------------------------------------------------- open

/** `agents`, `AGENTES`, `memoria`…: a view by id or by its tab title. */
export function viewKind(word: string): ViewKind | undefined {
  const w = word.toLowerCase();
  return ViewKind.options.find((k) => k === w || VIEW_CATALOG[k].title.toLowerCase() === w);
}

const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * `rad open [<vista>|<app> [args]]` (RF-M1-03): a tab in the session of this terminal (or the
 * focused one). One word naming a view opens that view; anything else is a command run in a
 * new terminal tab. Without a RADOME window it runs here instead.
 */
async function open(c: RadClient, p: Parsed, env: Env): Promise<Outcome> {
  const kind = p.args.length === 1 ? viewKind(p.args[0]!) : undefined;
  const command = kind || !p.args.length ? undefined : p.args;
  if (kind && !VIEW_CATALOG[kind].ready)
    return {
      code: Exit.Invalid,
      lines: [`la vista ${VIEW_CATALOG[kind].title} llega en ${VIEW_CATALOG[kind].phase}`],
    };
  const { gui } = await c.call('daemon.status');
  if (!gui) {
    if (command) {
      const code = (env.interactive ?? defaultInteractive)('powershell.exe', [
        '-NoLogo',
        '-NoProfile',
        '-Command',
        `& ${command.map(psQuote).join(' ')}`,
      ]);
      return { code, lines: [] };
    }
    if (kind === 'agents') return run({ ...p, resource: 'agents', args: [] }, env);
    return {
      code: Exit.Invalid,
      lines: ['No hay ninguna ventana de RADOME abierta: ábrela para tener pestañas.'],
    };
  }
  const session = flagStr(p, 'session') ?? env.env['RADOME_SESSION'];
  const title = flagStr(p, 'title');
  const r = await c.call('view.open', {
    ...(session ? { sessionId: session } : {}),
    ...(kind ? { kind } : {}),
    ...(command ? { command } : {}),
    ...(title ? { title } : {}),
  });
  return ok([`${mark('ok', env.style)} ${r.view.title} · pestaña de la sesión ${r.session.name}`], r);
}

/**
 * `rad docs [ruta]` (M7): with a RADOME window, the session's DOCS tab at that document;
 * without one, the list of documents, or the document's Markdown here. The path is relative
 * to where you are, like any other.
 */
/**
 * rad agents --graphic: AGENTES as a graph in the RADOME window; with none, the handoff chains
 * as text (ADR-0016).
 */
/**
 * `rad agents --graphic --cute` (the 16-bit office) and `rad agents --skins` (the gallery):
 * with a RADOME window, the AGENTES tab in that mode; without one, the same in words (and the
 * skins in colour, when the terminal has it).
 */
async function officeCmd(c: RadClient, p: Parsed, env: Env, mode: 'office' | 'skins'): Promise<Outcome> {
  const sessionId = flagStr(p, 'session') ?? env.env['RADOME_SESSION'];
  const { gui } = await c.call('daemon.status');
  const what = mode === 'office' ? 'oficina' : 'skins';
  if (gui && !env.json) {
    const r = await c.call('view.open', { ...(sessionId ? { sessionId } : {}), kind: 'agents', mode });
    return ok([`${mark('ok', env.style)} AGENTES · ${what} · pestaña de la sesión ${r.session.name}`], r);
  }
  if (mode === 'skins') {
    const data = ROLES.map((role) => ({
      role,
      insignia: DRESS[role].insignia,
      engines: Object.fromEntries(ENGINES.map((e) => [e, FILL_LABEL[ENGINE_FILL[e]]])),
    }));
    if (env.json) return ok([], { skins: data });
    return ok(env.style.color ? [...ansiGallery(DEFAULT_INKS), '', ...legendLines()] : legendLines(), {
      skins: data,
    });
  }
  const all = !!p.flags['all'] || !sessionId;
  const { agents } = await c.call('agent.list', all ? { all: true } : { sessionId });
  const rows = agents.map((a) => ({ id: a.id, role: a.role, engine: a.engine, ...activityOf(a) }));
  if (env.json) return ok([], { agents: rows });
  const present = rows.filter((r) => r.present);
  if (!present.length) return ok(['La oficina está vacía: no hay agentes.'], { agents: rows });
  return ok(
    [
      ...table(
        ['AGENTE', 'ROL · MOTOR', 'DÓNDE Y QUÉ'],
        present.map((r) => [r.id, `${r.role} · ${r.engine}`, r.label]),
      ),
      '',
      'Con una ventana de RADOME abierta, rad agents --graphic --cute dibuja la oficina en la pestaña AGENTES.',
    ],
    { agents: rows },
  );
}

async function graphCmd(c: RadClient, p: Parsed, env: Env): Promise<Outcome> {
  const sessionId = flagStr(p, 'session') ?? env.env['RADOME_SESSION'];
  const { gui } = await c.call('daemon.status');
  if (gui && !env.json) {
    const r = await c.call('view.open', {
      ...(sessionId ? { sessionId } : {}),
      kind: 'agents',
      mode: 'graph',
    });
    return ok([`${mark('ok', env.style)} AGENTES · grafo · pestaña de la sesión ${r.session.name}`], r);
  }
  const all = !!p.flags['all'] || !sessionId;
  const g = await c.call('agents.graph', all ? { all: true } : { sessionId });
  if (env.json) return ok([], g);
  if (!g.nodes.length) return ok(['No hay agentes que dibujar.'], g);
  const docs = g.nodes.filter((n) => n.kind === 'doc').map((n) => n.label);
  const memory = g.edges.filter((e) => e.kind === 'memory').length;
  return ok(
    [
      ...graphLines(g),
      ...(memory ? ['', `memoria compartida → ${memory} agente${memory === 1 ? '' : 's'}`] : []),
      ...(docs.length ? [`documentos consultados: ${docs.join(' · ')}`] : []),
      '',
      '* trabajando · con una ventana de RADOME abierta, rad agents --graphic lo dibuja en la pestaña AGENTES.',
    ],
    g,
  );
}

async function docsCmd(c: RadClient, p: Parsed, env: Env): Promise<Outcome> {
  const sessionId = env.env['RADOME_SESSION'];
  const { gui } = await c.call('daemon.status');
  // The documents are the session's that will show them (this terminal's, else the focused
  // one); with no window, the project you are in.
  const scope = sessionId ? { sessionId } : gui ? {} : { dir: env.cwd };
  const list = await c.call('docs.list', scope);
  const asked = p.args[0];
  let path: string | undefined;
  if (asked) {
    const rel = relative(list.root, resolve(env.cwd, asked));
    path = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replaceAll('\\', '/') : asked;
  }
  if (gui) {
    const r = await c.call('docs.open', { ...(sessionId ? { sessionId } : {}), ...(path ? { path } : {}) });
    return ok(
      [
        `${mark('ok', env.style)} DOCS${r.path ? ` · ${r.path}` : ''} · pestaña de la sesión ${r.session.name}`,
      ],
      r,
    );
  }
  if (path) {
    const d = await c.call('docs.read', { ...scope, path });
    return ok(d.text.split(/\r?\n/), d);
  }
  if (!list.docs.length) return ok(['Este proyecto no tiene documentos Markdown.'], list);
  return ok(
    [
      ...table(
        ['DOCUMENTO', 'TÍTULO'],
        list.docs.map((d) => [d.path, d.title]),
      ),
      '',
      'Con una ventana de RADOME abierta, rad docs <ruta> lo muestra renderizado en la pestaña DOCS.',
    ],
    list,
  );
}

// ---------------------------------------------------------------- sessions

function currentRef(p: Parsed, env: Env, i = 0): string {
  const ref = p.args[i] ?? env.env['RADOME_SESSION'];
  if (!ref) throw new UsageError(`indica la sesión: rad session ${p.action} <sesión>`);
  return ref;
}

const sessionLine = (s: Session) => `${s.name} (${s.id}) · ${s.cwd}`;

async function session(c: RadClient, p: Parsed, env: Env): Promise<Outcome> {
  switch (p.action ?? 'list') {
    case 'new': {
      const cwd = resolve(env.cwd, flagStr(p, 'cwd') ?? '.');
      const name = p.args.join(' ') || flagStr(p, 'name');
      const s = await c.call('session.create', { cwd, ...(name ? { name } : {}) });
      return ok([`${mark('ok', env.style)} sesión ${sessionLine(s)}`], s);
    }
    case 'list': {
      const { sessions } = await c.call('session.list', { all: Boolean(p.flags['all']) });
      const current = env.env['RADOME_SESSION'];
      return ok(
        sessions.length
          ? table(
              ['', 'ID', 'NOMBRE', 'ESTADO', 'CARPETA'],
              sessions.map((s) => [
                s.id === current ? '▶' : '',
                s.id,
                s.name,
                s.state === 'open' ? 'ABIERTA' : 'CERRADA',
                s.cwd,
              ]),
            )
          : ['No hay sesiones abiertas. Crea una con: rad session new [nombre]'],
        { sessions },
      );
    }
    case 'switch': {
      const s = await c.call('session.focus', { id: currentRef(p, env) });
      return ok([`${mark('ok', env.style)} sesión activa: ${sessionLine(s)}`], s);
    }
    case 'close': {
      const s = await c.call('session.close', { id: currentRef(p, env) });
      return ok([`${mark('ok', env.style)} sesión cerrada: ${s.name} (${s.id})`], s);
    }
    case 'rename': {
      const [ref, name] =
        p.args.length >= 2 ? [p.args[0]!, p.args.slice(1).join(' ')] : [currentRef(p, env, 1), p.args[0]];
      if (!name) throw new UsageError('uso: rad session rename [<sesión>] <nombre nuevo>');
      const s = await c.call('session.rename', { id: ref, name });
      return ok([`${mark('ok', env.style)} sesión renombrada: ${sessionLine(s)}`], s);
    }
  }
  throw new UsageError('uso: rad session new|list|switch|close|rename');
}

// ---------------------------------------------------------------- config

export function getPath(obj: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      obj,
    );
}

async function config(c: RadClient, p: Parsed, env: Env): Promise<Outcome> {
  const action = p.action ?? 'show';
  if (action === 'set') {
    const [key, ...rest] = p.args;
    if (!key || !rest.length) throw new UsageError('uso: rad config set <clave> <valor>');
    const r = await c.call('project.configSet', { dir: env.cwd, key, value: rest.join(' ') });
    return ok([`${mark('ok', env.style)} ${key} = ${JSON.stringify(getPath(r.config, key))} · ${r.path}`], r);
  }
  const r = await c.call('project.config', { dir: env.cwd });
  switch (action) {
    case 'path':
      return ok([r.path], { path: r.path });
    case 'validate':
      return ok([`${mark('ok', env.style)} ${r.path} es válido · stack ${r.composed.stacks.join(', ')}`], {
        valid: true,
        path: r.path,
      });
    case 'get': {
      const key = p.args[0];
      if (!key) throw new UsageError('uso: rad config get <clave>');
      const v = getPath(r.config, key);
      if (v === undefined)
        return { code: Exit.NotFound, data: { key, value: null }, lines: [`${key}: sin valor`] };
      return ok([typeof v === 'string' ? v : JSON.stringify(v)], { key, value: v });
    }
    default: {
      const cfg = r.config;
      const commands = Object.entries(r.composed.commands).flatMap(([stack, cmds]) =>
        Object.entries(cmds).map(([k, v]) => `    ${stack}.${k}: ${v}`),
      );
      return ok(
        [
          `PROYECTO  ${cfg.project}  ·  ${r.path}`,
          `STACK     ${cfg.stack.join(', ')}${r.composed.hasUi ? '  (con interfaz)' : ''}`,
          `MOTOR     ${cfg.engines?.default ?? '—'}`,
          `AUTONOMÍA ${cfg.autonomy}`,
          `GATES     ${r.composed.gates.join(', ') || '—'}`,
          `SKILLS    ${r.composed.skills.join(', ') || '—'}`,
          'COMANDOS',
          ...commands,
        ],
        r,
      );
    }
  }
}

// ---------------------------------------------------------------- daemon / splash / completion

async function daemon(p: Parsed, env: Env): Promise<Outcome> {
  const home = radomeHome(env.env);
  const action = p.action ?? 'status';
  const connectExisting = () => (env.connect ?? ((a) => connect({ autostart: a, home })))(false);
  if (action === 'start') {
    try {
      const c = await connectExisting();
      c.close();
      return ok([`radomed ya está en marcha (pid ${readInfo(home)?.pid ?? '?'})`]);
    } catch (e) {
      if (!(e instanceof DaemonUnavailable)) throw e;
    }
    const info = await startDaemon(home);
    return ok(
      [`${mark('ok', env.style)} radomed ${info.version} · pid ${info.pid} · puerto ${info.port}`],
      info,
    );
  }
  let c: RadClient;
  try {
    c = await connectExisting();
  } catch (e) {
    if (e instanceof DaemonUnavailable && action === 'stop') return ok(['radomed no estaba en marcha']);
    throw e;
  }
  try {
    if (action === 'stop' || action === 'restart') {
      await c.call('daemon.shutdown');
      if (action === 'stop') return ok([`${mark('ok', env.style)} radomed detenido`]);
      await new Promise((r) => setTimeout(r, 400));
      const info = await startDaemon(home);
      return ok([`${mark('ok', env.style)} radomed reiniciado · pid ${info.pid}`], info);
    }
    const s = await c.call('daemon.status');
    return ok(
      [`radomed ${s.version} · pid ${s.pid} · ${s.sessions} sesiones · ${s.ptys} terminales · ${s.home}`],
      s,
    );
  } finally {
    c.close();
  }
}

export function splashScript(env: Record<string, string | undefined>): string {
  return env['RADOME_SPLASH'] ?? fileURLToPath(new URL('../../../splash/radome_splash.py', import.meta.url));
}

function splash(p: Parsed, env: Env): Outcome {
  const script = splashScript(env.env);
  if (!existsSync(script)) return { code: Exit.NotFound, lines: [`no se encuentra el splash en ${script}`] };
  const passthrough = Object.entries(p.flags)
    .filter(([k]) => k === 'static')
    .flatMap(([k, v]) => (v === true ? [`--${k}`] : [`--${k}`, v]));
  for (const py of ['python', 'py']) {
    const r = spawnSync(py, [script, ...passthrough], { stdio: 'inherit', windowsHide: false });
    if (!r.error) return { code: r.status ?? 0, lines: [] };
  }
  return {
    code: Exit.NotFound,
    lines: ['no se encuentra Python (python o py) para la animación de arranque'],
  };
}

function completion(p: Parsed): Outcome {
  const shell = p.action ?? p.args[0] ?? 'powershell';
  if (shell !== 'powershell' && shell !== 'pwsh')
    throw new UsageError('RADOME es solo para Windows: rad completion powershell');
  return ok(completionScript().split('\n'));
}
