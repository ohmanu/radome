import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { cpus, homedir, release, totalmem } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  ProjectError,
  composeStacks,
  defaultKitDir,
  initProject,
  loadKit,
  loadProject,
  readLock,
  roleSkills,
  setConfigValue,
  SkillsError,
  type Kit,
} from '@radome/config';
import {
  SessionError,
  applyGraphEvent,
  applyUsageEvent,
  drawGraph,
  emptyGraphLog,
  applyEvent,
  usageOf,
  type UsageLog,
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
  applyFlowEvent,
  replayFlows,
  type FlowsState,
  listAgents,
  replayAgents,
  type AgentsState,
} from '@radome/core';
import { DocsError, listDocs, readAsset, readDoc } from './docs.ts';
import {
  Methods,
  RpcErrorCode,
  RpcRequest,
  type AgentRun,
  type DiagnosticBundle,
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
  type StepWorkflowFile,
  type TaskFilter,
  type TaskType,
  type StoredEvent,
  type ViewKind,
} from '@radome/protocol';
import { detectEngines, processLauncher, type Launcher } from '@radome/providers';
import { estimateTokens, mayCall, redactText, REDACTION_RULES, scrubEvent, type Caller } from '@radome/core';
import { hitCost, MemoryError, type Embedder, type Git, type Knowledge } from '@radome/knowledge';
import { ForgeError, GitError, type Exec } from '@radome/git';
import { AgentManager, EngineUnavailable } from './agents.ts';
import { WorkError, WorkService } from './work.ts';
import { FlowService } from './flows.ts';
import { Scheduler } from './scheduler.ts';
import { ReflectService } from './reflect.ts';
import { SkillsService } from './skills.ts';
import type { ShellRun } from './verify.ts';
import { ANSWER_BUDGET, mcpEntry, MemoryHub, NoProject, roleTools } from './memory.ts';
import { probe, runDoctor } from './doctor.ts';
import type { EventStore } from './event-store.ts';
import { PtyHub, PtyNotFound, type HubOptions, type PtyFactory, type PtySubscriber } from './pty-hub.ts';
import { findPython, psCommand, splashArgs, splashScript, withPath } from './terminal.ts';
import { RpcFailure } from './errors.ts';
import { EvalService } from './evals.ts';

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
  /** How radomed ends a terminal's processes when it leaves (main.ts: the whole tree, see releaseAll). */
  endPty?: (pid: number) => void;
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
  /** Shared memory (tests: a fake embedder or `null`, no watcher, no git). */
  memory?: { embedder?: Embedder | null; watch?: boolean; git?: Git };
  /** How git, gh and glab run (tests: a fake for the forges). */
  work?: { exec?: Exec; shell?: ShellRun; verifyTimeoutMs?: number; pollMs?: number };
  /** How often rad eval looks at its agents (tests make it short). */
  evalPollMs?: number;
  /** How often sessions of removed task worktrees are looked for (default 60 s). */
  orphanCheckMs?: number;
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
  if (e instanceof SkillsError)
    return new RpcFailure(
      e.kind === 'not_found'
        ? RpcErrorCode.NotFound
        : e.kind === 'exists'
          ? RpcErrorCode.Conflict
          : e.kind === 'invalid'
            ? RpcErrorCode.InvalidParams
            : RpcErrorCode.FailedPrecondition,
      e.message,
      { kind: e.kind },
    );
  if (e instanceof AgentError)
    return new RpcFailure(
      e.kind === 'not_found' ? RpcErrorCode.NotFound : RpcErrorCode.FailedPrecondition,
      e.message,
      { kind: e.kind },
    );
  if (e instanceof EngineUnavailable) return new RpcFailure(RpcErrorCode.FailedPrecondition, e.message);
  if (e instanceof NoProject) return new RpcFailure(RpcErrorCode.FailedPrecondition, e.message);
  if (e instanceof WorkError && e.kind === 'policy')
    return new RpcFailure(RpcErrorCode.PolicyDenied, e.message, { kind: 'policy', rule: e.rule });
  if (e instanceof WorkError)
    return new RpcFailure(
      e.kind === 'not_found'
        ? RpcErrorCode.NotFound
        : e.kind === 'invalid'
          ? RpcErrorCode.InvalidParams
          : RpcErrorCode.FailedPrecondition,
      e.message,
    );
  if (e instanceof GitError)
    return new RpcFailure(
      e.kind === 'exists'
        ? RpcErrorCode.Conflict
        : e.kind === 'not_found'
          ? RpcErrorCode.NotFound
          : RpcErrorCode.FailedPrecondition,
      e.message,
    );
  if (e instanceof ForgeError)
    return new RpcFailure(
      e.kind === 'not_found' ? RpcErrorCode.NotFound : RpcErrorCode.FailedPrecondition,
      e.message,
      {
        kind: e.kind,
      },
    );
  if (e instanceof DocsError)
    return new RpcFailure(
      e.kind === 'not_found' ? RpcErrorCode.NotFound : RpcErrorCode.InvalidParams,
      e.message,
    );
  if (e instanceof MemoryError)
    return new RpcFailure(
      e.kind === 'not_found' ? RpcErrorCode.NotFound : RpcErrorCode.InvalidParams,
      e.message,
    );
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
  readonly memory: MemoryHub;
  readonly work: WorkService;
  private state: SessionsState;
  private agentsState: AgentsState;
  /** For the agents graph and the memory's usage marks: folded, so asking never reads the log. */
  readonly graphLog = emptyGraphLog();
  readonly usageLog: UsageLog = new Map();
  private readonly started: number;
  private flowsState: FlowsState;
  readonly flows: FlowService;
  readonly scheduler: Scheduler;
  readonly skills: SkillsService;
  readonly reflect: ReflectService;
  readonly evals: EvalService;
  private kitCache: Kit | undefined;
  private enginesCache: { at: number; list: Promise<EngineInfo[]> } | undefined;

  constructor(opts: DaemonOptions) {
    this.opts = opts;
    this.hub = new PtyHub(opts.hub);
    const events = opts.store.list();
    this.state = replay(events);
    this.agentsState = replayAgents(events);
    this.flowsState = replayFlows(events);
    for (const e of events) this.foldLogs(e);
    this.started = this.now();
    this.memory = new MemoryHub({
      home: opts.home,
      emit: (e) => this.emit(e),
      config: (root) => this.projectConfig(root),
      embedder: opts.memory?.embedder,
      watch: opts.memory?.watch,
      git: opts.memory?.git,
      now: () => this.now(),
    });
    this.agentManager = new AgentManager({
      emit: (e) => this.emit(e),
      agents: () => this.agentsState,
      home: opts.home,
      env: () => opts.env?.() ?? {},
      launcher: opts.launcher ?? processLauncher(),
      engines: () => this.engines(),
      compactAt: () => {
        try {
          return this.kit().policy?.execution.compact_at_context_pct;
        } catch {
          return undefined;
        }
      },
      remember: async (a, summary) => {
        const k = await this.memory.get(this.memory.rootFor(a.cwd));
        const fact = k.remember({
          text: `Resumen de ${a.id} al compactar su contexto:\n${summary}`,
          evidence: 'rad compact',
          sessionId: a.sessionId,
          agentRunId: a.id,
          scope: 'session',
        });
        this.emit({ type: 'memory.fact', root: k.root, action: 'remembered', fact });
        return fact.id;
      },
      credential: (id) => this.credential(id),
      revoke: (id) => this.revoke(id),
      roleGoal: (role: Role) => {
        try {
          return this.kit().roles?.roles[role]?.goal;
        } catch {
          return undefined;
        }
      },
      roleSkills: (a) => {
        try {
          const root = this.memory.rootFor(a.cwd);
          const kit = this.kit();
          const { composed } = loadProject(root, kit);
          return roleSkills(kit.roles, readLock(root), a.role, {
            root,
            hasUi: composed.hasUi,
            exists: (path) => existsSync(join(root, path)),
          }).map(({ name, path }) => ({ name, path }));
        } catch {
          return [];
        }
      },
      memory: async (a) => {
        const root = this.memory.rootFor(a.cwd);
        const k = await this.memory.get(root);
        let roles;
        try {
          roles = this.kit().roles;
        } catch {
          roles = undefined;
        }
        const tools = roleTools(roles, a.role);
        return {
          map: k.map().text,
          mcp: {
            name: 'radome-memory',
            command: process.execPath,
            args: [
              mcpEntry(),
              '--home',
              opts.home,
              '--agent',
              a.id,
              '--credential',
              this.credential(a.id),
              '--session',
              a.sessionId,
              '--dir',
              root,
              '--tools',
              tools.join(','),
            ],
            tools,
          },
        };
      },
    });
    this.agentManager.recover();
    this.work = new WorkService({
      emit: (e) => this.emit(e),
      config: (root) => this.projectConfig(root),
      mrWorkflow: () => {
        const wf = this.kit().workflows['mr-validate'];
        if (!wf || !('steps' in wf))
          throw new RpcFailure(RpcErrorCode.FailedPrecondition, 'el kit no tiene el workflow mr-validate');
        return wf as StepWorkflowFile;
      },
      environment: () => {
        try {
          return this.kit().policy?.execution.environment ?? 'isolated-test';
        } catch {
          return 'isolated-test';
        }
      },
      sessionIn: (cwd, name) => this.sessionIn(cwd, name),
      ask: (a) =>
        this.ask({ ...a, sessionId: a.sessionId ?? this.sessionIn(a.cwd, basename(a.cwd) || 'tarea') }),
      exec: opts.work?.exec,
      stacks: (ids) => composeStacks(this.kit(), ids),
      policy: () => {
        try {
          return this.kit().policy;
        } catch {
          return undefined; // no kit: every rule applies
        }
      },
      shell: opts.work?.shell,
      verifyTimeoutMs: opts.work?.verifyTimeoutMs,
    });
    this.flows = new FlowService(
      {
        emit: (e) => this.emit(e),
        flows: () => this.flowsState,
        events: (types) => this.opts.store.ofTypes(types),
        workflow: (name) => {
          const wf = this.kit().workflows[name];
          return wf && 'states' in wf ? wf : undefined;
        },
        workflowNames: () =>
          Object.values(this.kit().workflows)
            .filter((w) => 'states' in w)
            .map((w) => w.name),
        config: (root) => this.projectConfig(root),
        policy: () => {
          try {
            return this.kit().policy;
          } catch {
            return undefined;
          }
        },
        environment: () => {
          try {
            return this.kit().policy?.execution.environment ?? 'isolated-test';
          } catch {
            return 'isolated-test';
          }
        },
        job: (run) => (this.scheduler as Scheduler | undefined)?.job(run),
      },
      this.work,
    );
    this.skills = new SkillsService({
      kit: () => this.kit(),
      kitDir: () => this.opts.kitDir ?? defaultKitDir(),
      policy: () => {
        try {
          return this.kit().policy;
        } catch {
          return undefined;
        }
      },
      home: opts.home,
      version: opts.version,
      exec: opts.work?.exec,
    });
    this.reflect = new ReflectService(
      { events: () => this.opts.store.list(), kit: () => this.kit(), now: () => this.now() },
      this.work,
      this.skills,
    );
    this.scheduler = new Scheduler(
      {
        flows: () => this.flowsState,
        agents: () => this.agentsState,
        policy: () => {
          try {
            return this.kit().policy;
          } catch {
            return undefined;
          }
        },
        engines: () => this.engines(),
        stopAgent: (id) => {
          try {
            this.agentManager.stop(id);
          } catch {
            /* already finished */
          }
        },
        reassign: (id, engine) => this.agentManager.reassign(id, engine),
        now: () => this.now(),
        pollMs: opts.work?.pollMs,
      },
      this.flows,
      this.work,
    );
    this.evals = new EvalService({
      kit: () => this.kit(),
      kitDir: () => this.opts.kitDir ?? defaultKitDir(),
      home: opts.home,
      now: () => this.now(),
      openSession: (name, cwd) => {
        const e = this.emit(planCreate(this.state, { name, cwd })) as { sessionId: string };
        return e.sessionId;
      },
      closeSession: (id) => {
        try {
          const event = planClose(this.state, id);
          this.hub.killSession(id);
          this.emit(event);
        } catch {
          // already closed by the person
        }
      },
      ask: (a) => this.ask(a),
      agent: (id) => this.agentsState.agents.get(id),
      stopAgent: (id) => {
        try {
          this.agentManager.stop(id);
        } catch {
          // already finished
        }
      },
      pollMs: opts.evalPollMs,
    });
    // Auto runs left by a previous radomed pick up where they were.
    this.scheduler.kick();
    this.closeOrphanSessions();
    this.orphanTimer = setInterval(() => this.closeOrphanSessions(), opts.orphanCheckMs ?? 60_000);
    this.orphanTimer.unref?.();
  }

  private readonly orphanTimer: ReturnType<typeof setInterval>;

  /**
   * Sessions of a task worktree (`.radome/worktrees/…`) whose folder is gone: the worktree was
   * removed with its branch, and no terminal can open there again. They close on their own, and
   * their index of memory with them. Sessions anywhere else are the person's to close.
   */
  closeOrphanSessions(): string[] {
    const gone = listSessions(this.state).filter(
      (x) => /[\\/]\.radome[\\/]worktrees[\\/]/i.test(x.cwd) && !existsSync(x.cwd),
    );
    for (const x of gone) {
      this.hub.killSession(x.id);
      this.emit(planClose(this.state, x.id));
    }
    if (gone.length) this.memory.releaseUnused(listSessions(this.state).map((x) => x.cwd));
    return gone.map((x) => x.id);
  }

  /** An open session in `cwd` (focused), or a new one with a free name. */
  sessionIn(cwd: string, name: string): string {
    const dir = resolve(cwd).toLowerCase();
    const open = listSessions(this.state).find((s) => resolve(s.cwd).toLowerCase() === dir);
    if (open) {
      this.emit(planFocus(this.state, open.id));
      return open.id;
    }
    const taken = new Set(listSessions(this.state).map((s) => s.name.toLowerCase()));
    let free = name.trim().slice(0, 64);
    for (let i = 2; taken.has(free.toLowerCase()); i++) free = `${name.trim().slice(0, 60)} ${i}`;
    const e = this.emit(planCreate(this.state, { name: free, cwd: resolve(cwd) })) as { sessionId: string };
    this.emit(planFocus(this.state, e.sessionId));
    return e.sessionId;
  }

  /** `rad ask` and the agents RADOME starts itself (analysis, review). */
  ask(a: {
    prompt: string;
    role: Role;
    sessionId: string;
    cwd: string;
    engine?: Engine | undefined;
    model?: string | undefined;
    write: boolean;
  }) {
    let config: RadomeConfig | undefined;
    try {
      config = loadProject(a.cwd, this.kit()).config;
    } catch {
      /* no .radome/: engine defaults */
    }
    if (a.write)
      this.work.guard({
        kind: 'agent_write',
        role: a.role,
        autonomy: config?.autonomy ?? this.kit().policy?.autonomy.default ?? 'L1',
      });
    return this.agentManager.ask({ ...a, config });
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
    this.flowsState = applyFlowEvent(this.flowsState, stored);
    this.foldLogs(stored);
    // The work service is built after the first events (session recovery) can be emitted.
    (this.work as WorkService | undefined)?.onEvent(stored);
    (this.scheduler as Scheduler | undefined)?.onEvent(stored);
    (this.evals as EvalService | undefined)?.onEvent(stored);
    for (const c of this.connections) c.notifyEvent(stored);
    return stored;
  }

  private foldLogs(e: StoredEvent): void {
    applyGraphEvent(this.graphLog, e);
    applyUsageEvent(this.usageLog, e);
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

  /** The project's configuration, if it has a valid `.radome/radome.yaml`. */
  projectConfig(root: string): RadomeConfig | undefined {
    try {
      return loadProject(root, this.kit()).config;
    } catch {
      return undefined;
    }
  }

  /** A RADOME Desktop window is connected. */
  get gui(): boolean {
    return [...this.connections].some((c) => c.isDesktop);
  }

  /** rad flow stop: the agent working the run stops too. */
  /** Credentials of running agents: credential → agent run, and back. */
  private readonly credentials = new Map<string, string>();
  private readonly credentialOf = new Map<string, string>();

  credential(agentRunId: string): string {
    let c = this.credentialOf.get(agentRunId);
    if (!c) {
      c = randomBytes(24).toString('base64url');
      this.credentials.set(c, agentRunId);
      this.credentialOf.set(agentRunId, c);
    }
    return c;
  }

  revoke(agentRunId: string): void {
    const c = this.credentialOf.get(agentRunId);
    if (c) this.credentials.delete(c);
    this.credentialOf.delete(agentRunId);
  }

  /** Who a `daemon.hello` token belongs to, if anyone. */
  callerFor(token: string): Caller | undefined {
    if (token === this.opts.token) return { kind: 'person' };
    const agentRunId = this.credentials.get(token);
    return agentRunId ? { kind: 'agent', agentRunId } : undefined;
  }

  agentManagerStop(id: string): void {
    this.agentManager.stop(id);
  }

  shutdown(): void {
    clearInterval(this.orphanTimer);
    this.scheduler.stop();
    this.agentManager.shutdown();
    this.memory.close();
    if (this.opts.endPty) this.hub.releaseAll(this.opts.endPty);
    else this.hub.killAll();
    for (const c of this.connections) c.close(1001, 'daemon shutting down');
    this.opts.store.close();
  }
}

export class ConnectionHandler implements PtySubscriber {
  private authed = false;
  /** Set by `daemon.hello`: a person, or the agent whose credential it showed. */
  caller: Caller = { kind: 'person' };
  private closed = false;
  private readonly daemon: Daemon;
  private readonly conn: Connection;
  readonly client: { name: string } = { name: '?' };

  get isDesktop(): boolean {
    return this.authed && this.caller.kind === 'person' && this.client.name === 'desktop';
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
    if (name !== 'daemon.hello' && !this.authed)
      throw new RpcFailure(RpcErrorCode.Unauthorized, 'call daemon.hello first');
    // Who asks comes before what is asked.
    const c = this.caller;
    if (c.kind === 'agent' && !mayCall(c, name)) {
      const reason = `${name}: solo una persona puede hacerlo, no un agente (${c.agentRunId})`;
      this.daemon.emit({ type: 'policy.denied', action: name, rule: 'person_only', reason });
      throw new RpcFailure(RpcErrorCode.PolicyDenied, reason, { kind: 'policy', rule: 'person_only' });
    }
    const parsed = Methods[name].params.safeParse(params);
    if (!parsed.success)
      throw new RpcFailure(RpcErrorCode.InvalidParams, 'invalid params', parsed.error.issues);
    if (c.kind === 'agent') {
      // An agent is who its credential says, whatever it puts in the call (MemoryScope is
      // the only place a caller names an agent).
      if (name.startsWith('memory.'))
        return this.handle(name, {
          ...(parsed.data as object | undefined),
          agentRunId: c.agentRunId,
        } as MethodParams<typeof name>);
    }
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
        case 'daemon.hello': {
          const caller = d.callerFor(str('token'));
          if (!caller) throw new RpcFailure(RpcErrorCode.Unauthorized, 'bad token');
          this.authed = true;
          this.caller = caller;
          this.client.name = str('client');
          return { version: o.version, pid: process.pid, caller };
        }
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
          d.closeOrphanSessions();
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
          const after = this.sessionAfter(d.emit(event));
          // A task's session closing frees its worktree's index, so the worktree can be removed.
          d.memory.releaseUnused(listSessions(d.sessions, false).map((x) => x.cwd));
          return after;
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
          if (p['mode'])
            d.emit({ type: 'view.mode', sessionId: session.id, viewId: e.viewId, mode: p['mode'] as string });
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
        case 'agents.graph':
          return drawGraph(d.graphLog, {
            sessionId: p['all'] ? undefined : ((p['sessionId'] as string | undefined) ?? d.sessions.focused),
          });
        case 'docs.list': {
          const root = this.memoryDir(p);
          return { root, docs: listDocs(root) };
        }
        case 'docs.read':
          return readDoc(this.memoryDir(p), str('path'));
        case 'docs.asset':
          return readAsset(this.memoryDir(p), str('path'));
        case 'docs.open': {
          const session = targetSession(d.sessions, p['sessionId'] as string | undefined);
          // Check the document before opening anything: a wrong path is the person's to fix.
          const path = p['path'] ? readDoc(session.cwd, p['path'] as string).path : undefined;
          const e = d.emit(planOpenView(session, { kind: 'docs' })) as { viewId: string };
          if (path) d.emit({ type: 'doc.opened', sessionId: session.id, path });
          const after = findSession(d.sessions, session.id);
          return {
            session: after,
            view: after.views.find((v) => v.id === e.viewId),
            ...(path ? { path } : {}),
          };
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
          // RADOME's terminals (xterm.js) show inline images: the splash sizes its logo with this.
          if (p['cellRatio']) env['RADOME_CELL_RATIO'] = (p['cellRatio'] as number).toFixed(3);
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
          return d.ask({
            prompt: str('prompt'),
            role: (p['role'] as Role | undefined) ?? 'orchestrator',
            sessionId: session.id,
            cwd,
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
              ...(p['ids'] ? { ids: p['ids'] as string[] } : {}),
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
        case 'agent.compact': {
          const id = p['id'] as string | undefined;
          if (id) return d.agentManager.compact(id);
          const sessionId = p['sessionId'] as string | undefined;
          const pct = (a: AgentRun) => (a.context ? a.context.usedTokens / a.context.windowTokens : 0);
          const fullest = listAgents(d.agents, sessionId ? { sessionId } : {})
            .filter((a) => a.state !== 'compacting' && a.context)
            .sort((a, b) => pct(b) - pct(a))[0];
          if (!fullest)
            throw new RpcFailure(
              RpcErrorCode.FailedPrecondition,
              'no hay agentes con contexto que compactar en esta sesión (rad agents)',
            );
          return d.agentManager.compact(fullest.id);
        }
        case 'agent.reassign':
          return d.agentManager.reassign(str('id'), p['engine'] as Engine, p['model'] as string | undefined);

        case 'memory.search': {
          const m = await this.memoryScope(p);
          const query = str('query');
          const left = m.left;
          if (left !== undefined && left <= 0) {
            m.record({ tool: 'search', query, hits: [], tokens: 0, ms: 0 });
            return { hits: [], mode: 'lexical', tokens: 0, cut: 0, budgetLeft: 0, ms: 0 };
          }
          const r = await m.k.search(query, {
            k: p['k'] as number | undefined,
            scope: p['scope'] as string | undefined,
            kind: p['kind'] as 'doc' | 'symbol' | 'file' | undefined,
            budget: left === undefined ? undefined : Math.min(ANSWER_BUDGET.search, left),
          });
          m.record({
            tool: 'search',
            query,
            hits: r.hits.map((h) => ({ path: h.path, anchor: h.anchor, tokens: h.tokens })),
            tokens: r.tokens,
            ms: r.ms,
          });
          return { ...r, ...(left === undefined ? {} : { budgetLeft: left - r.tokens }) };
        }
        case 'memory.read': {
          const m = await this.memoryScope(p);
          if (m.left !== undefined && m.left <= 0)
            throw new RpcFailure(
              RpcErrorCode.FailedPrecondition,
              'presupuesto de memoria agotado: trabaja con lo que ya tienes o pide que se amplíe memory.budget',
            );
          const asked = p['maxTokens'] as number | undefined;
          const max =
            m.left === undefined ? asked : Math.min(asked ?? ANSWER_BUDGET.read, ANSWER_BUDGET.read, m.left);
          const t = performance.now();
          const section = m.k.read(str('ref'), max);
          const tokens = estimateTokens(section.body);
          m.record({
            tool: 'read_section',
            query: section.ref,
            hits: [{ path: section.path, anchor: section.anchor, tokens }],
            tokens,
            ms: performance.now() - t,
          });
          return { section, ...(m.left === undefined ? {} : { budgetLeft: m.left - tokens }) };
        }
        case 'memory.related': {
          const m = await this.memoryScope(p);
          const t = performance.now();
          const hits = m.k.related(str('ref'));
          const tokens = hits.reduce((n, h) => n + hitCost(h), 0);
          m.record({
            tool: 'related',
            query: str('ref'),
            hits: hits.map((h) => ({ path: h.path, anchor: h.anchor, tokens: h.tokens })),
            tokens,
            ms: performance.now() - t,
          });
          return { hits, tokens };
        }
        case 'memory.remember': {
          const m = await this.memoryScope(p);
          const tools = p['tools'] as string[] | undefined;
          if (tools && !tools.includes('remember'))
            throw new RpcFailure(
              RpcErrorCode.FailedPrecondition,
              'este rol no puede guardar hechos en la memoria',
            );
          const fact = m.k.remember({
            text: str('fact'),
            evidence: p['evidence'] as string | undefined,
            sessionId: m.sessionId,
            agentRunId: m.agent?.id,
            // Agents remember into the session; only a person writes straight into the project.
            scope: m.agent ? 'session' : (p['scope'] as 'session' | 'project' | undefined),
            ttlDays: (p['ttlDays'] as number | undefined) ?? d.projectConfig(m.k.root)?.memory?.fact_ttl_days,
          });
          d.emit({ type: 'memory.fact', root: m.k.root, action: 'remembered', fact });
          return fact;
        }
        case 'memory.recall': {
          const m = await this.memoryScope(p);
          const t = performance.now();
          const facts = m.k.recall({
            topic: p['topic'] as string | undefined,
            sessionId: m.sessionId,
            limit: p['limit'] as number | undefined,
          });
          const tokens = facts.reduce(
            (n, f) => n + estimateTokens(`${f.id} ${f.text} ${f.evidence ?? ''}`) + 8,
            0,
          );
          // Listing the facts is looking, not asking: only an agent's or a topic's recall is a query.
          // (The MEMORY view refreshes on every query: logging its own listing looped every 400 ms.)
          if (m.agent || p['topic'])
            m.record({
              tool: 'recall',
              query: (p['topic'] as string | undefined) ?? '',
              hits: [],
              tokens,
              ms: performance.now() - t,
            });
          return { facts, tokens };
        }
        case 'memory.forget':
        case 'memory.promote': {
          const m = await this.memoryScope(p);
          if (m.agent)
            throw new RpcFailure(
              RpcErrorCode.FailedPrecondition,
              'solo una persona puede olvidar o aprobar hechos',
            );
          const forget = name === 'memory.forget';
          const fact = forget ? m.k.forget(str('id')) : m.k.promote(str('id'));
          d.emit({ type: 'memory.fact', root: m.k.root, action: forget ? 'forgotten' : 'promoted', fact });
          return fact;
        }
        case 'memory.edit': {
          const m = await this.memoryScope(p);
          if (m.agent)
            throw new RpcFailure(RpcErrorCode.FailedPrecondition, 'solo una persona puede editar hechos');
          const fact = m.k.editFact(str('id'), {
            text: str('fact'),
            evidence: p['evidence'] as string | undefined,
          });
          d.emit({ type: 'memory.fact', root: m.k.root, action: 'edited', fact });
          return fact;
        }
        case 'memory.outline':
          return (await this.memoryScope(p)).k.outline(p['path'] as string | undefined);
        case 'memory.graph': {
          const m = await this.memoryScope(p);
          const n = m.k.neighbours(str('ref'));
          const refs = new Set([n.center.ref, ...n.links.map((l) => l.hit.ref)]);
          const usage = usageOf(d.usageLog, { root: m.k.root }).filter((u) => refs.has(u.ref));
          return { ...n, usage };
        }
        case 'memory.usage': {
          const m = await this.memoryScope(p);
          const sections = usageOf(d.usageLog, {
            root: m.k.root,
            path: p['path'] as string | undefined,
          });
          return { sections: sections.slice(0, (p['limit'] as number | undefined) ?? 50) };
        }
        case 'memory.reindex': {
          const r = await d.memory.reindexRoot(d.memory.rootFor(this.memoryDir(p)), p['full'] === true);
          return { stats: r.k.stats(), changed: r.changed, ms: Math.round(r.ms) };
        }
        case 'memory.stats':
          return (await this.memoryScope(p)).k.stats();
        case 'memory.map':
          return (await this.memoryScope(p)).k.map();

        case 'git.head':
          return d.work.head(this.memoryDir(p));
        case 'git.status':
          return d.work.status(this.memoryDir(p));
        case 'git.branches':
          return d.work.branches(this.memoryDir(p), p['remote'] !== false);
        case 'git.graph':
          return d.work.graph(
            this.memoryDir(p),
            (p['limit'] as number | undefined) ?? 300,
            p['all'] !== false,
          );
        case 'task.list':
          return d.work.listTasks(
            this.memoryDir(p),
            (p['filter'] as TaskFilter | undefined) ?? {},
            (p['limit'] as number | undefined) ?? 50,
          );
        case 'task.show':
          return d.work.showTask(this.memoryDir(p), str('ref'));
        case 'task.new':
          return d.work.newTask(this.memoryDir(p), {
            title: str('title'),
            ...(p['body'] ? { body: str('body') } : {}),
            ...(p['type'] ? { type: p['type'] as TaskType } : {}),
            ...(p['labels'] ? { labels: p['labels'] as string[] } : {}),
          });
        case 'task.pick': {
          const session = targetSession(d.sessions, p['sessionId'] as string | undefined);
          const task = await d.work.pick(
            (p['dir'] as string | undefined) ?? session.cwd,
            str('ref'),
            session.id,
          );
          return { task, sessionId: session.id };
        }
        case 'branch.new':
          return d.work.branchNew(this.memoryDir(p), str('ref'), {
            base: p['base'] as string | undefined,
            here: p['here'] === true,
            noSession: p['noSession'] === true,
          });
        case 'task.analyze':
          return d.work.analyze(this.memoryDir(p), str('ref'), {
            sessionId: p['sessionId'] as string | undefined,
            architect: p['architect'] === true,
            engine: p['engine'] as Engine | undefined,
            model: p['model'] as string | undefined,
          });
        case 'mr.create':
          return d.work.mrCreate(this.memoryDir(p), {
            ref: p['ref'] as string | undefined,
            taskHint: this.sessionTask(p),
            base: p['base'] as string | undefined,
            title: p['title'] as string | undefined,
            draft: p['draft'] as boolean | undefined,
            confirm: p['confirm'] === true,
          });
        case 'mr.status':
          return d.work.mrStatus(this.memoryDir(p), p['number'] as number | undefined);
        case 'mr.validate':
          return d.work.mrValidate(this.memoryDir(p), p['number'] as number | undefined, this.sessionTask(p));
        case 'flow.start':
          return d.flows.start(this.memoryDir(p), {
            ref: p['ref'] as string | undefined,
            taskHint: this.sessionTask(p),
            workflow: p['workflow'] as string | undefined,
          });
        case 'flow.status':
          return d.flows.status(this.memoryDir(p), {
            ref: p['ref'] as string | undefined,
            taskHint: this.sessionTask(p),
          });
        case 'task.board':
          return d.flows.board(this.memoryDir(p));
        case 'task.timeline':
          return d.flows.timeline(this.memoryDir(p), str('ref'));
        case 'flow.list':
          return { runs: await d.flows.listIn(p['dir'] as string | undefined, p['all'] === true) };
        case 'reflect.run':
          return d.reflect.run(this.memoryDir(p), {
            days: p['days'] as number | undefined,
            min: p['min'] as number | undefined,
            apply: p['apply'] as boolean | undefined,
            ids: p['ids'] as string[] | undefined,
          });
        case 'skills.list':
          return d.skills.list(this.memoryDir(p));
        case 'skills.sync':
          return d.skills.sync(this.memoryDir(p), { force: p['force'] as boolean | undefined });
        case 'skills.add':
          return d.skills.add(this.memoryDir(p), {
            source: str('source'),
            name: p['name'] as string | undefined,
            ref: p['ref'] as string | undefined,
            path: p['path'] as string | undefined,
            include: p['include'] as string[] | undefined,
          });
        case 'skills.pin':
          return d.skills.pin(this.memoryDir(p), { pack: str('pack'), ref: p['ref'] as string | undefined });
        case 'skills.remove':
          return d.skills.remove(this.memoryDir(p), { pack: str('pack') });
        case 'flow.run': {
          const dir = this.memoryDir(p);
          const ref = p['ref'] as string | undefined;
          const taskHint = this.sessionTask(p);
          let run;
          try {
            run = await d.flows.runOf(dir, ref, taskHint);
          } catch (e) {
            if (!(e instanceof WorkError) || e.kind !== 'not_found') throw e;
            await d.flows.start(dir, { ref, taskHint, workflow: p['workflow'] as string | undefined });
            run = await d.flows.runOf(dir, ref, taskHint);
          }
          d.flows.setAuto(run, true);
          return d.flows.status(dir, { ref: run.taskId });
        }
        case 'flow.stop': {
          const dir = this.memoryDir(p);
          const run = await d.flows.runOf(dir, p['ref'] as string | undefined, this.sessionTask(p));
          const job = d.scheduler.job(run);
          d.flows.setAuto(run, false, 'detenido por una persona');
          if (job?.agentId)
            try {
              d.agentManagerStop(job.agentId);
            } catch {
              /* already finished */
            }
          return d.flows.status(dir, { ref: run.taskId });
        }
        case 'flow.advance':
          return d.flows.advance(this.memoryDir(p), {
            ref: p['ref'] as string | undefined,
            taskHint: this.sessionTask(p),
            alternative: p['alternative'] as string | undefined,
          });
        case 'flow.approve':
          return d.flows.approve(this.memoryDir(p), {
            ref: p['ref'] as string | undefined,
            taskHint: this.sessionTask(p),
            gate: p['gate'] as string | undefined,
            approved: p['approved'] === true,
            note: p['note'] as string | undefined,
          });
        case 'run.verify':
          return d.work.runVerify(this.memoryDir(p), p['ref'] as string | undefined, this.sessionTask(p));
        case 'mr.review':
          return d.work.mrReview(this.memoryDir(p), {
            number: p['number'] as number | undefined,
            sessionId: p['sessionId'] as string | undefined,
            engine: p['engine'] as Engine | undefined,
            model: p['model'] as string | undefined,
          });
        case 'mr.comment':
          return d.work.mrComment(
            this.memoryDir(p),
            p['number'] as number,
            str('body'),
            p['confirm'] === true,
          );

        case 'doctor.run':
          return { checks: await d.doctor(p['dir'] as string | undefined) };
        case 'doctor.export':
          return await this.diagnostics(p);
        case 'eval.run':
          return d.evals.start(p as NonNullable<MethodParams<'eval.run'>>);
        case 'eval.get':
          return d.evals.get(p['id'] as string | undefined);
      }
    })();
    return result as MethodResult<M>;
  }

  /** `doctor.export` (RNF-10): see DiagnosticBundle. */
  private async diagnostics(p: Record<string, unknown>): Promise<DiagnosticBundle> {
    const d = this.daemon;
    const o = d.opts;
    const home = homedir();
    const clean = (t: string) => redactText(t, { home });
    const checks = (await d.doctor(p['dir'] as string | undefined)).map((c) => ({
      ...c,
      detail: clean(c.detail),
    }));
    let memory: DiagnosticBundle['memory'];
    try {
      const st = (await this.memoryScope(p)).k.stats();
      memory = { files: st.files, sections: st.sections, embedded: st.embedded, vectors: st.vectors };
    } catch {
      memory = undefined;
    }
    const { events, total } = o.store.tail((p['events'] as number | undefined) ?? 500);
    const dropped = new Set<string>();
    const aliases = new Map<string, string>();
    const last = events.map((e) => scrubEvent(e as unknown as Record<string, unknown>, dropped, aliases));
    const byType: Record<string, number> = {};
    for (const e of last) byType[e.type] = (byType[e.type] ?? 0) + 1;
    let log: string[];
    try {
      // The aliases of the events also hide the session ids that show up in the log.
      const known = [...aliases].sort((a, b) => b[0].length - a[0].length);
      log = readFileSync(join(o.home, 'daemon.log'), 'utf8')
        .split(/\r?\n/)
        .slice(-300)
        .map((l) => known.reduce((t, [id, alias]) => t.replaceAll(id, alias), clean(l)));
    } catch {
      log = [];
    }
    return {
      format: 'radome-diagnostico/1',
      createdAt: new Date().toISOString(),
      radome: {
        version: o.version,
        uptimeMs: d.uptime(),
        sessions: listSessions(d.sessions).length,
        agentsRunning: d.agentManager.running,
        clients: d.connections.size,
        gui: d.gui,
      },
      system: {
        platform: process.platform,
        release: release(),
        arch: process.arch,
        node: process.version,
        cpus: cpus().length,
        memoryGb: Math.round(totalmem() / 2 ** 30),
      },
      checks,
      ...(memory ? { memory } : {}),
      events: { total, byType, last },
      log,
      redaction: { rules: [...REDACTION_RULES], droppedFields: [...dropped].sort() },
    };
  }

  /** The task linked to the call's session, if it names one. */
  private sessionTask(p: Record<string, unknown>): string | undefined {
    const id = p['sessionId'] as string | undefined;
    if (!id) return undefined;
    try {
      return findSession(this.daemon.sessions, id).task?.id;
    } catch {
      return undefined;
    }
  }

  /** The folder a memory, git or task call is about: `dir`, the agent's, the session's or the focused session's. */
  private memoryDir(p: Record<string, unknown>): string {
    const d = this.daemon;
    if (p['dir']) return p['dir'] as string;
    const agent = p['agentRunId'] ? d.agents.agents.get(p['agentRunId'] as string) : undefined;
    if (agent) return agent.cwd;
    const sessionId = p['sessionId'] as string | undefined;
    const s = sessionId
      ? findSession(d.sessions, sessionId)
      : listSessions(d.sessions).find((x) => x.id === d.sessions.focused);
    return s?.cwd ?? d.opts.cwd();
  }

  /**
   * Which project a memory call is about (`dir`, the session's folder, or the focused one's)
   * and, for agents, how much of their budget is left.
   */
  private async memoryScope(p: Record<string, unknown>) {
    const d = this.daemon;
    const agent = p['agentRunId'] ? d.agents.agents.get(p['agentRunId'] as string) : undefined;
    const sessionId = (p['sessionId'] as string | undefined) ?? agent?.sessionId;
    const k: Knowledge = await d.memory.get(d.memory.rootFor(this.memoryDir(p)));
    const left = agent ? d.memory.budgetLeft(k.root, agent.memoryTokens) : undefined;
    return {
      k,
      agent,
      sessionId,
      left,
      record: (q: Omit<Parameters<MemoryHub['record']>[1], 'agentRunId' | 'sessionId'>) =>
        d.memory.record(k, { ...q, agentRunId: agent?.id, sessionId }),
    };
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
