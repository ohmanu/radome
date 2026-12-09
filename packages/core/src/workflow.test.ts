import type { StateWorkflowFile, StepWorkflowFile } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import type { WorkflowRun } from './workflow.ts';
import {
  agentFor,
  compileWorkflow,
  evaluateSteps,
  isFinal,
  requiredGates,
  resume,
  startRun,
  step,
  WorkflowError,
} from './workflow.ts';

const feature: StateWorkflowFile = {
  name: 'feature',
  states: ['NEW', 'PLANNED', 'IMPLEMENTING', 'VERIFYING', 'READY_FOR_MR', 'BLOCKED', 'FAILED'],
  transitions: {
    NEW: { next: 'PLANNED', agent: 'analyst', artifacts: ['brief'] },
    PLANNED: { next: 'IMPLEMENTING', agent: 'orchestrator', gates: ['scope_approved'] },
    IMPLEMENTING: { next: 'VERIFYING', agent: 'backend', gates: ['compile', 'tests'] },
    VERIFYING: {
      next: 'READY_FOR_MR',
      agent: 'verifier',
      gates: ['mandatory_criteria_pass'],
      alternatives: { abandon: 'FAILED' },
    },
  },
  on_failure: { retry_state: 'IMPLEMENTING', max_retries: 2, otherwise: 'BLOCKED' },
  on_missing_precondition: 'BLOCKED',
  on_cross_cutting_impact: {
    insert_before: 'IMPLEMENTING',
    agent: 'architect',
    skill: 'architecture-impact',
  },
  merge: 'human_approval_required',
};

describe('compileWorkflow', () => {
  it('compiles a valid workflow and starts at the first state', () => {
    const wf = compileWorkflow(feature);
    expect(startRun(wf)).toEqual({ state: 'NEW', retries: 0, history: [] });
    expect(isFinal(wf, 'READY_FOR_MR')).toBe(true);
    expect(isFinal(wf, 'BLOCKED')).toBe(false);
    expect(isFinal(wf, 'NEW')).toBe(false);
  });

  it('rejects references to unknown states', () => {
    const bad = {
      ...feature,
      transitions: {
        ...feature.transitions,
        NEW: { next: 'NOPE', agent: 'analyst', alternatives: { x: 'GONE' } },
      },
    };
    expect(() => compileWorkflow(bad)).toThrow(/unknown state NOPE.*unknown state GONE/);
    expect(() =>
      compileWorkflow({ ...feature, on_failure: { ...feature.on_failure, otherwise: 'LIMBO' } }),
    ).toThrow(WorkflowError);
    expect(() => compileWorkflow({ ...feature, on_missing_precondition: 'X' })).toThrow(
      /on_missing_precondition/,
    );
    expect(() =>
      compileWorkflow({
        ...feature,
        on_cross_cutting_impact: { insert_before: 'Y', agent: 'architect', skill: 's' },
      }),
    ).toThrow(/insert_before/);
    expect(() => compileWorkflow({ ...feature, states: ['READY_FOR_MR', ...feature.states] })).toThrow(
      /initial state/,
    );
  });
});

describe('step', () => {
  const wf = compileWorkflow(feature);

  it('advances through gates to READY_FOR_MR', () => {
    let run = startRun(wf);
    run = step(wf, run).run;
    run = step(wf, run, { gates: { scope_approved: 'PASS' } }).run;
    run = step(wf, run, { gates: { compile: 'PASS', tests: 'PASS' } }).run;
    const last = step(wf, run, { gates: { mandatory_criteria_pass: 'PASS' } });
    expect(last.outcome).toEqual({ kind: 'advanced', to: 'READY_FOR_MR' });
    expect(last.run.history.map((h) => h.to)).toEqual([
      'PLANNED',
      'IMPLEMENTING',
      'VERIFYING',
      'READY_FOR_MR',
    ]);
    expect(step(wf, last.run).outcome).toEqual({ kind: 'final', state: 'READY_FOR_MR' });
  });

  it('blocks on a missing precondition and resumes where it stopped', () => {
    const planned = step(wf, startRun(wf)).run;
    const blocked = step(wf, planned, { gates: {} });
    expect(blocked.outcome).toEqual({
      kind: 'blocked',
      to: 'BLOCKED',
      reason: 'missing precondition: scope_approved',
      gates: ['scope_approved'],
    });
    expect(() => step(wf, blocked.run)).toThrow(/BLOCKED/);
    const resumed = resume(blocked.run, 'human approved scope');
    expect(resumed.state).toBe('PLANNED');
    expect(resumed.blockedFrom).toBeUndefined();
    expect(() => resume(resumed)).toThrow(/not BLOCKED/);
  });

  it('retries failed gates and blocks when retries are exhausted', () => {
    let run: WorkflowRun = { state: 'IMPLEMENTING', retries: 0, history: [] };
    const fail = { gates: { compile: 'PASS', tests: 'FAIL' } } as const;
    let r = step(wf, run, fail);
    expect(r.outcome).toEqual({ kind: 'retry', to: 'IMPLEMENTING', attempt: 1, failed: ['tests'] });
    r = step(wf, r.run, fail);
    expect(r.outcome).toMatchObject({ kind: 'retry', attempt: 2 });
    r = step(wf, r.run, fail);
    expect(r.outcome).toEqual({
      kind: 'blocked',
      to: 'BLOCKED',
      reason: 'retries exhausted: tests',
      gates: ['tests'],
    });
    expect(r.run.blockedFrom).toBe('IMPLEMENTING');
    run = resume(r.run);
    expect(step(wf, run, { gates: { compile: 'PASS', tests: 'PASS' } }).run.retries).toBe(0);
  });

  it('can exhaust retries into a non-BLOCKED state and default missing preconditions to BLOCKED', () => {
    const toFailed = compileWorkflow({
      ...feature,
      on_failure: { retry_state: 'IMPLEMENTING', max_retries: 0, otherwise: 'FAILED' },
    });
    const r = step(
      toFailed,
      { state: 'IMPLEMENTING', retries: 0, history: [] },
      { gates: { compile: 'FAIL' } },
    );
    expect(r.run.state).toBe('FAILED');
    expect(r.run.blockedFrom).toBeUndefined();
    const { on_missing_precondition: _, ...rest } = feature;
    const noPolicy = compileWorkflow(rest);
    expect(step(noPolicy, { state: 'PLANNED', retries: 0, history: [] }).run.state).toBe('BLOCKED');
    const toFailedMissing = compileWorkflow({ ...feature, on_missing_precondition: 'FAILED' });
    expect(
      step(toFailedMissing, { state: 'PLANNED', retries: 0, history: [] }).run.blockedFrom,
    ).toBeUndefined();
  });

  it('takes named alternatives and rejects unknown ones', () => {
    const run = { state: 'VERIFYING', retries: 0, history: [] };
    expect(step(wf, run, { alternative: 'abandon' }).outcome).toEqual({
      kind: 'alternative',
      to: 'FAILED',
      name: 'abandon',
    });
    expect(() => step(wf, run, { alternative: 'teleport' })).toThrow(/no alternative/);
  });
});

describe('helpers', () => {
  const wf = compileWorkflow(feature);
  it('lists required gates and inserts the architect for cross-cutting changes', () => {
    expect(requiredGates(wf, 'IMPLEMENTING')).toEqual(['compile', 'tests']);
    expect(requiredGates(wf, 'READY_FOR_MR')).toEqual([]);
    expect(agentFor(wf, 'PLANNED')).toBe('orchestrator');
    expect(agentFor(wf, 'PLANNED', { crossCutting: true })).toBe('architect');
    expect(agentFor(wf, 'NEW', { crossCutting: true })).toBe('analyst');
    expect(agentFor(wf, 'READY_FOR_MR')).toBeUndefined();
  });
});

describe('evaluateSteps (mr-validate)', () => {
  const mr: StepWorkflowFile = {
    name: 'mr-validate',
    steps: [
      { id: 'conflicts', check: 'no_merge_conflicts', on_fail: 'rad branch sync' },
      { id: 'ci', check: 'ci_pass_on_head_sha', on_fail: 'rad mr status --ci' },
    ],
    result: 'READY_TO_MERGE_BY_HUMAN',
  };
  it('points at the first non-passing step with its action', () => {
    const r = evaluateSteps(mr, { conflicts: 'PASS' });
    expect(r.ready).toBe(false);
    expect(r.next).toEqual({
      id: 'ci',
      check: 'ci_pass_on_head_sha',
      status: 'PENDING',
      action: 'rad mr status --ci',
    });
  });
  it('is ready when every step passes', () => {
    expect(evaluateSteps(mr, { conflicts: 'PASS', ci: 'PASS' })).toMatchObject({
      ready: true,
      result: 'READY_TO_MERGE_BY_HUMAN',
    });
  });
});
