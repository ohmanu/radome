import { z } from 'zod';
import { Engine, Role } from './common.ts';

/** Agent lifecycle. `paused`, `done`, `failed` and `stopped` have no engine process behind them. */
export const AgentState = z.enum([
  'starting',
  'thinking',
  'tool',
  'waiting',
  'blocked',
  'paused',
  /** rad compact: summarising its work before restarting with a clean context. */
  'compacting',
  'done',
  'failed',
  'stopped',
]);
export type AgentState = z.infer<typeof AgentState>;
export const FINISHED_STATES: readonly AgentState[] = ['done', 'failed', 'stopped'];

export const TokenUsage = z.object({
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  cacheRead: z.number().int().nonnegative(),
  cacheWrite: z.number().int().nonnegative(),
  /** Copilot bills per premium request, not per token. */
  premiumRequests: z.number().nonnegative().optional(),
});
export type TokenUsage = z.infer<typeof TokenUsage>;

export const AgentContext = z.object({
  usedTokens: z.number().int().nonnegative(),
  windowTokens: z.number().int().positive(),
  /** The engine did not report it: shown with «~». */
  estimated: z.boolean(),
});
export type AgentContext = z.infer<typeof AgentContext>;

/** One agent run: a prompt given to a role, executed by an engine's official CLI. */
export const AgentRun = z.object({
  id: z.string(),
  sessionId: z.string(),
  role: Role,
  engine: Engine,
  /** Requested model, or the one the engine reported; empty while unknown. */
  model: z.string(),
  prompt: z.string(),
  cwd: z.string(),
  write: z.boolean(),
  state: AgentState,
  startedAt: z.string(),
  updatedAt: z.string(),
  engineSessionId: z.string().optional(),
  context: AgentContext.optional(),
  lastTool: z.string().optional(),
  /** Latest answer (truncated). */
  text: z.string(),
  usage: TokenUsage.optional(),
  error: z.string().optional(),
  /** Estimated tokens RADOME gave it to start (role, knowledge map and task). */
  briefTokens: z.number().int().nonnegative().optional(),
  /** Tokens served by the shared memory (radome-memory). */
  memoryTokens: z.number().int().nonnegative().optional(),
  /** Engines this run went through before the current one (`rad agent reassign`). */
  previousEngines: z.array(Engine),
  /** Times its context was compacted (rad compact). */
  compactions: z.number().int().nonnegative().optional(),
});
export type AgentRun = z.infer<typeof AgentRun>;

export const EngineInfo = z.object({
  id: Engine,
  label: z.string(),
  installed: z.boolean(),
  version: z.string().optional(),
  path: z.string().optional(),
  /** `unknown`: the CLI has no status command; it shows on the first run. */
  auth: z.enum(['ok', 'none', 'unknown']),
  authDetail: z.string().optional(),
  /** What the user runs to sign in (RADOME never sees credentials). */
  login: z.array(z.string()),
  install: z.string(),
});
export type EngineInfo = z.infer<typeof EngineInfo>;

export const EngineLimit = z.object({
  engine: Engine,
  window: z.string(),
  utilization: z.number().min(0),
  resetsAt: z.string().optional(),
});
export type EngineLimit = z.infer<typeof EngineLimit>;
