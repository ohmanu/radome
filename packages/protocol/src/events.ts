import { z } from 'zod';
import { MemoryFact } from './memory.ts';
import { AgentState, TokenUsage } from './agent.ts';
import { ArtifactKind, Engine, GateStatus, Role } from './common.ts';
import { MrStep, SessionTask, TaskSource } from './git.ts';
import { ViewKind } from './view.ts';

const base = { seq: z.number().int().nonnegative().optional(), ts: z.string().optional() };

export const SectionRef = z.object({
  path: z.string(),
  anchor: z.string(),
  tokens: z.number().int().nonnegative(),
});
export type SectionRef = z.infer<typeof SectionRef>;

/** Domain events. Every client view is a projection of this stream (análisis técnico §4). */
export const RadEvent = z.discriminatedUnion('type', [
  z.object({
    ...base,
    type: z.literal('session.created'),
    sessionId: z.string(),
    name: z.string(),
    cwd: z.string(),
  }),
  z.object({ ...base, type: z.literal('session.renamed'), sessionId: z.string(), name: z.string() }),
  z.object({ ...base, type: z.literal('session.closed'), sessionId: z.string() }),
  z.object({ ...base, type: z.literal('session.focused'), sessionId: z.string() }),
  /** The session works on a task (none: it was unlinked). */
  z.object({
    ...base,
    type: z.literal('session.task'),
    sessionId: z.string(),
    task: SessionTask.nullable(),
  }),
  z.object({
    ...base,
    type: z.literal('view.opened'),
    sessionId: z.string(),
    viewId: z.string(),
    kind: ViewKind,
    title: z.string(),
    command: z.array(z.string()).optional(),
  }),
  z.object({ ...base, type: z.literal('view.closed'), sessionId: z.string(), viewId: z.string() }),
  z.object({ ...base, type: z.literal('view.focused'), sessionId: z.string(), viewId: z.string() }),
  /** How a native view shows itself (rad agents --graphic: AGENTES as a graph). */
  z.object({
    ...base,
    type: z.literal('view.mode'),
    sessionId: z.string(),
    viewId: z.string(),
    mode: z.string(),
  }),
  /** A person opened a document in the DOCS tab (rad docs). */
  z.object({ ...base, type: z.literal('doc.opened'), sessionId: z.string(), path: z.string() }),
  z.object({
    ...base,
    type: z.literal('agent.started'),
    sessionId: z.string(),
    agentRunId: z.string(),
    role: Role,
    engine: Engine,
    model: z.string(),
    prompt: z.string(),
    cwd: z.string(),
    write: z.boolean().optional(),
    /** Estimated tokens RADOME gave the agent to start: role, knowledge map and task. */
    briefTokens: z.number().int().nonnegative().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('agent.state'),
    agentRunId: z.string(),
    state: AgentState,
    error: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('agent.session'),
    agentRunId: z.string(),
    engineSessionId: z.string(),
    model: z.string().optional(),
  }),
  z.object({ ...base, type: z.literal('agent.message'), agentRunId: z.string(), text: z.string() }),
  z.object({ ...base, type: z.literal('agent.usage'), agentRunId: z.string(), usage: TokenUsage }),
  z.object({
    ...base,
    type: z.literal('agent.reassigned'),
    agentRunId: z.string(),
    engine: Engine,
    model: z.string(),
  }),
  z.object({
    ...base,
    type: z.literal('engine.limits'),
    engine: Engine,
    window: z.string(),
    utilization: z.number().min(0),
    resetsAt: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('agent.tool'),
    agentRunId: z.string(),
    tool: z.string(),
    target: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('agent.compacted'),
    agentRunId: z.string(),
    /** What the agent carries into its clean context. */
    summary: z.string(),
    /** Who wrote it: the agent, or RADOME when the agent could not. */
    by: z.enum(['agent', 'radome']),
    /** The session fact that keeps it in the shared memory. */
    factId: z.string().optional(),
    /** Context in use when it was compacted. */
    usedTokens: z.number().int().nonnegative().optional(),
    auto: z.boolean().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('agent.context'),
    agentRunId: z.string(),
    usedTokens: z.number().int().nonnegative(),
    windowTokens: z.number().int().positive(),
    estimated: z.boolean().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('memory.query'),
    /** Project root. */
    root: z.string(),
    tool: z.enum(['search', 'read_section', 'related', 'recall']),
    query: z.string(),
    hits: z.array(SectionRef),
    tokensServed: z.number().int().nonnegative(),
    ms: z.number().nonnegative(),
    agentRunId: z.string().optional(),
    sessionId: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('memory.indexed'),
    root: z.string(),
    files: z.number().int().nonnegative(),
    sections: z.number().int().nonnegative(),
    changed: z.number().int().nonnegative(),
    corpusTokens: z.number().int().nonnegative(),
    mapTokens: z.number().int().nonnegative(),
    ms: z.number().nonnegative(),
  }),
  z.object({
    ...base,
    type: z.literal('memory.fact'),
    root: z.string(),
    action: z.enum(['remembered', 'forgotten', 'promoted', 'edited']),
    fact: MemoryFact,
  }),
  z.object({
    ...base,
    type: z.literal('workflow.transition'),
    taskId: z.string(),
    /** Main checkout of the repository: tasks ids are only unique inside one. */
    repo: z.string().optional(),
    from: z.string(),
    to: z.string(),
    reason: z.string().optional(),
    /** Failed attempts so far in this run (on_failure.max_retries). */
    retries: z.number().int().nonnegative().optional(),
  }),
  /** `rad flow start`: a task enters a workflow (kit/workflows, ADR-0011). */
  z.object({
    ...base,
    type: z.literal('workflow.started'),
    taskId: z.string(),
    repo: z.string(),
    /** Checkout the task is worked in (its worktree, usually). */
    root: z.string(),
    workflow: z.string(),
    state: z.string(),
    branch: z.string().optional(),
  }),
  /** `rad flow run|stop`: the scheduler drives the run (or stops driving it). */
  z.object({
    ...base,
    type: z.literal('workflow.auto'),
    taskId: z.string(),
    repo: z.string(),
    on: z.boolean(),
    reason: z.string().optional(),
  }),
  /** A person's decision: on a gate the daemon cannot check, or on a BLOCKED run. */
  z.object({
    ...base,
    type: z.literal('approval.resolved'),
    taskId: z.string(),
    repo: z.string().optional(),
    gate: z.string().optional(),
    approved: z.boolean(),
    note: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('artifact.created'),
    taskId: z.string(),
    kind: ArtifactKind,
    path: z.string(),
    sha: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('gate.result'),
    taskId: z.string(),
    /** Main checkout of the repository (rad reflect groups by it). */
    repo: z.string().optional(),
    gate: z.string(),
    status: GateStatus,
  }),
  z.object({
    ...base,
    type: z.literal('approval.requested'),
    taskId: z.string(),
    repo: z.string().optional(),
    reason: z.string(),
  }),
  /** The policy enforcer refused something (audit trail; ADR-0010). */
  z.object({
    ...base,
    type: z.literal('policy.denied'),
    taskId: z.string().optional(),
    repo: z.string().optional(),
    action: z.string(),
    rule: z.string(),
    reason: z.string(),
  }),
  z.object({
    ...base,
    type: z.literal('task.created'),
    taskId: z.string(),
    source: TaskSource,
    title: z.string(),
    root: z.string(),
  }),
  /** `rad branch new`: a branch and its worktree for a task. */
  z.object({
    ...base,
    type: z.literal('branch.created'),
    taskId: z.string(),
    branch: z.string(),
    base: z.string(),
    worktree: z.string().optional(),
    sessionId: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('mr.created'),
    taskId: z.string().optional(),
    number: z.number().int().positive(),
    url: z.string(),
    branch: z.string(),
    draft: z.boolean(),
  }),
  /** `rad mr validate`: every step, and whether a human may merge. */
  z.object({
    ...base,
    type: z.literal('mr.validated'),
    taskId: z.string().optional(),
    number: z.number().int().positive().optional(),
    branch: z.string(),
    sha: z.string(),
    steps: z.array(MrStep),
    ready: z.boolean(),
  }),
  z.object({
    ...base,
    type: z.literal('mr.commented'),
    number: z.number().int().positive(),
    url: z.string(),
  }),
]);
export type RadEvent = z.infer<typeof RadEvent>;
export type RadEventType = RadEvent['type'];

/** An event once the daemon has stored it: sequence number and timestamp are always present. */
export type StoredEvent = RadEvent & { seq: number; ts: string };
