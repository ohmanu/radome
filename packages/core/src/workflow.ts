import type { GateStatus, StateWorkflowFile, StepWorkflowFile } from '@radome/protocol';

/** A compiled workflow: the YAML state machine plus integrity checks. */
export interface Workflow {
  readonly name: string;
  readonly states: ReadonlySet<string>;
  readonly initial: string;
  readonly def: StateWorkflowFile;
}

export interface WorkflowRun {
  state: string;
  retries: number;
  /** State to return to when a BLOCKED run is resumed. */
  blockedFrom?: string;
  history: { from: string; to: string; reason: string }[];
}

export type StepInput = {
  /** Result of every gate evaluated for the current state. Missing gates count as not evaluated. */
  gates?: Readonly<Record<string, GateStatus>>;
  /** Take a named alternative exit (e.g. `not_reproduced`). */
  alternative?: string;
};

export type StepOutcome =
  | { kind: 'advanced'; to: string }
  | { kind: 'alternative'; to: string; name: string }
  | { kind: 'retry'; to: string; attempt: number; failed: string[] }
  | { kind: 'blocked'; to: string; reason: string; gates: string[] }
  | { kind: 'final'; state: string };

export class WorkflowError extends Error {}

export const BLOCKED = 'BLOCKED';

export function compileWorkflow(def: StateWorkflowFile): Workflow {
  const states = new Set(def.states);
  const problems: string[] = [];
  const must = (s: string, where: string) => {
    if (!states.has(s)) problems.push(`${where}: unknown state ${s}`);
  };
  for (const [from, t] of Object.entries(def.transitions)) {
    must(from, 'transitions');
    must(t.next, `transitions.${from}.next`);
    for (const [name, to] of Object.entries(t.alternatives ?? {}))
      must(to, `transitions.${from}.alternatives.${name}`);
  }
  must(def.on_failure.retry_state, 'on_failure.retry_state');
  must(def.on_failure.otherwise, 'on_failure.otherwise');
  if (def.on_missing_precondition) must(def.on_missing_precondition, 'on_missing_precondition');
  if (def.on_cross_cutting_impact)
    must(def.on_cross_cutting_impact.insert_before, 'on_cross_cutting_impact.insert_before');
  const initial = def.states[0];
  if (initial === undefined || !def.transitions[initial])
    problems.push(`initial state ${initial ?? '?'} has no transition`);
  if (problems.length) throw new WorkflowError(`workflow ${def.name}: ${problems.join('; ')}`);
  return { name: def.name, states, initial: initial as string, def };
}

export function startRun(wf: Workflow): WorkflowRun {
  return { state: wf.initial, retries: 0, history: [] };
}

export function isFinal(wf: Workflow, state: string): boolean {
  return state !== BLOCKED && !wf.def.transitions[state];
}

/** Gates the current state must pass before leaving it. */
export function requiredGates(wf: Workflow, state: string): string[] {
  return [...(wf.def.transitions[state]?.gates ?? [])];
}

/** Agent that works the current state; the architect is inserted when the change is cross-cutting. */
export function agentFor(
  wf: Workflow,
  state: string,
  opts: { crossCutting?: boolean } = {},
): string | undefined {
  const t = wf.def.transitions[state];
  if (!t) return undefined;
  const cc = wf.def.on_cross_cutting_impact;
  if (opts.crossCutting && cc && t.next === cc.insert_before) return cc.agent;
  return t.agent;
}

function move(run: WorkflowRun, to: string, reason: string, patch: Partial<WorkflowRun> = {}): WorkflowRun {
  return { ...run, ...patch, state: to, history: [...run.history, { from: run.state, to, reason }] };
}

/** Advance a run one step. Pure: returns the new run and what happened. */
export function step(
  wf: Workflow,
  run: WorkflowRun,
  input: StepInput = {},
): { run: WorkflowRun; outcome: StepOutcome } {
  if (run.state === BLOCKED) throw new WorkflowError('run is BLOCKED: resume it first');
  const t = wf.def.transitions[run.state];
  if (!t) return { run, outcome: { kind: 'final', state: run.state } };

  if (input.alternative !== undefined) {
    const to = t.alternatives?.[input.alternative];
    if (!to) throw new WorkflowError(`${run.state} has no alternative ${input.alternative}`);
    return {
      run: move(run, to, `alternative:${input.alternative}`),
      outcome: { kind: 'alternative', to, name: input.alternative },
    };
  }

  const gates = input.gates ?? {};
  const required = t.gates ?? [];
  const failed = required.filter((g) => gates[g] === 'FAIL');
  if (failed.length) {
    const { retry_state, max_retries, otherwise } = wf.def.on_failure;
    // A failure before the retry state (a rejected scope) has nothing to retry: it goes to a person.
    const early = wf.def.states.indexOf(run.state) < wf.def.states.indexOf(retry_state);
    if (!early && run.retries < max_retries) {
      const attempt = run.retries + 1;
      return {
        run: move(run, retry_state, `retry ${attempt}: ${failed.join(', ')}`, { retries: attempt }),
        outcome: { kind: 'retry', to: retry_state, attempt, failed },
      };
    }
    const reason = early ? `failed: ${failed.join(', ')}` : `retries exhausted: ${failed.join(', ')}`;
    return {
      run: move(run, otherwise, reason, otherwise === BLOCKED ? { blockedFrom: run.state } : {}),
      outcome: { kind: 'blocked', to: otherwise, reason, gates: failed },
    };
  }

  const pending = required.filter((g) => gates[g] !== 'PASS');
  if (pending.length) {
    const to = wf.def.on_missing_precondition ?? BLOCKED;
    const reason = `missing precondition: ${pending.join(', ')}`;
    return {
      run: move(run, to, reason, to === BLOCKED ? { blockedFrom: run.state } : {}),
      outcome: { kind: 'blocked', to, reason, gates: pending },
    };
  }

  return {
    run: move(run, t.next, 'gates passed', { retries: 0 }),
    outcome: { kind: 'advanced', to: t.next },
  };
}

/** Return a BLOCKED run to the state it was blocked in (after a human decision). */
export function resume(run: WorkflowRun, reason = 'resumed'): WorkflowRun {
  if (run.state !== BLOCKED || !run.blockedFrom) throw new WorkflowError('run is not BLOCKED');
  const { blockedFrom: to, ...rest } = run;
  return move(rest, to, reason);
}

export type StepStatus = { id: string; check: string; status: GateStatus | 'PENDING'; action?: string };

/** Ordered gate checklist (mr-validate): the first non-PASS step carries the suggested action. */
export function evaluateSteps(
  wf: StepWorkflowFile,
  results: Readonly<Record<string, GateStatus>>,
): { steps: StepStatus[]; ready: boolean; next?: StepStatus; result?: string } {
  const steps: StepStatus[] = wf.steps.map((s) => {
    const status = results[s.id] ?? 'PENDING';
    return status === 'PASS'
      ? { id: s.id, check: s.check, status }
      : { id: s.id, check: s.check, status, action: s.on_fail };
  });
  const next = steps.find((s) => s.status !== 'PASS');
  return next ? { steps, ready: false, next } : { steps, ready: true, result: wf.result };
}
