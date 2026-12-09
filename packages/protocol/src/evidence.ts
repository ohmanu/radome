import { z } from 'zod';
import { GateStatus } from './common.ts';

/** One acceptance criterion in an evidence report (kit/contracts/evidence.md). */
export const EvidenceCriterion = z
  .object({
    id: z.string().min(1),
    status: GateStatus,
    artifact: z.string().optional(),
    reason: z.string().optional(),
  })
  .superRefine((c, ctx) => {
    if (c.status === 'PASS' && !c.artifact?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['artifact'], message: 'PASS requires an artifact reference' });
    }
    if (c.status !== 'PASS' && !c.reason?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: `${c.status} requires a reason` });
    }
  });
export type EvidenceCriterion = z.infer<typeof EvidenceCriterion>;

/** Evidence report produced by the verification runner, bound to a commit SHA. */
export const EvidenceReport = z.object({
  task_id: z.string().min(1),
  commit: z.string().min(1),
  environment: z.string().min(1),
  criteria: z.array(EvidenceCriterion).min(1),
  overall: GateStatus,
});
export type EvidenceReport = z.infer<typeof EvidenceReport>;
