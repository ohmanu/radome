import { z } from 'zod';
import { AgentRun, AgentState, EngineInfo, EngineLimit } from './agent.ts';
import { Engine, GateStatus, Role } from './common.ts';
import { EvalRun, EvalTarget } from './evals.ts';
import { VerifyCheck } from './evidence.ts';
import { RadEvent } from './events.ts';
import {
  Branch,
  Forge,
  GraphRow,
  MergeRequest,
  MrStep,
  RepoStatus,
  Task,
  TaskArtifact,
  TaskFilter,
  TaskType,
  Worktree,
} from './git.ts';
import { RadomeConfig } from './kit.ts';
import { MemoryFact, MemoryHit, MemorySection, MemoryStats, MemoryTool } from './memory.ts';
import { DiagnosticBundle, DoctorCheck, PtyInfo, Session } from './session.ts';
import { SessionView, ViewKind } from './view.ts';

/**
 * JSON-RPC 2.0 over a loopback WebSocket (ADR-0001). Clients authenticate with the
 * per-start token in the first message (`daemon.hello`).
 */
export const RpcId = z.union([z.string(), z.number()]);

export const RpcRequest = z.object({
  jsonrpc: z.literal('2.0'),
  id: RpcId,
  method: z.string(),
  params: z.unknown().optional(),
});
export type RpcRequest = z.infer<typeof RpcRequest>;

export const RpcNotification = z.object({
  jsonrpc: z.literal('2.0'),
  method: z.string(),
  params: z.unknown().optional(),
});
export type RpcNotification = z.infer<typeof RpcNotification>;

export const RpcError = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});
export type RpcError = z.infer<typeof RpcError>;

export const RpcResponse = z.union([
  z.object({ jsonrpc: z.literal('2.0'), id: RpcId, result: z.unknown() }),
  z.object({ jsonrpc: z.literal('2.0'), id: RpcId.nullable(), error: RpcError }),
]);
export type RpcResponse = z.infer<typeof RpcResponse>;

export const RpcErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  Internal: -32603,
  Unauthorized: -32001,
  NotFound: -32004,
  Conflict: -32009,
  FailedPrecondition: -32012,
  /**
   * The policy forbids it (kit/policy.yaml); `data` is `{ kind: 'policy', rule }`. An agent
   * calling what only a person may gets it too, with the rule `person_only`.
   */
  PolicyDenied: -32013,
} as const;

const MemoryScope = z.object({
  dir: z.string().optional(),
  sessionId: z.string().optional(),
  agentRunId: z.string().optional(),
  /** MCP tools the caller's role may use (the radome-memory server sends them). */
  tools: z.array(MemoryTool).optional(),
});

/** The repository a git, task or MR call is about: `dir`, else the session's folder (or the focused one's). */
const RepoScope = z.object({ dir: z.string().optional(), sessionId: z.string().optional() });

export const DocEntry = z.object({
  path: z.string(),
  /** The first `# ` heading, else the file name. */
  title: z.string(),
  bytes: z.number().int().nonnegative(),
});
export type DocEntry = z.infer<typeof DocEntry>;

export const SkillsSyncResult = z.object({
  packs: z.array(
    z.object({
      name: z.string(),
      source: z.string(),
      commit: z.string(),
      skills: z.number().int().nonnegative(),
      license: z.string().optional(),
    }),
  ),
  changes: z.array(
    z.object({ pack: z.string(), skill: z.string(), change: z.enum(['added', 'changed', 'removed']) }),
  ),
  /** Skills asked for by name (`include`) that the pack does not have. */
  missing: z.array(z.string()),
  warnings: z.array(z.string()),
  /** Engine files written: instruction blocks and .claude/skills/. */
  generated: z.array(z.string()),
});
export type SkillsSyncResult = z.infer<typeof SkillsSyncResult>;

const FlowGate = z.object({
  gate: z.string(),
  status: GateStatus,
  detail: z.string(),
  /** `person`: RADOME cannot check it; a person confirms it (rad flow approve --gate). */
  by: z.enum(['daemon', 'person']),
});
export const FlowStatus = z.object({
  taskId: z.string(),
  workflow: z.string(),
  state: z.string(),
  final: z.boolean(),
  retries: z.number().int().nonnegative(),
  maxRetries: z.number().int().nonnegative(),
  root: z.string(),
  branch: z.string().optional(),
  gates: z.array(FlowGate),
  /** Role that works this state, and its skill. */
  agent: z.string().optional(),
  skill: z.string().optional(),
  /** What moves the run today. */
  next: z.string().optional(),
  /** Why a person is needed (BLOCKED, or a gate only a person can pass). */
  pending: z.string().optional(),
  /** The scheduler drives it (rad flow run), and what it is doing now. */
  auto: z.boolean(),
  job: z
    .object({ kind: z.string(), why: z.string(), agentId: z.string().optional(), startedAt: z.string() })
    .optional(),
  history: z.array(z.object({ from: z.string(), to: z.string(), reason: z.string() })),
  updatedAt: z.string(),
});
export type FlowStatus = z.infer<typeof FlowStatus>;
/** A card of the task board (RF-M7-02): a task in a workflow. */
export const BoardCard = z.object({
  taskId: z.string(),
  title: z.string(),
  workflow: z.string(),
  state: z.string(),
  final: z.boolean(),
  pending: z.string().optional(),
  auto: z.boolean(),
  /** Checkout the task is worked in. */
  root: z.string(),
  branch: z.string().optional(),
  updatedAt: z.string(),
});
export type BoardCard = z.infer<typeof BoardCard>;
export const TimelineItem = z.object({
  seq: z.number().int(),
  ts: z.string(),
  kind: z.enum(['flow', 'agent', 'gate', 'artifact', 'approval', 'policy', 'task', 'branch', 'mr']),
  mark: z.enum(['ok', 'fail', 'wait', 'info']),
  title: z.string(),
  detail: z.string().optional(),
  path: z.string().optional(),
  url: z.string().optional(),
});
export type TimelineItem = z.infer<typeof TimelineItem>;

/** Who read a section of the memory and when (RF-M7-05). */
export const SectionUsage = z.object({
  ref: z.string(),
  path: z.string(),
  reads: z.number().int().nonnegative(),
  shown: z.number().int().nonnegative(),
  lastAt: z.string(),
  readers: z.array(z.object({ who: z.string(), reads: z.number().int().nonnegative(), lastAt: z.string() })),
});
export type SectionUsage = z.infer<typeof SectionUsage>;

/** The schematic graph of the agents (RF-M5-03): agents, artifacts, memory and docs. */
export const GraphNode = z.object({
  id: z.string(),
  kind: z.enum(['agent', 'artifact', 'memory', 'doc']),
  label: z.string(),
  sub: z.string().optional(),
  agentId: z.string().optional(),
  state: AgentState.optional(),
  path: z.string().optional(),
  taskId: z.string().optional(),
});
export const GraphEdge = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  kind: z.enum(['produces', 'handoff', 'memory', 'reads']),
  label: z.string().optional(),
  live: z.boolean(),
});
export const AgentGraph = z.object({ nodes: z.array(GraphNode), edges: z.array(GraphEdge) });
export type AgentGraph = z.infer<typeof AgentGraph>;

export const FlowSummary = z.object({
  taskId: z.string(),
  repo: z.string(),
  root: z.string(),
  workflow: z.string(),
  state: z.string(),
  final: z.boolean(),
  pending: z.string().optional(),
  auto: z.boolean(),
  updatedAt: z.string(),
});
export type FlowSummary = z.infer<typeof FlowSummary>;
const FlowOutcome = z.object({
  kind: z.enum(['advanced', 'alternative', 'retry', 'blocked', 'final', 'waiting']),
  to: z.string().optional(),
  reason: z.string().optional(),
  gates: z.array(z.string()).optional(),
});

const Cols = z.number().int().min(2).max(1000);
const Rows = z.number().int().min(2).max(500);
const ComposedStacks = z.object({
  stacks: z.array(z.string()),
  commands: z.record(z.string(), z.record(z.string(), z.string())),
  gates: z.array(z.string()),
  skills: z.array(z.string()),
  hasUi: z.boolean(),
});

/** Request methods: params and result schemas. */
export const Methods = {
  /**
   * `token` is the person's (daemon.json) or the credential of an agent run
   * (`RADOME_AGENT_CREDENTIAL`): the connection then acts as that agent and may only call what
   * an agent may (core/caller.ts).
   */
  'daemon.hello': {
    params: z.object({ token: z.string(), client: z.string() }),
    result: z.object({
      version: z.string(),
      pid: z.number().int(),
      caller: z
        .discriminatedUnion('kind', [
          z.object({ kind: z.literal('person') }),
          z.object({ kind: z.literal('agent'), agentRunId: z.string() }),
        ])
        .optional(),
    }),
  },
  'daemon.ping': {
    params: z.object({}).optional(),
    result: z.object({ pong: z.literal(true), uptimeMs: z.number() }),
  },
  'daemon.status': {
    params: z.object({}).optional(),
    result: z.object({
      version: z.string(),
      pid: z.number().int(),
      uptimeMs: z.number(),
      home: z.string(),
      sessions: z.number().int(),
      ptys: z.number().int(),
      agents: z.number().int(),
      clients: z.number().int(),
      /** A RADOME Desktop window is connected (`rad open` needs one). */
      gui: z.boolean(),
    }),
  },
  'daemon.shutdown': { params: z.object({}).optional(), result: z.null() },

  'session.create': {
    /** Without `cwd`, the daemon's working folder (the GUI has no folder of its own). */
    params: z.object({ cwd: z.string().min(1).optional(), name: z.string().min(1).max(64).optional() }),
    result: Session,
  },
  'session.list': {
    params: z.object({ all: z.boolean().optional() }).optional(),
    result: z.object({ sessions: z.array(Session), focused: z.string().nullable() }),
  },
  'session.get': { params: z.object({ id: z.string() }), result: Session },
  'session.rename': {
    params: z.object({ id: z.string(), name: z.string().min(1).max(64) }),
    result: Session,
  },
  'session.close': { params: z.object({ id: z.string() }), result: Session },
  'session.focus': { params: z.object({ id: z.string() }), result: Session },
  /** Open a tab in a session (default: the focused one). Native views open once and are focused after. */
  'view.open': {
    params: z.object({
      sessionId: z.string().optional(),
      kind: ViewKind.optional(),
      command: z.array(z.string().min(1)).min(1).optional(),
      title: z.string().min(1).max(32).optional(),
      /** How a native view shows itself (AGENTES: `table` or `graph`); sent as `view.mode`. */
      mode: z.string().min(1).max(32).optional(),
    }),
    result: z.object({ session: Session, view: SessionView }),
  },
  'view.close': { params: z.object({ sessionId: z.string(), viewId: z.string() }), result: Session },
  'view.focus': { params: z.object({ sessionId: z.string(), viewId: z.string() }), result: Session },
  /** Whether the GUI plays the start-up splash, and with what (análisis técnico §5, M9). */
  'ui.splash': {
    params: z.object({ sessionId: z.string().optional() }).optional(),
    result: z.object({ enabled: z.boolean(), animated: z.boolean() }),
  },
  'events.list': {
    params: z
      .object({
        since: z.number().int().nonnegative().optional(),
        limit: z.number().int().positive().max(5000).optional(),
      })
      .optional(),
    result: z.object({ events: z.array(RadEvent) }),
  },

  'pty.spawn': {
    params: z.object({
      cols: Cols,
      rows: Rows,
      cwd: z.string().optional(),
      shell: z.string().optional(),
      sessionId: z.string().optional(),
      /** The terminal view it belongs to; a view opened with a command runs that command. */
      viewId: z.string().optional(),
      /** Play the splash before the prompt (needs Python; see `ui.splash`). */
      splash: z.boolean().optional(),
      /** Height / width of the terminal's cells (`RADOME_CELL_RATIO` in the shell): the splash sizes its logo with it. */
      cellRatio: z.number().positive().max(10).optional(),
    }),
    result: z.object({
      id: z.string(),
      shell: z.string(),
      pid: z.number().int(),
      splash: z.boolean().optional(),
    }),
  },
  'pty.list': {
    params: z.object({ sessionId: z.string().optional() }).optional(),
    result: z.object({ ptys: z.array(PtyInfo) }),
  },
  /** Subscribe this connection to a live PTY and get its recent output (reattach after a GUI restart). */
  'pty.attach': {
    params: z.object({ id: z.string() }),
    result: z.object({
      pty: PtyInfo,
      scrollback: z.string(),
      /** The splash is still playing there, and comes in the scrollback. */
      splash: z.boolean().optional(),
      /** The splash ended, and the scrollback brings its logo. */
      logo: z.boolean().optional(),
    }),
  },
  'pty.detach': { params: z.object({ id: z.string() }), result: z.null() },
  'pty.write': { params: z.object({ id: z.string(), data: z.string() }), result: z.null() },
  'pty.resize': { params: z.object({ id: z.string(), cols: Cols, rows: Rows }), result: z.null() },
  'pty.kill': { params: z.object({ id: z.string() }), result: z.null() },

  'project.init': {
    params: z.object({
      dir: z.string().min(1),
      stack: z.array(z.string()).optional(),
      engine: Engine.optional(),
      project: z.string().optional(),
      force: z.boolean().optional(),
    }),
    result: z.object({
      dir: z.string(),
      files: z.array(z.string()),
      stack: z.array(z.string()),
      detected: z.boolean(),
    }),
  },
  'project.config': {
    params: z.object({ dir: z.string().min(1) }),
    result: z.object({ path: z.string(), config: RadomeConfig, composed: ComposedStacks }),
  },
  'project.configSet': {
    params: z.object({ dir: z.string().min(1), key: z.string().min(1), value: z.string() }),
    result: z.object({ path: z.string(), config: RadomeConfig }),
  },
  'engine.list': {
    params: z.object({ dir: z.string().optional() }).optional(),
    result: z.object({
      engines: z.array(EngineInfo),
      limits: z.array(EngineLimit),
      /** Engine per role from the project's radome.yaml (default `claude` without a project). */
      default: Engine,
      roles: z.partialRecord(Role, z.object({ engine: Engine, model: z.string().optional() })),
    }),
  },
  'engine.use': {
    params: z.object({
      dir: z.string().min(1),
      engine: Engine,
      role: Role.optional(),
      model: z.string().optional(),
    }),
    result: z.object({ path: z.string(), config: RadomeConfig }),
  },

  'agent.ask': {
    params: z.object({
      prompt: z.string().min(1),
      role: Role.optional(),
      engine: Engine.optional(),
      model: z.string().optional(),
      /** Without it: the focused session, or a new one for `cwd`. */
      sessionId: z.string().optional(),
      cwd: z.string().optional(),
      /** Let the agent edit files (read-only by default until autonomy policies land in F3). */
      write: z.boolean().optional(),
    }),
    result: AgentRun,
  },
  'agent.list': {
    params: z
      .object({
        sessionId: z.string().optional(),
        all: z.boolean().optional(),
        /** Only these, finished or not: what a client that follows `agent.*` events asks for. */
        ids: z.array(z.string()).optional(),
      })
      .optional(),
    result: z.object({ agents: z.array(AgentRun) }),
  },
  'agent.get': { params: z.object({ id: z.string() }), result: AgentRun },
  /** rad agents --graphic: the graph of a session's agents (of every session with `all`). */
  'agents.graph': {
    params: z.object({ sessionId: z.string().optional(), all: z.boolean().optional() }).optional(),
    result: AgentGraph,
  },
  'agent.pause': { params: z.object({ id: z.string() }), result: AgentRun },
  'agent.resume': { params: z.object({ id: z.string(), prompt: z.string().optional() }), result: AgentRun },
  'agent.stop': { params: z.object({ id: z.string() }), result: AgentRun },
  /**
   * rad compact: summarise and restart with a clean context. Without `id`, the session's agent
   * with the fullest context.
   */
  'agent.compact': {
    params: z.object({ id: z.string().optional(), sessionId: z.string().optional() }),
    result: AgentRun,
  },
  'agent.reassign': {
    params: z.object({ id: z.string(), engine: Engine, model: z.string().optional() }),
    result: AgentRun,
  },

  /**
   * Memory of a project (M6). The project is `dir`, or the folder of `sessionId` (or of the
   * focused session); it must have `.radome/`. `agentRunId` charges the agent's budget.
   */
  'memory.search': {
    params: MemoryScope.extend({
      query: z.string().min(1),
      k: z.number().int().min(1).max(50).optional(),
      /** Only paths under this prefix (e.g. `docs/`). */
      scope: z.string().optional(),
      kind: z.enum(['doc', 'symbol', 'file']).optional(),
    }),
    result: z.object({
      hits: z.array(MemoryHit),
      mode: z.enum(['hybrid', 'lexical']),
      tokens: z.number().int().nonnegative(),
      /** Hits left out to stay within the budget. */
      cut: z.number().int().nonnegative(),
      budgetLeft: z.number().int().optional(),
      ms: z.number().nonnegative(),
    }),
  },
  'memory.read': {
    params: MemoryScope.extend({ ref: z.string().min(1), maxTokens: z.number().int().positive().optional() }),
    result: z.object({ section: MemorySection, budgetLeft: z.number().int().optional() }),
  },
  'memory.related': {
    params: MemoryScope.extend({ ref: z.string().min(1) }),
    result: z.object({ hits: z.array(MemoryHit), tokens: z.number().int().nonnegative() }),
  },
  'memory.remember': {
    params: MemoryScope.extend({
      fact: z.string().min(1).max(2000),
      evidence: z.string().max(500).optional(),
      /** People may remember straight into the project; agents only into the session. */
      scope: z.enum(['session', 'project']).optional(),
      ttlDays: z.number().int().min(1).max(365).optional(),
    }),
    result: MemoryFact,
  },
  'memory.recall': {
    params: MemoryScope.extend({
      topic: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    result: z.object({ facts: z.array(MemoryFact), tokens: z.number().int().nonnegative() }),
  },
  'memory.forget': { params: MemoryScope.extend({ id: z.string() }), result: MemoryFact },
  /** A person rewrites a fact (RF-M6-08); `evidence: ''` clears it. */
  'memory.edit': {
    params: MemoryScope.extend({
      id: z.string(),
      fact: z.string().min(1).max(2000),
      evidence: z.string().max(500).optional(),
    }),
    result: MemoryFact,
  },
  /** Browse the index: its files and, with `path`, that file's sections. */
  'memory.outline': {
    params: MemoryScope.extend({ path: z.string().optional() }).optional(),
    result: z.object({
      files: z.array(
        z.object({
          path: z.string(),
          kind: z.enum(['doc', 'symbol', 'file']),
          sections: z.number().int().nonnegative(),
          tokens: z.number().int().nonnegative(),
        }),
      ),
      sections: z.array(MemoryHit),
    }),
  },
  /**
   * A section's neighbourhood (RF-M6-08): what it links to, what links to it, its neighbours in
   * the file, the facts that cite it, and who read each one (RF-M7-05). Not charged to anyone.
   */
  'memory.graph': {
    params: MemoryScope.extend({ ref: z.string().min(1) }),
    result: z.object({
      center: MemoryHit,
      links: z.array(z.object({ hit: MemoryHit, relation: z.enum(['links', 'linked_by', 'near']) })),
      facts: z.array(MemoryFact),
      usage: z.array(SectionUsage),
    }),
  },
  /** The «analizado» marks: who read which section and when, most read first (RF-M7-05). */
  'memory.usage': {
    params: MemoryScope.extend({
      path: z.string().optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }).optional(),
    result: z.object({ sections: z.array(SectionUsage) }),
  },
  /** A person approves a session fact as project memory (RF-M6-05). */
  'memory.promote': { params: MemoryScope.extend({ id: z.string() }), result: MemoryFact },
  'memory.reindex': {
    params: MemoryScope.extend({ full: z.boolean().optional() }),
    result: z.object({ stats: MemoryStats, changed: z.number().int().nonnegative(), ms: z.number() }),
  },
  'memory.stats': { params: MemoryScope.optional(), result: MemoryStats },
  /** The knowledge map (`.radome/memory/INDEX.md`) agents get when they start. */
  'memory.map': {
    params: MemoryScope.optional(),
    result: z.object({ path: z.string(), text: z.string(), tokens: z.number().int().nonnegative() }),
  },

  /** Git, tasks and MR (M4, ADR-0007). */
  /** Branch and changes only, one `git` command: for clients that ask often (the rail). */
  'git.head': {
    params: RepoScope.optional(),
    result: RepoStatus.pick({ branch: true, head: true, dirty: true }),
  },
  'git.status': { params: RepoScope.optional(), result: RepoStatus },
  'git.branches': {
    params: RepoScope.extend({ remote: z.boolean().optional() }).optional(),
    /** `mrs`: false when the forge could not be asked (no CLI or no sign-in). */
    result: z.object({ branches: z.array(Branch), worktrees: z.array(Worktree), mrs: z.boolean() }),
  },
  'git.graph': {
    params: RepoScope.extend({
      limit: z.number().int().min(1).max(2000).optional(),
      /** Every branch (default) or only HEAD's history. */
      all: z.boolean().optional(),
    }).optional(),
    result: z.object({ rows: z.array(GraphRow), lanes: z.number().int().nonnegative(), more: z.boolean() }),
  },
  'task.list': {
    params: RepoScope.extend({
      filter: TaskFilter.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }).optional(),
    result: z.object({
      tasks: z.array(Task),
      forge: Forge,
      /** Why the forge's issues are missing (CLI not installed, not signed in…). */
      warnings: z.array(z.string()),
    }),
  },
  'task.show': {
    params: RepoScope.extend({ ref: z.string().min(1) }),
    result: z.object({
      task: Task,
      /** Branch named after the task, if one exists. */
      branch: z.string().optional(),
      worktree: z.string().optional(),
      artifacts: z.array(TaskArtifact),
      mr: MergeRequest.optional(),
    }),
  },
  'task.new': {
    params: RepoScope.extend({
      title: z.string().min(1).max(200),
      body: z.string().max(20_000).optional(),
      type: TaskType.optional(),
      labels: z.array(z.string()).optional(),
    }),
    result: Task,
  },
  /** Link a task to a session (default: the focused one). */
  'task.pick': {
    params: z.object({
      ref: z.string().min(1),
      sessionId: z.string().optional(),
      dir: z.string().optional(),
    }),
    result: z.object({ task: Task, sessionId: z.string() }),
  },
  /** Branch from a task (RF-M4-04): its worktree in `.radome/worktrees/` and a session in it. */
  'branch.new': {
    params: RepoScope.extend({
      ref: z.string().min(1),
      base: z.string().optional(),
      /** Check it out in the current folder instead of a worktree of its own. */
      here: z.boolean().optional(),
      /** Open no session for it. */
      noSession: z.boolean().optional(),
    }),
    result: z.object({
      task: Task,
      branch: z.string(),
      base: z.string(),
      worktree: z.string().optional(),
      sessionId: z.string().optional(),
      /** The branch already existed. */
      existed: z.boolean(),
    }),
  },
  /** Analyst (and Architect, if asked) write brief, criteria and plan in `.radome/tasks/<id>/` (RF-M4-05). */
  'task.analyze': {
    params: RepoScope.extend({
      ref: z.string().min(1),
      architect: z.boolean().optional(),
      engine: Engine.optional(),
      model: z.string().optional(),
    }),
    result: z.object({
      agents: z.array(AgentRun),
      dir: z.string(),
      /** Why files of another task with the same number were removed from the folder first. */
      cleared: z.string().optional(),
    }),
  },
  /**
   * Open a merge request for the session's branch (RF-M4-06). Publishing needs `confirm`
   * (policy: mr_create); without it the answer is the preview, nothing is pushed.
   */
  'mr.create': {
    params: RepoScope.extend({
      ref: z.string().optional(),
      base: z.string().optional(),
      title: z.string().min(1).max(200).optional(),
      draft: z.boolean().optional(),
      confirm: z.boolean().optional(),
    }),
    result: z.object({
      created: z.boolean(),
      title: z.string(),
      body: z.string(),
      branch: z.string(),
      base: z.string(),
      /** The branch must be pushed first. */
      push: z.boolean(),
      /** Preview warnings, for example commits asking CI to be skipped. */
      warnings: z.array(z.string()).optional(),
      mr: MergeRequest.optional(),
    }),
  },
  'mr.status': {
    params: RepoScope.extend({ number: z.number().int().positive().optional() }),
    result: z.object({ mr: MergeRequest.nullable(), branch: z.string() }),
  },
  /** Step by step (RF-M4-07): conflicts → ci → evidence → review → scope → secrets → approvals. */
  'mr.validate': {
    params: RepoScope.extend({ number: z.number().int().positive().optional() }),
    result: z.object({
      mr: MergeRequest.nullable(),
      branch: z.string(),
      sha: z.string(),
      taskId: z.string().optional(),
      steps: z.array(MrStep),
      ready: z.boolean(),
      /** `READY_TO_MERGE_BY_HUMAN` once every step passes; RADOME never merges. */
      result: z.string().optional(),
      next: MrStep.optional(),
    }),
  },
  /**
   * The verification runner (RF-M3-06): runs the stack gates and the approved manifest's
   * `verify` commands on HEAD and writes `evidence.json` bound to that commit. The tree must be
   * clean outside `.radome/tasks/`. Long: it returns when every command has finished.
   */
  'run.verify': {
    params: RepoScope.extend({ ref: z.string().optional() }),
    result: z.object({
      taskId: z.string(),
      sha: z.string(),
      environment: z.string(),
      overall: GateStatus,
      checks: z.array(VerifyCheck),
      /** Path of evidence.json, relative to the checkout. */
      evidence: z.string(),
      /** What the evidence gate of `rad mr validate` will say about it; empty = valid. */
      errors: z.array(z.string()),
    }),
  },
  /** A task enters its workflow (feature, bug, spike, refactor; by task type unless given). */
  'flow.start': {
    params: RepoScope.extend({ ref: z.string().optional(), workflow: z.string().optional() }),
    result: FlowStatus,
  },
  /** The run of a task: state, its gates evaluated now, and the next step. Moves nothing. */
  'flow.status': {
    params: RepoScope.extend({ ref: z.string().optional() }),
    result: FlowStatus,
  },
  /** Runs, the active ones by default; those BLOCKED are the approvals queue. */
  'flow.list': {
    params: z.object({ dir: z.string().optional(), all: z.boolean().optional() }),
    result: z.object({ runs: z.array(FlowSummary) }),
  },
  /**
   * The board (RF-M7-02): the repository's tasks in a workflow, finished ones included, and the
   * states of each workflow in order, for the columns.
   */
  'task.board': {
    params: RepoScope.optional(),
    result: z.object({
      workflows: z.array(z.object({ name: z.string(), states: z.array(z.string()) })),
      cards: z.array(BoardCard),
    }),
  },
  /**
   * A task told as it happened: its events and its agents' (RF-M7-02), the artifacts in its
   * checkout and its workflow as a Mermaid diagram with the path taken (RF-M7-03).
   */
  'task.timeline': {
    params: RepoScope.extend({ ref: z.string().min(1) }),
    result: z.object({
      card: BoardCard,
      items: z.array(TimelineItem),
      /** Files of `.radome/tasks/<id>/`, relative to the task's checkout (`card.root`). */
      artifacts: z.array(z.string()),
      diagram: z.string(),
    }),
  },
  /** The scheduler drives the run: starts it if needed, then runs each state's job (ADR-0012). */
  /** Packs and skills of the project, who uses each one and whether it is intact (RF-M8-04). */
  'skills.list': {
    params: RepoScope,
    result: z.object({
      packs: z.array(
        z.object({
          name: z.string(),
          source: z.string(),
          ref: z.string().optional(),
          commit: z.string().optional(),
          license: z.string().optional(),
          installed: z.boolean(),
        }),
      ),
      skills: z.array(
        z.object({
          ref: z.string(),
          pack: z.string(),
          name: z.string(),
          description: z.string().optional(),
          /** Roles, stacks (`stack:<id>`) and workflow states (`<workflow>:<STATE>`). */
          users: z.array(z.string()),
          status: z.enum(['ok', 'modified', 'missing', 'not_installed']),
        }),
      ),
    }),
  },
  /** Install the pinned packs, verify them and regenerate the engines' files (RF-M8-05). */
  'skills.sync': {
    params: RepoScope.extend({ force: z.boolean().optional() }),
    result: SkillsSyncResult,
  },
  /** rad reflect: recurring failures turned into proposals; `apply` applies them (RF-M3-09). */
  'reflect.run': {
    params: RepoScope.extend({
      days: z.number().int().positive().optional(),
      min: z.number().int().min(2).optional(),
      apply: z.boolean().optional(),
      ids: z.array(z.string()).optional(),
    }),
    result: z.object({
      since: z.string(),
      min: z.number().int(),
      /** Failures seen in the window. */
      signals: z.number().int().nonnegative(),
      proposals: z.array(
        z.object({
          id: z.string(),
          kind: z.enum(['rule', 'check', 'skill']),
          title: z.string(),
          text: z.string(),
          skill: z.string().optional(),
          count: z.number().int().positive(),
          tasks: z.array(z.string()),
          status: z.enum(['new', 'applied']),
          task: z.string().optional(),
        }),
      ),
      applied: z.array(
        z.object({ id: z.string(), kind: z.enum(['rule', 'check', 'skill']), task: z.string().optional() }),
      ),
      warnings: z.array(z.string()),
    }),
  },
  /** Add a pack from git, pinned to a commit (default: the latest of its default branch). */
  'skills.add': {
    params: RepoScope.extend({
      source: z.string().min(1),
      name: z.string().optional(),
      ref: z.string().optional(),
      path: z.string().optional(),
      include: z.array(z.string()).optional(),
    }),
    result: SkillsSyncResult,
  },
  /** Move a pack to another commit; the result says which skills changed. */
  'skills.pin': {
    params: RepoScope.extend({ pack: z.string().min(1), ref: z.string().optional() }),
    result: SkillsSyncResult,
  },
  'skills.remove': {
    params: RepoScope.extend({ pack: z.string().min(1) }),
    result: SkillsSyncResult,
  },
  'flow.run': {
    params: RepoScope.extend({ ref: z.string().optional(), workflow: z.string().optional() }),
    result: FlowStatus,
  },
  /** The scheduler stops driving the run; its running agent is stopped. */
  'flow.stop': {
    params: RepoScope.extend({ ref: z.string().optional() }),
    result: FlowStatus,
  },
  /** Evaluate the current state's gates and move if they allow it (or take an alternative exit). */
  'flow.advance': {
    params: RepoScope.extend({ ref: z.string().optional(), alternative: z.string().optional() }),
    result: z.object({ outcome: FlowOutcome, status: FlowStatus }),
  },
  /**
   * A person's decision: on a gate RADOME cannot check (or the scope), or, without a gate, on a
   * BLOCKED run (approved resumes it, rejected fails it).
   */
  'flow.approve': {
    params: RepoScope.extend({
      ref: z.string().optional(),
      gate: z.string().optional(),
      approved: z.boolean(),
      note: z.string().max(2000).optional(),
    }),
    result: FlowStatus,
  },
  /** An independent Reviewer agent on a merge request, yours or someone else's (RF-M4-08). */
  'mr.review': {
    params: RepoScope.extend({
      number: z.number().int().positive().optional(),
      engine: Engine.optional(),
      model: z.string().optional(),
    }),
    result: z.object({ agent: AgentRun, mr: MergeRequest.nullable(), diffTokens: z.number().int() }),
  },
  /** Publish a review comment (policy: mr_comment_publish needs `confirm`). */
  'mr.comment': {
    params: RepoScope.extend({
      number: z.number().int().positive(),
      body: z.string().min(1).max(60_000),
      confirm: z.boolean().optional(),
    }),
    result: z.object({ published: z.boolean(), url: z.string().optional() }),
  },

  /**
   * Project documentation (M7): Markdown files of the session's folder (or `dir`), as the
   * memory index sees them (git's files, .gitignore respected). Paths are relative, with `/`.
   */
  'docs.list': {
    params: RepoScope.optional(),
    result: z.object({ root: z.string(), docs: z.array(DocEntry) }),
  },
  'docs.read': {
    params: RepoScope.extend({ path: z.string().min(1) }),
    result: z.object({ path: z.string(), text: z.string(), mtime: z.string() }),
  },
  /** An image a document shows (png, jpg, gif, webp, svg), as a data URL. */
  'docs.asset': {
    params: RepoScope.extend({ path: z.string().min(1) }),
    result: z.object({ path: z.string(), url: z.string() }),
  },
  /** rad docs [ruta]: open the session's DOCS tab, at this document (`doc.opened`). */
  'docs.open': {
    params: z.object({ sessionId: z.string().optional(), path: z.string().min(1).optional() }),
    result: z.object({ session: Session, view: SessionView, path: z.string().optional() }),
  },

  'doctor.run': {
    params: z.object({ dir: z.string().optional() }).optional(),
    result: z.object({ checks: z.array(DoctorCheck) }),
  },
  /**
   * `rad doctor --export` (RNF-10): what is needed to debug RADOME, without sensitive data.
   * Events keep only ids, states and counters; free text is redacted. Person only.
   */
  'doctor.export': {
    params: z
      .object({ dir: z.string().optional(), events: z.number().int().min(0).max(5000).optional() })
      .optional(),
    result: DiagnosticBundle,
  },
  /**
   * rad eval run (RF-M3-08, ADR-0021): runs the kit's skill evals with real agents, each on a copy of
   * its fixture, and grades them. Returns at once; follow it with eval.get. Person only.
   */
  'eval.run': {
    params: z
      .object({
        /** Only the cases of this skill. */
        skill: z.string().optional(),
        /** Only these case ids. */
        cases: z.array(z.string()).optional(),
        /** Folder with a SKILL.md to compare with the kit's (baseline vs candidate). */
        candidate: z.string().optional(),
        engine: Engine.optional(),
        model: z.string().optional(),
        /** Run every case with each of these engines and models, to compare them (not with engine). */
        targets: z.array(EvalTarget).min(1).max(6).optional(),
        /** Longest a case may take, in minutes (10 by default). */
        timeoutMin: z.number().min(1).max(60).optional(),
      })
      .optional(),
    result: EvalRun,
  },
  /** A run of rad eval (the latest without `id`), running or finished. */
  'eval.get': { params: z.object({ id: z.string().optional() }).optional(), result: EvalRun },
} as const;
export type MethodName = keyof typeof Methods;
export type MethodParams<M extends MethodName> = z.input<(typeof Methods)[M]['params']>;
export type MethodResult<M extends MethodName> = z.infer<(typeof Methods)[M]['result']>;

/** Server → client notifications. */
export const Notifications = {
  'pty.data': z.object({ id: z.string(), data: z.string() }),
  'pty.exit': z.object({ id: z.string(), exitCode: z.number().int(), signal: z.number().int().optional() }),
  /** Every stored domain event is broadcast to authenticated clients. */
  'rad.event': RadEvent,
} as const;
export type NotificationName = keyof typeof Notifications;
export type NotificationParams<N extends NotificationName> = z.infer<(typeof Notifications)[N]>;
