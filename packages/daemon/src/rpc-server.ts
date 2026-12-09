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
  findSession,
  listSessions,
  planClose,
  planCreate,
  planFocus,
  planRename,
  replay,
  type SessionsState,
} from '@radome/core';
import {
  Methods,
  RpcErrorCode,
  RpcRequest,
  type DoctorCheck,
  type MethodName,
  type MethodParams,
  type MethodResult,
  type NotificationName,
  type NotificationParams,
  type RadEvent,
  type RpcError,
  type StoredEvent,
} from '@radome/protocol';
import { probe, runDoctor } from './doctor.ts';
import type { EventStore } from './event-store.ts';
import { PtyHub, PtyNotFound, type HubOptions, type PtyFactory, type PtySubscriber } from './pty-hub.ts';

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
  private state: SessionsState;
  private readonly started: number;
  private kitCache: Kit | undefined;

  constructor(opts: DaemonOptions) {
    this.opts = opts;
    this.hub = new PtyHub(opts.hub);
    this.state = replay(opts.store.list());
    this.started = this.now();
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

  shutdown(): void {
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
            clients: d.connections.size,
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
          const def = o.shell();
          const shell = (p['shell'] as string | undefined) ?? def.shell;
          const env: Record<string, string> = {
            ...(o.env?.() ?? {}),
            RADOME: '1',
            TERM: 'xterm-256color',
            COLORTERM: 'truecolor',
          };
          if (session) env['RADOME_SESSION'] = session.id;
          const info = d.hub.spawn(
            o.ptyFactory,
            {
              shell,
              args: p['shell'] ? [] : def.args,
              cols: p['cols'] as number,
              rows: p['rows'] as number,
              cwd: (p['cwd'] as string | undefined) ?? session?.cwd ?? o.cwd(),
              env,
            },
            { shell, sessionId: session?.id },
            this,
          );
          return { id: info.id, shell: info.shell, pid: info.pid };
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
        case 'doctor.run':
          return { checks: await d.doctor(p['dir'] as string | undefined) };
      }
    })();
    return result as MethodResult<M>;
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
