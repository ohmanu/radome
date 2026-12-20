import type { AgentRun, StateWorkflowFile } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import type { GateEval } from './flows.ts';
import {
  overBudget,
  planStep,
  type JobKind,
  type ScheduleInput,
  spentBudget,
  effectiveBudget,
  suggestedBudget,
  DEFAULT_BUDGET,
} from './schedule.ts';
import { compileWorkflow } from './workflow.ts';

const def: StateWorkflowFile = {
  name: 'feature',
  states: ['NEW', 'PLANNED', 'IMPLEMENTING', 'VERIFYING', 'REVIEWING', 'READY_FOR_MR', 'BLOCKED', 'FAILED'],
  transitions: {
    NEW: { next: 'PLANNED', agent: 'analyst', artifacts: ['brief'] },
    PLANNED: {
      next: 'IMPLEMENTING',
      agent: 'architect',
      gates: ['scope_approved'],
      artifacts: ['task-manifest', 'adr'],
    },
    IMPLEMENTING: {
      next: 'VERIFYING',
      agent: '${manifest.workers}',
      gates: ['commit_available', 'compile', 'tests'],
    },
    VERIFYING: { next: 'REVIEWING', agent: 'verifier', gates: ['mandatory_criteria_pass', 'reproduced'] },
    REVIEWING: {
      next: 'READY_FOR_MR',
      agent: 'reviewer',
      gates: ['no_blocking_findings', 'ci_pass_on_final_sha'],
    },
  },
  on_failure: { retry_state: 'IMPLEMENTING', max_retries: 2, otherwise: 'BLOCKED' },
  merge: 'human_approval_required',
};
const wf = compileWorkflow(def);
const spike = compileWorkflow({
  ...def,
  name: 'spike',
  transitions: {
    ...def.transitions,
    VERIFYING: { next: 'REVIEWING', agent: 'architect', gates: ['report_available'] },
  },
});

const g = (
  gate: string,
  status: GateEval['status'],
  by: GateEval['by'] = 'daemon',
  detail = '',
): GateEval => ({
  gate,
  status,
  by,
  detail,
});
const input = (state: string, gates: GateEval[], over: Partial<ScheduleInput> = {}): ScheduleInput => ({
  wf,
  state,
  gates,
  artifacts: new Set(['brief', 'task-manifest', 'adr']),
  mr: { exists: true, behind: false },
  needsFix: false,
  tried: new Set(),
  ...over,
});
const tried = (...j: JobKind[]) => new Set<JobKind>(j);

describe('planStep (ADR-0012)', () => {
  it('writes what the state declares before anything else', () => {
    expect(planStep(input('NEW', [], { artifacts: new Set() }))).toEqual({
      kind: 'job',
      job: 'analyze',
      why: 'falta brief',
    });
    expect(
      planStep(
        input('PLANNED', [g('scope_approved', 'PASS')], { artifacts: new Set(['brief', 'task-manifest']) }),
      ),
    ).toEqual({
      kind: 'job',
      job: 'architect',
      why: 'falta adr',
    });
    expect(planStep(input('NEW', [], { artifacts: new Set(), tried: tried('analyze') }))).toEqual({
      kind: 'block',
      reason: 'falta brief: ya se intentó (analyze) y sigue faltando',
    });
  });

  it('advances when every gate passes or one fails', () => {
    expect(planStep(input('NEW', []))).toEqual({ kind: 'advance' });
    expect(
      planStep(
        input('IMPLEMENTING', [g('commit_available', 'PASS'), g('compile', 'FAIL'), g('tests', 'BLOCKED')]),
      ),
    ).toEqual({ kind: 'advance' });
  });

  it('has the worker implement, then fix, and the runner verify', () => {
    const impl = [g('commit_available', 'BLOCKED'), g('compile', 'BLOCKED'), g('tests', 'BLOCKED')];
    expect(planStep(input('IMPLEMENTING', impl))).toMatchObject({ kind: 'job', job: 'implement' });
    expect(planStep(input('IMPLEMENTING', impl, { tried: tried('implement') }))).toMatchObject({
      kind: 'block',
    });
    const verify = [g('commit_available', 'PASS'), g('compile', 'BLOCKED'), g('tests', 'BLOCKED')];
    expect(planStep(input('IMPLEMENTING', verify))).toMatchObject({ kind: 'job', job: 'verify' });
    expect(planStep(input('IMPLEMENTING', verify, { needsFix: true }))).toEqual({
      kind: 'job',
      job: 'implement',
      why: 'arreglar lo que falló',
    });
    // Fixing is the worker's job only.
    expect(
      planStep(
        input('VERIFYING', [g('mandatory_criteria_pass', 'BLOCKED'), g('reproduced', 'PASS', 'person')], {
          needsFix: true,
        }),
      ),
    ).toMatchObject({ job: 'verify' });
  });

  it('asks a person for their gates, after any job the daemon can do', () => {
    expect(
      planStep(
        input('VERIFYING', [
          g('reproduced', 'BLOCKED', 'person', 'lo confirma una persona'),
          g('mandatory_criteria_pass', 'BLOCKED'),
        ]),
      ),
    ).toMatchObject({ job: 'verify' });
    expect(
      planStep(
        input('VERIFYING', [g('mandatory_criteria_pass', 'PASS'), g('reproduced', 'BLOCKED', 'person', 'x')]),
      ),
    ).toEqual({ kind: 'ask', reason: 'reproduced: x' });
    expect(planStep(input('PLANNED', [g('scope_approved', 'BLOCKED', 'person', 'apruébalo')]))).toEqual({
      kind: 'ask',
      reason: 'scope_approved: apruébalo',
    });
    expect(planStep(input('PLANNED', [g('scope_approved', 'BLOCKED')]))).toMatchObject({ job: 'analyze' });
  });

  it('reviews, leaves the MR to a person, pushes and waits for CI', () => {
    const rev = (ci: GateEval) => [g('no_blocking_findings', 'BLOCKED'), ci];
    expect(planStep(input('REVIEWING', rev(g('ci_pass_on_final_sha', 'BLOCKED'))))).toMatchObject({
      job: 'review',
    });
    const ci = [
      g('no_blocking_findings', 'PASS'),
      g('ci_pass_on_final_sha', 'BLOCKED', 'daemon', 'en curso: ci'),
    ];
    expect(planStep(input('REVIEWING', ci, { mr: { exists: false, behind: false } }))).toEqual({
      kind: 'ask',
      reason: 'abrir la MR necesita tu aprobación: rad mr create',
    });
    expect(planStep(input('REVIEWING', ci, { mr: { exists: true, behind: true } }))).toMatchObject({
      job: 'push',
    });
    expect(planStep(input('REVIEWING', ci))).toEqual({ kind: 'wait', reason: 'en curso: ci' });
  });

  it('has the architect write a spike report, and asks about gates it does not know', () => {
    expect(planStep(input('VERIFYING', [g('report_available', 'BLOCKED')], { wf: spike }))).toMatchObject({
      job: 'architect',
    });
    const odd = compileWorkflow({
      ...def,
      transitions: { ...def.transitions, NEW: { next: 'PLANNED', agent: 'analyst', gates: ['raro'] } },
    });
    expect(planStep(input('NEW', [g('raro', 'BLOCKED', 'daemon', 'no sé')], { wf: odd }))).toEqual({
      kind: 'ask',
      reason: 'raro: no sé',
    });
  });

  it('does nothing for finished or BLOCKED runs', () => {
    expect(planStep(input('BLOCKED', []))).toEqual({ kind: 'idle' });
    expect(planStep(input('READY_FOR_MR', []))).toEqual({ kind: 'idle' });
  });
});

describe('overBudget', () => {
  it('cuts on tokens or minutes', () => {
    expect(overBudget({ tokens: 100, minutes: 10 }, { tokens: 50, minutes: 5 })).toBeUndefined();
    expect(overBudget({ tokens: 100, minutes: 10 }, { tokens: 150, minutes: 5 })).toBe(
      'presupuesto agotado: 150 tokens de 100',
    );
    expect(overBudget({ tokens: 100, minutes: 10 }, { tokens: 0, minutes: 12.4 })).toBe(
      'presupuesto agotado: 12 min de 10',
    );
  });
});

describe('spentBudget', () => {
  const t = (min: number) => new Date(Date.UTC(2026, 11, 17, 22, 0) + min * 60_000).toISOString();
  const agent = (o: {
    cwd?: string;
    state: AgentRun['state'];
    from: number;
    to: number;
    tokens?: number;
  }) => ({
    cwd: o.cwd ?? '/wt',
    state: o.state,
    startedAt: t(o.from),
    updatedAt: t(o.to),
    ...(o.tokens ? { usage: { input: o.tokens, output: 0, cacheRead: 0, cacheWrite: 0 } } : {}),
  });

  it('counts the agents working time, not the time spent waiting for a person', () => {
    const since = Date.parse(t(0));
    const now = Date.parse(t(120));
    const s = spentBudget(
      [
        agent({ state: 'done', from: 0, to: 10, tokens: 500 }), // analysis, then 80 min waiting for scope
        agent({ state: 'thinking', from: 90, to: 95, tokens: 300 }), // the worker, still running
        agent({ cwd: '/otro', state: 'done', from: 0, to: 60, tokens: 9_000 }),
        agent({ state: 'done', from: -30, to: -1, tokens: 9_000 }), // before the window
      ],
      '/wt',
      since,
      now,
    );
    expect(s).toEqual({ tokens: 800, minutes: 40 });
  });
});

describe('effectiveBudget and suggestedBudget', () => {
  it('lets a manifest ask for less than the policy, never for more', () => {
    const policy = { tokens: 1_500_000, minutes: 120 };
    expect(effectiveBudget({ tokens: 400_000, minutes: 200 }, policy)).toEqual({
      tokens: 400_000,
      minutes: 120,
    });
    expect(effectiveBudget({ tokens: 9_000_000, minutes: 30 }, policy)).toEqual({
      tokens: 1_500_000,
      minutes: 30,
    });
    expect(effectiveBudget(undefined, policy)).toEqual(policy);
    expect(effectiveBudget(undefined, undefined)).toEqual(DEFAULT_BUDGET);
  });

  it('scales the proposal by risk, rounded, as a share of the ceiling', () => {
    expect(suggestedBudget('low')).toEqual({ tokens: 500_000, minutes: 45 });
    expect(suggestedBudget('medium')).toEqual({ tokens: 1_000_000, minutes: 75 });
    expect(suggestedBudget('high')).toEqual({ tokens: 1_500_000, minutes: 120 });
    expect(suggestedBudget('low', { tokens: 60_000, minutes: 20 })).toEqual({ tokens: 50_000, minutes: 15 });
  });
});
