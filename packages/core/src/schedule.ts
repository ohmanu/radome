/**
 * The scheduler's decisions (RF-M3-03/05, ADR-0012). Pure: given a run, its evaluated gates and
 * what is on disk, say what to do next. The daemon runs the job, then asks again.
 */
import type { AgentRun } from '@radome/protocol';
import { isRunning } from './agents.ts';
import type { GateEval } from './flows.ts';
import { agentFor, isFinal, type Workflow } from './workflow.ts';

export type JobKind = 'analyze' | 'architect' | 'implement' | 'verify' | 'review' | 'push';

export type SchedulerStep =
  /** Gates all pass, or one fails: let the workflow move. */
  | { kind: 'advance' }
  | { kind: 'job'; job: JobKind; why: string }
  /** A person has to act (approve a gate, open the MR); the run waits. */
  | { kind: 'ask'; reason: string }
  /** Something outside is on its way (CI): check again later. */
  | { kind: 'wait'; reason: string }
  /** The job for this was already tried and it is still missing: BLOCKED. */
  | { kind: 'block'; reason: string }
  | { kind: 'idle' };

export interface ScheduleInput {
  wf: Workflow;
  state: string;
  gates: readonly GateEval[];
  /** Artifacts present in the task folder: brief, plan, task-manifest, adr, report. */
  artifacts: ReadonlySet<string>;
  mr: { exists: boolean; behind: boolean };
  /** The last retry sent the run back here and HEAD has not changed since: a worker must fix it. */
  needsFix: boolean;
  /** Jobs already run in this visit to the state. */
  tried: ReadonlySet<JobKind>;
}

const WORKERS = '${manifest.workers}';
const RUNNER = new Set([
  'compile',
  'lint',
  'tests',
  'architecture',
  'runtime',
  'security',
  'mandatory_criteria_pass',
  'regression_test_passes',
]);
/** Which job writes each artifact a transition declares. */
const ARTIFACT_JOB: Readonly<Record<string, JobKind>> = {
  brief: 'analyze',
  plan: 'analyze',
  'task-manifest': 'analyze',
  adr: 'architect',
  report: 'architect',
};

export function planStep(i: ScheduleInput): SchedulerStep {
  if (i.state === 'BLOCKED' || isFinal(i.wf, i.state)) return { kind: 'idle' };
  const job = (j: JobKind, why: string): SchedulerStep =>
    i.tried.has(j)
      ? { kind: 'block', reason: `${why}: ya se intentó (${j}) y sigue faltando` }
      : { kind: 'job', job: j, why };

  // The state's own output first: a transition that declares artifacts needs them.
  const t = i.wf.def.transitions[i.state];
  for (const a of t?.artifacts ?? []) {
    const j = ARTIFACT_JOB[a];
    if (j && !i.artifacts.has(a)) return job(j, `falta ${a}`);
  }
  if (i.needsFix && agentFor(i.wf, i.state) === WORKERS) return job('implement', 'arreglar lo que falló');

  const pending = i.gates.filter((g) => g.status !== 'PASS');
  if (!pending.length || pending.some((g) => g.status === 'FAIL')) return { kind: 'advance' };

  const commitReady = !i.gates.some((g) => g.gate === 'commit_available' && g.status !== 'PASS');
  let ask: SchedulerStep | undefined;
  let wait: SchedulerStep | undefined;
  for (const g of pending) {
    if (g.by === 'person') {
      ask ??= { kind: 'ask', reason: `${g.gate}: ${g.detail}` };
      continue;
    }
    if (g.gate === 'commit_available') return job('implement', 'la rama no tiene el trabajo');
    if (RUNNER.has(g.gate)) {
      if (commitReady) return job('verify', `${g.gate} sin evidencia del último commit`);
      continue;
    }
    if (g.gate === 'no_blocking_findings') return job('review', 'falta la revisión del último commit');
    if (g.gate === 'report_available') return job('architect', 'falta el informe');
    if (g.gate === 'scope_approved') return job('analyze', 'falta el manifiesto');
    if (g.gate === 'ci_pass_on_final_sha') {
      if (!i.mr.exists) ask ??= { kind: 'ask', reason: 'abrir la MR necesita tu aprobación: rad mr create' };
      else if (i.mr.behind) return job('push', 'la MR no tiene el último commit');
      else wait ??= { kind: 'wait', reason: g.detail };
      continue;
    }
    ask ??= { kind: 'ask', reason: `${g.gate}: ${g.detail}` };
  }
  return ask ?? wait ?? { kind: 'idle' };
}

/** What a run may spend (manifest budget, else the policy's), and what it has spent. */
export interface Budget {
  tokens: number;
  minutes: number;
}

/**
 * What the agents that worked in a checkout spent since the budget window opened. Minutes are the
 * agents' working time, not the clock: a run waiting for a person (a gate, the MR) or for CI spends
 * nothing.
 */
export function spentBudget(
  agents: Iterable<Pick<AgentRun, 'cwd' | 'state' | 'startedAt' | 'updatedAt' | 'usage'>>,
  cwd: string,
  since: number,
  now: number,
): Budget {
  let tokens = 0;
  let ms = 0;
  for (const a of agents) {
    const start = Date.parse(a.startedAt);
    if (a.cwd !== cwd || start < since) continue;
    if (a.usage) tokens += a.usage.input + a.usage.output;
    ms += Math.max(0, (isRunning(a.state) ? now : Date.parse(a.updatedAt)) - start);
  }
  return { tokens, minutes: ms / 60_000 };
}

/** What a task may spend when the policy says nothing (kit/policy.yaml, measured in the F6 demo). */
export const DEFAULT_BUDGET: Budget = { tokens: 1_500_000, minutes: 120 };

/**
 * What a run may spend: the manifest's budget, never above the policy's. The policy is a ceiling a
 * person sets for the project; a manifest, written by an agent, can only ask for less.
 */
export function effectiveBudget(manifest: Budget | undefined, policy: Budget | undefined): Budget {
  const ceiling = policy ?? DEFAULT_BUDGET;
  if (!manifest) return ceiling;
  return {
    tokens: Math.min(manifest.tokens, ceiling.tokens),
    minutes: Math.min(manifest.minutes, ceiling.minutes),
  };
}

/**
 * The budget to propose for a task by its risk, as a share of the ceiling. Measured in the F6
 * demo: one Codex worker pass spends 150–230 k tokens outside the cache; a healthy task (analysis,
 * one to three worker passes, review) 0.3–0.7 M.
 */
export function suggestedBudget(risk: 'low' | 'medium' | 'high', ceiling: Budget = DEFAULT_BUDGET): Budget {
  const share = { low: 1 / 3, medium: 2 / 3, high: 1 }[risk];
  const round = (n: number, step: number) => Math.max(step, Math.round(n / step) * step);
  return { tokens: round(ceiling.tokens * share, 50_000), minutes: round(ceiling.minutes * share, 15) };
}

export function overBudget(limit: Budget, spent: Budget): string | undefined {
  if (spent.tokens > limit.tokens) return `presupuesto agotado: ${spent.tokens} tokens de ${limit.tokens}`;
  if (spent.minutes > limit.minutes)
    return `presupuesto agotado: ${Math.round(spent.minutes)} min de ${limit.minutes}`;
  return undefined;
}
