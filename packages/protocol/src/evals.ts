import { z } from 'zod';
import { TokenUsage } from './agent.ts';
import { Engine } from './common.ts';
import { EvalSuite } from './kit.ts';

/** How a skill is run: the kit's text (baseline) or a proposed one (candidate). */
export const EvalVariant = z.enum(['baseline', 'candidate']);
export type EvalVariant = z.infer<typeof EvalVariant>;

export const EvalCheckResult = z.object({
  id: z.string(),
  passed: z.boolean(),
  critical: z.boolean(),
  weight: z.number(),
  detail: z.string().optional(),
});
export type EvalCheckResult = z.infer<typeof EvalCheckResult>;

/** One case run once by one variant, graded. */
export const EvalCaseResult = z.object({
  caseId: z.string(),
  skill: z.string(),
  role: z.string(),
  variant: EvalVariant,
  agentRunId: z.string().optional(),
  /** The `RESULTADO:` the agent gave, if any. */
  verdict: z.string().optional(),
  /** 0–100: share of the checks' points passed. */
  score: z.number(),
  /** Ids of the critical checks that failed. */
  critical: z.array(z.string()),
  checks: z.array(EvalCheckResult),
  /** Fixture files the agent created, changed or deleted. */
  changed: z.array(z.string()),
  ms: z.number(),
  usage: TokenUsage.optional(),
  /** The run did not finish (engine error, timeout): the case scores 0 and counts as critical. */
  error: z.string().optional(),
});
export type EvalCaseResult = z.infer<typeof EvalCaseResult>;

export const EvalSummary = z.object({
  cases: z.number(),
  /** Mean score of the cases. */
  score: z.number(),
  critical: z.number(),
  passed: z.boolean(),
  ms: z.number(),
  tokens: z.number(),
});
export type EvalSummary = z.infer<typeof EvalSummary>;

/** A run of rad eval: its cases, results and, once finished, the summary against the thresholds. */
export const EvalRun = z.object({
  id: z.string(),
  state: z.enum(['running', 'done', 'failed']),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  skill: z.string().optional(),
  /** Folder of the candidate skill compared with the kit's. */
  candidate: z.string().optional(),
  engine: Engine.optional(),
  model: z.string().optional(),
  thresholds: EvalSuite.shape.thresholds,
  /** Case runs planned (cases × variants). */
  planned: z.number(),
  results: z.array(EvalCaseResult),
  summary: z
    .object({
      baseline: EvalSummary,
      candidate: EvalSummary.optional(),
      /** The candidate passes, has no more critical failures and scores at least as much. */
      candidateBetter: z.boolean().optional(),
    })
    .optional(),
  error: z.string().optional(),
});
export type EvalRun = z.infer<typeof EvalRun>;
