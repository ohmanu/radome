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

/** An engine, and optionally its model, that runs the cases: `rad eval run --models a,b/m`. */
export const EvalTarget = z.object({ engine: Engine, model: z.string().optional() });
export type EvalTarget = z.infer<typeof EvalTarget>;

/** One case run once by one variant, graded. */
export const EvalCaseResult = z.object({
  caseId: z.string(),
  skill: z.string(),
  role: z.string(),
  variant: EvalVariant,
  /** `engine` or `engine/model` that ran it, when the run compares several. */
  target: z.string().optional(),
  /** A holdout case (see EvalCase.holdout). */
  holdout: z.boolean().optional(),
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
  /** Labels of the engines and models it compares (`engine` or `engine/model`), in order. */
  targets: z.array(z.string()).optional(),
  thresholds: EvalSuite.shape.thresholds,
  /** Case runs planned (cases × variants × targets). */
  planned: z.number(),
  results: z.array(EvalCaseResult),
  summary: z
    .object({
      baseline: EvalSummary,
      candidate: EvalSummary.optional(),
      /**
       * The candidate passes, has no more critical failures and scores at least as much; it does
       * no worse on the holdout cases, and no engine gets more critical failures with it.
       */
      candidateBetter: z.boolean().optional(),
      /** Each engine and model on its own, when the run compares several. */
      targets: z
        .array(
          z.object({
            target: z.string(),
            baseline: EvalSummary,
            candidate: EvalSummary.optional(),
          }),
        )
        .optional(),
      /** The holdout cases on their own. */
      holdout: z.object({ baseline: EvalSummary, candidate: EvalSummary.optional() }).optional(),
      /** The run's verdict: its candidate is better, or without one, every engine passes. */
      passed: z.boolean().optional(),
    })
    .optional(),
  error: z.string().optional(),
});
export type EvalRun = z.infer<typeof EvalRun>;
