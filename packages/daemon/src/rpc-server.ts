import { existsSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import {
  ProjectError,
  defaultKitDir,
  initProject,
  loadKit,
  loadProject,
  setConfigValue,
  type Kit,
} from '@radome/config';
import {
  SessionError,
  applyEvent,
  findAgent,
  findSession,
  listSessions,
  planClose,
  planCreate,
  planFocus,
  planRename,
  planCloseView,
  planFocusView,
  planOpenView,
  replay,
  targetSession,
  type SessionsState,
  AgentError,
  applyAgentEvent,
  listAgents,
  replayAgents,
  type AgentsState,
} from '@radome/core';
import {
  Methods,
  RpcErrorCode,
  RpcRequest,
  type DoctorCheck,
  type Engine,
  type EngineInfo,
  type RadomeConfig,
  type Role,
  type MethodName,
  type MethodParams,
  type MethodResult,
  type NotificationName,
  type NotificationParams,
  type RadEvent,
  type RpcError,
  type Session,
  type StoredEvent,
  type ViewKind,
} from '@radome/protocol';
import { detectEngines, processLauncher, type Launcher } from '@radome/providers';
import { AgentManager, EngineUnavailable } from './agents.ts';
import { probe, runDoctor } from './doctor.ts';
import type { EventStore } from './event-store.ts';
import { PtyHub, PtyNotFound, type HubOptions, type PtyFactory, type PtySubscriber } from './pty-hub.ts';
import { findPython, psCommand, splashArgs, splashScript, withPath } from './terminal.ts';

export type { Disposable, PtyFactory, PtyProcess, SpawnOptions } from './pty-hub.ts';

export interface Connection {
  send(text: string): void;
  close(code: number, reason: string): void;
}

export interface DaemonOptions {
  token: string;
  version: string;
  home: string;
  store: EventStore;
  ptyFactory: PtyFactory;
  shell: () => { shell: string; args: string[] };
  cwd: () => string;
  env?: () => Record<string, string>;
  hub?: HubOptions;
  kitDir?: string;
  /** Override for `doctor.run` (tests). */
  doctor?: (dir?: string) => Promise<DoctorCheck[]>;
  /** Called after `daemon.shutdown` has been answered. */
  onShutdown?: () => void;
  now?: () => number;
  /** How agents run (the fake engine in tests). */
  launcher?: Launcher;
  /** Installed engines (tests). */
  engines?: () => Promise<EngineInfo[]>;
  /** Folder with the `rad` shim, put first on the PATH of every terminal. */
  binDir?: string;
  /** Python and script for the splash (tests); by default found on PATH and in the checkout. */
  splash?: () => { python: string | undefined; script: string | undefined };
}

class RpcFailure extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

const SESSION_CODES: Record<SessionError['kind'], number> = {
  not_found: RpcErrorCode.NotFound,
  conflict: RpcErrorCode.Conflict,
  invalid_state: RpcErrorCode.FailedPrecondition,
  invalid_name: RpcErrorCode.InvalidParams,
};
const PROJECT_CODES: Record<ProjectError['kind'], number> = {
  not_found: RpcErrorCode.NotFound,
  exists: RpcErrorCode.Conflict,
  invalid: RpcErrorCode.FailedPrecondition,
  unknown_stack: RpcErrorCode.InvalidParams,
  no_stack: RpcErrorCode.FailedPrecondition,
};

function toFailure(e: unknown): RpcFailure {
  if (e instanceof RpcFailure) return e;
  if (e instanceof SessionError) return new RpcFailure(SESSION_CODES[e.kind], e.message, { kind: e.kind });
  if (e instanceof ProjectError) return new RpcFailure(PROJECT_CODES[e.kind], e.message, { kind: e.kind });
  if (e instanceof PtyNotFound) return new RpcFailure(RpcErrorCode.NotFound, e.message);
  if (e instanceof AgentError)
    return new RpcFailure(
      e.kind === 'not_found' ? RpcErrorCode.NotFound : RpcErrorCode.FailedPrecondition,
      e.message,
      { kind: e.kind },
    );
  if (e instanceof EngineUnavailable) return new RpcFailure(RpcErrorCode.FailedPrecondition, e.message);
  return new RpcFailure(RpcErrorCode.Internal, (e as Error).message);
}

/**
 * The daemon: one event store, the session projection rebuilt from it, and the PTYs.
 * Clients authenticate with `daemon.hello`; every stored event is broadcast as `rad.event`.
 */
export class Daemon {
  readonly opts: DaemonOptions;
  readonly hub: PtyHub;
  readonly connections = new Set<ConnectionHandler>();
  readonly agentManager: AgentManager;
  private state: SessionsState;
  private agentsState: AgentsState;
  private readonly started: number;
  private kitCache: Kit | undefined;
  private enginesCache: { at: number; list: Promise<EngineInfo[]> } | undefined;

  constructor(opts: DaemonOptions) {
    this.opts = opts;
    this.hub = new PtyHub(opts.hub);
    const events = opts.store.list();
    this.state = replay(events);
    this.agentsState = replayAgents(events);
    this.started = this.now();
    this.agentManager = new AgentManager({
      emit: (e) => this.emit(e),
      agents: () => this.agentsState,
      home: opts.home,
      env: () => opts.env?.() ?? {},
      launcher: opts.launcher ?? processLauncher(),
      engines: () => this.engines(),
      roleGoal: (role: Role) => {
        try {
          return this.kit().roles?.roles[role]?.goal;
        } catch {
          return undefined;
        }
      },
    });
    this.agentManager.recover();
  }

  get agents(): AgentsState {
    return this.agentsState;
  }

  /** Installed engines, cached for a minute (detecting runs each CLI). */
  engines(fresh = false): Promise<EngineInfo[]> {
    if (this.opts.engines) return this.opts.engines();
    if (fresh || !this.enginesCache || this.now() - this.enginesCache.at > 60_000)
      this.enginesCache = { at: this.now(), list: detectEngines({ ...process.env, ...this.opts.env?.() }) };
    return this.enginesCache.list;
  }

  now(): number {
    return (this.opts.now ?? Date.now)();
  }

  uptime(): number {
    return this.now() - this.started;
  }

  get sessions(): SessionsState {
    return this.state;
  }

  connect(conn: Connection): ConnectionHandler {
    const h = new ConnectionHandler(this, conn);
    this.connections.add(h);
    return h;
  }

  /** Store an event, fold it into the projection and broadcast it. */
  emit(e: RadEvent): StoredEvent {
    const stored = this.opts.store.append(e);
    this.state = applyEvent(this.state, stored);
    this.agentsState = applyAgentEvent(this.agentsState, stored);
    for (const c of this.connections) c.notifyEvent(stored);
    return stored;
  }

  kit(): Kit {
    if (this.kitCache) return this.kitCache;
    const dir = this.opts.kitDir ?? defaultKitDir();
    const r = loadKit(dir);
    if (!r.ok)
      throw new RpcFailure(RpcErrorCode.FailedPrecondition, `el kit de ${dir} no es válido`, r.problems);
    return (this.kitCache = r.kit);
  }

  async doctor(dir?: string): Promise<DoctorCheck[]> {
    if (this.opts.doctor) return this.opts.doctor(dir);
    const extra: DoctorCheck[] = [];
    try {
      const k = this.kit();
      extra.push({
        id: 'kit',
        label: 'Kit de orquestación',
        required: true,
        status: 'ok',
        detail: `${Object.keys(k.stacks).length} stacks, ${Object.keys(k.workflows).length} workflows`,
      });
    } catch (e) {
      extra.push({
        id: 'kit',
        label: 'Kit de orquestación',
        required: true,
        status: 'fail',
        detail: (e as Error).message,
      });
    }
    if (dir) {
      try {
        const p = loadProject(dir, this.kit());
        extra.push({
          id: 'project',
          label: 'Proyecto (.radome/)',
          required: false,
          status: 'ok',
          detail: `${p.config.project} · ${p.config.stack.join(', ')}`,
        });
      } catch (e) {
        extra.push({
          id: 'project',
          label: 'Proyecto (.radome/)',
          required: false,
          status: 'warn',
          detail: (e as Error).message,
        });
      }
    }
    return runDoctor(probe, extra);
  }

  /** Whether the GUI plays the splash: `ui.splash` of the session's project (default on), and Python. */
  splashFor(session: Session | undefined): { enabled: boolean; python?: string; script?: string } {
    let enabled = true;
    if (session)
      try {
        enabled = loadProject(session.cwd, this.kit()).config.ui?.splash !== false;
      } catch {
        /* no project or no kit: the default */
      }
    const found = this.opts.splash?.() ?? {
      python: findPython({ ...process.env, ...this.opts.env?.() }),
      script: ((s) => (existsSync(s) ? s : undefined))(splashScript(process.env)),
    };
    return {
      enabled,
      ...(found.python ? { python: found.python } : {}),
      ...(found.script ? { script: found.script } : {}),
    };
  }

  /** A RADOME Desktop window is connected. */
  get gui(): boolean {
    return [...this.connections].some((c) => c.isDesktop);
  }

  shutdown(): void {
    this.agentManager.shutdown();
    this.hub.killAll();
    for (const c of this.connections) c.close(1001, 'daemon shutting down');
    this.opts.store.close();
  }
}

export class ConnectionHandler implements PtySubscriber {
  private authed = false;
  private closed = false;
  private readonly daemon: Daemon;
  private readonly conn: Connection;
  readonly client: { name: string } = { name: '?' };

  get isDesktop(): boolean {
    return this.authed && this.client.name === 'desktop';
  }

  constructor(daemon: Daemon, conn: Connection) {
    this.daemon = daemon;
    this.conn = conn;
  }

  async onMessage(text: string): Promise<void> {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return this.reply(null, undefined, { code: RpcErrorCode.ParseError, message: 'parse error' });
    }
    const req = RpcRequest.safeParse(raw);
    if (!req.success) {
      const id =
        typeof raw === 'object' && raw !== null && 'id' in raw
          ? ((raw as { id: unknown }).id as string | number)
          : null;
      return this.reply(id ?? null, undefined, {
        code: RpcErrorCode.InvalidRequest,
        message: 'invalid request',
      });
    }
    const { id, method, params } = req.data;
    try {
      const result = await this.dispatch(method, params);
      this.reply(id, result ?? null);
      if (method === 'daemon.shutdown') setTimeout(() => this.daemon.opts.onShutdown?.(), 20);
    } catch (e) {
      const f = toFailure(e);
      this.reply(id, undefined, {
        code: f.code,
        message: f.message,
        ...(f.data === undefined ? {} : { data: f.data }),
      });
      if (f.code === RpcErrorCode.Unauthorized) this.close(4401, 'unauthorized');
    }
  }

  onClose(): void {
    if (this.closed) return;
    this.closed = true;
    this.daemon.hub.detachAll(this);
    this.daemon.connections.delete(this);
  }

  close(code: number, reason: string): void {
    this.conn.close(code, reason);
    this.onClose();
  }

  // PtySubscriber
  ptyData(id: string, data: string): void {
    this.notify('pty.data', { id, data });
  }
  ptyExit(id: string, exitCode: number, signal?: number): void {
    this.notify('pty.exit', { id, exitCode, ...(signal ? { signal } : {}) });
  }

  notifyEvent(e: StoredEvent): void {
    if (this.authed) this.notify('rad.event', e);
  }

  private async dispatch(method: string, params: unknown): Promise<unknown> {
    if (!(method in Methods))
      throw new RpcFailure(RpcErrorCode.MethodNotFound, `method not found: ${method}`);
    const name = method as MethodName;
    const parsed = Methods[name].params.safeParse(params);
    if (!parsed.success)
      throw new RpcFailure(RpcErrorCode.InvalidParams, 'invalid params', parsed.error.issues);
    if (name !== 'daemon.hello' && !this.authed)
      throw new RpcFailure(RpcErrorCode.Unauthorized, 'call daemon.hello first');
    return this.handle(name, parsed.data as MethodParams<typeof name>);
  }

  private async handle<M extends MethodName>(name: M, params: MethodParams<M>): Promise<MethodResult<M>> {
    const d = this.daemon;
    const o = d.opts;
    // Each case narrows `p` with a cast: the schema above already validated it.
    const p = (params ?? {}) as Record<string, unknown>;
    const str = (k: string) => p[k] as string;
    const result = await (async (): Promise<unknown> => {
      switch (name) {
        case 'daemon.hello':
          if (p['token'] !== o.token) throw new RpcFailure(RpcErrorCode.Unauthorized, 'bad token');
          this.authed = true;
          this.client.name = str('client');
          return { version: o.version, pid: process.pid };
        case 'daemon.ping':
          return { pong: true, uptimeMs: d.uptime() };
        case 'daemon.status':
          return {
            version: o.version,
            pid: process.pid,
            uptimeMs: d.uptime(),
            home: o.home,
            sessions: listSessions(d.sessions).length,
            ptys: d.hub.size,
            agents: d.agentManager.running,
            clients: d.connections.size,
            gui: d.gui,
          };
        case 'daemon.shutdown':
          return null;

        case 'session.create': {
          const cwd = resolve((p['cwd'] as string | undefined) ?? o.cwd());
          if (!existsSync(cwd) || !statSync(cwd).isDirectory())
            throw new RpcFailure(RpcErrorCode.FailedPrecondition, `la carpeta ${cwd} no existe`);
          const e = d.emit(
            planCreate(d.sessions, {
              name: (p['name'] as string | undefined) ?? (basename(cwd) || 'session'),
              cwd,
            }),
          );
          return findSession(d.sessions, (e as { sessionId: string }).sessionId);
        }
        case 'session.list':
          return {
            sessions: listSessions(d.sessions, p['all'] === true),
            focused: d.sessions.focused ?? null,
          };
        case 'session.get':
          return findSession(d.sessions, str('id'));
        case 'session.rename':
          return this.sessionAfter(d.emit(planRename(d.sessions, str('id'), str('name'))));
        case 'session.close': {
          const event = planClose(d.sessions, str('id'));
          d.hub.killSession((event as { sessionId: string }).sessionId);
          return this.sessionAfter(d.emit(event));
        }
        case 'session.focus':
          return this.sessionAfter(d.emit(planFocus(d.sessions, str('id'))));
        case 'view.open': {
          const session = targetSession(d.sessions, p['sessionId'] as string | undefined);
          const e = d.emit(
            planOpenView(session, {
              kind: p['kind'] as ViewKind | undefined,
              command: p['command'] as string[] | undefined,
              title: p['title'] as string | undefined,
            }),
          ) as { viewId: string };
          const after = findSession(d.sessions, session.id);
          return { session: after, view: after.views.find((v) => v.id === e.viewId) };
        }
        case 'view.close': {
          const session = targetSession(d.sessions, str('sessionId'));
          const event = planCloseView(session, str('viewId'));
          d.hub.killView(session.id, str('viewId'));
          return this.sessionAfter(d.emit(event));
        }
        case 'view.focus': {
          const session = targetSession(d.sessions, str('sessionId'));
          return this.sessionAfter(d.emit(planFocusView(session, str('viewId'))));
        }
        case 'ui.splash': {
          const id = (p['sessionId'] as string | undefined) ?? d.sessions.focused;
          const s = d.splashFor(id ? findSession(d.sessions, id) : undefined);
          return { enabled: s.enabled, animated: s.enabled && !!s.python && !!s.script };
        }
        case 'events.list':
          return {
            events: o.store.list(
              (p['since'] as number | undefined) ?? 0,
              (p['limit'] as number | undefined) ?? 1000,
            ),
          };

        case 'pty.spawn': {
          const sessionId = p['sessionId'] as string | undefined;
          const session = sessionId ? findSession(d.sessions, sessionId) : undefined;
          if (session?.state === 'closed')
            throw new RpcFailure(RpcErrorCode.FailedPrecondition, `la sesión «${session.name}» está cerrada`);
          const viewId = p['viewId'] as string | undefined;
          const view = viewId ? session?.views.find((v) => v.id === viewId) : undefined;
          if (viewId && !view)
            throw new RpcFailure(RpcErrorCode.NotFound, `la sesión no tiene la vista «${viewId}»`);
          const def = o.shell();
          const shell = (p['shell'] as string | undefined) ?? def.shell;
          let args = p['shell'] ? [] : def.args;
          let splashed: boolean | undefined;
          if (!p['shell'] && view?.command) args = [...def.args, '-Command', psCommand(view.command)];
          else if (p['splash']) {
            const s = d.splashFor(session);
            splashed = !p['shell'] && s.enabled && !!s.python && !!s.script;
            if (splashed) args = [...def.args, ...splashArgs(s.python!, s.script!)];
          }
          let env: Record<string, string> = {
            ...(o.env?.() ?? {}),
            RADOME: '1',
            TERM: 'xterm-256color',
            COLORTERM: 'truecolor',
          };
          if (o.binDir) env = withPath(env, o.binDir);
          if (session) env['RADOME_SESSION'] = session.id;
          const info = d.hub.spawn(
            o.ptyFactory,
            {
              shell,
              args,
              cols: p['cols'] as number,
              rows: p['rows'] as number,
              cwd: (p['cwd'] as string | undefined) ?? session?.cwd ?? o.cwd(),
              env,
            },
            { shell, sessionId: session?.id, viewId: view?.id },
            this,
          );
          return {
            id: info.id,
            shell: info.shell,
            pid: info.pid,
            ...(splashed === undefined ? {} : { splash: splashed }),
          };
        }
        case 'pty.list':
          return { ptys: d.hub.list(p['sessionId'] as string | undefined) };
        case 'pty.attach':
          return d.hub.attach(str('id'), this);
        case 'pty.detach':
          d.hub.detach(str('id'), this);
          return null;
        case 'pty.write':
          d.hub.write(str('id'), str('data'));
          return null;
        case 'pty.resize':
          d.hub.resize(str('id'), p['cols'] as number, p['rows'] as number);
          return null;
        case 'pty.kill':
          d.hub.kill(str('id'));
          return null;

        case 'project.init':
          return initProject(str('dir'), d.kit(), {
            stack: p['stack'] as string[] | undefined,
            engine: p['engine'] as never,
            project: p['project'] as string | undefined,
            force: p['force'] as boolean | undefined,
          });
        case 'project.config': {
          const r = loadProject(str('dir'), d.kit());
          return { path: r.path, config: r.config, composed: r.composed };
        }
        case 'project.configSet': {
          const r = setConfigValue(str('dir'), d.kit(), str('key'), str('value'));
          return { path: r.path, config: r.config };
        }
        case 'engine.list': {
          const dir = p['dir'] as string | undefined;
          let config: RadomeConfig | undefined;
          if (dir)
            try {
              config = loadProject(dir, d.kit()).config;
            } catch {
              /* no project: defaults */
            }
          return {
            engines: await d.engines(true),
            limits: [...d.agents.limits.values()],
            default: config?.engines?.default ?? 'claude',
            roles: config?.engines?.roles ?? {},
          };
        }
        case 'engine.use': {
          const role = p['role'] as string | undefined;
          const model = p['model'] as string | undefined;
          const r = role
            ? setConfigValue(
                str('dir'),
                d.kit(),
                `engines.roles.${role}`,
                JSON.stringify({ engine: str('engine'), ...(model ? { model } : {}) }),
              )
            : setConfigValue(str('dir'), d.kit(), 'engines.default', str('engine'));
          return { path: r.path, config: r.config };
        }

        case 'agent.ask': {
          const session = this.sessionFor(
            p['sessionId'] as string | undefined,
            p['cwd'] as string | undefined,
          );
          const cwd = resolve((p['cwd'] as string | undefined) ?? session.cwd);
          let config: RadomeConfig | undefined;
          try {
            config = loadProject(cwd, d.kit()).config;
          } catch {
            /* no .radome/: engine defaults */
          }
          return d.agentManager.ask({
            prompt: str('prompt'),
            role: (p['role'] as Role | undefined) ?? 'orchestrator',
            sessionId: session.id,
            cwd,
            config,
            engine: p['engine'] as Engine | undefined,
            model: p['model'] as string | undefined,
            write: p['write'] === true,
          });
        }
        case 'agent.list':
          return {
            agents: listAgents(d.agents, {
              ...(p['sessionId'] ? { sessionId: str('sessionId') } : {}),
              all: p['all'] === true,
            }),
          };
        case 'agent.get':
          return findAgent(d.agents, str('id'));
        case 'agent.pause':
          return d.agentManager.pause(str('id'));
        case 'agent.resume':
          return d.agentManager.resume(str('id'), p['prompt'] as string | undefined);
        case 'agent.stop':
          return d.agentManager.stop(str('id'));
        case 'agent.reassign':
          return d.agentManager.reassign(str('id'), p['engine'] as Engine, p['model'] as string | undefined);

        case 'doctor.run':
          return { checks: await d.doctor(p['dir'] as string | undefined) };
      }
    })();
    return result as MethodResult<M>;
  }

  /** Where `rad ask` runs: the given session, the one for that folder, the focused one, or a new one. */
  private sessionFor(id: string | undefined, cwd: string | undefined) {
    const d = this.daemon;
    if (id) {
      const s = findSession(d.sessions, id);
      if (s.state !== 'open')
        throw new RpcFailure(RpcErrorCode.FailedPrecondition, `la sesión «${s.name}» está cerrada`);
      return s;
    }
    const open = listSessions(d.sessions);
    const dir = cwd ? resolve(cwd).toLowerCase() : undefined;
    const match =
      (dir && open.find((s) => s.cwd.toLowerCase() === dir)) ||
      (!dir ? (open.find((s) => s.id === d.sessions.focused) ?? open[0]) : undefined);
    if (match) return match;
    const folder = resolve(cwd ?? d.opts.cwd());
    const e = d.emit(planCreate(d.sessions, { name: basename(folder) || 'session', cwd: folder }));
    return findSession(d.sessions, (e as { sessionId: string }).sessionId);
  }

  private sessionAfter(e: StoredEvent) {
    return findSession(this.daemon.sessions, (e as { sessionId: string }).sessionId);
  }

  private notify<N extends NotificationName>(method: N, params: NotificationParams<N>) {
    if (!this.closed) this.conn.send(JSON.stringify({ jsonrpc: '2.0', method, params }));
  }

  private reply(id: string | number | null, result: unknown, error?: RpcError) {
    if (this.closed) return;
    this.conn.send(JSON.stringify(error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result }));
  }
}
