import type { MergeRequest, StateWorkflowFile, StoredEvent } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import {
  advanceFlow,
  applyFlowEvent,
  emptyFlows,
  evaluateGates,
  flowKey,
  isPersonGate,
  nextAction,
  replayFlows,
  workflowFor,
  type FlowFacts,
  type FlowRun,
} from './flows.ts';
import { compileWorkflow } from './workflow.ts';

const feature: StateWorkflowFile = {
  name: 'feature',
  states: ['NEW', 'PLANNED', 'IMPLEMENTING', 'VERIFYING', 'REVIEWING', 'READY_FOR_MR', 'BLOCKED', 'FAILED'],
  transitions: {
    NEW: { next: 'PLANNED', agent: 'analyst', skill: 'intake' },
    PLANNED: { next: 'IMPLEMENTING', agent: 'orchestrator', gates: ['scope_approved'] },
    IMPLEMENTING: {
      next: 'VERIFYING',
      agent: '${manifest.workers}',
      gates: ['commit_available', 'compile', 'lint', 'tests'],
    },
    VERIFYING: { next: 'REVIEWING', agent: 'verifier', gates: ['mandatory_criteria_pass'] },
    REVIEWING: {
      next: 'READY_FOR_MR',
      agent: 'reviewer',
      gates: ['no_blocking_findings', 'ci_pass_on_final_sha'],
    },
  },
  on_failure: { retry_state: 'IMPLEMENTING', max_retries: 1, otherwise: 'BLOCKED' },
  on_missing_precondition: 'BLOCKED',
  merge: 'human_approval_required',
};
const wf = compileWorkflow(feature);
const bug = compileWorkflow({
  ...feature,
  name: 'bug',
  states: [...feature.states, 'NOT_REPRODUCED'],
  transitions: {
    ...feature.transitions,
    NEW: {
      next: 'IMPLEMENTING',
      agent: 'verifier',
      gates: ['reproduced_on_affected_version'],
      alternatives: { not_reproduced: 'NOT_REPRODUCED' },
    },
  },
});

const sha = 'c'.repeat(40);
let seq = 0;
const ev = (e: Record<string, unknown>) =>
  ({ seq: ++seq, ts: `2026-12-17T10:00:${String(seq).padStart(2, '0')}Z`, ...e }) as StoredEvent;

const facts = (over: Partial<FlowFacts> = {}): FlowFacts => ({
  headSha: sha,
  ahead: 1,
  dirty: [],
  manifest: { approval: 'approved', mandatory: ['AC1'] },
  scopeApprovalRequired: true,
  environment: 'isolated-test',
  evidence: {
    state: 'found',
    report: {
      task_id: '7',
      commit: sha,
      environment: 'isolated-test',
      overall: 'PASS',
      criteria: [
        { id: 'gate:compile', status: 'PASS', artifact: 'a' },
        { id: 'gate:lint', status: 'PASS', artifact: 'a' },
        { id: 'gate:tests:api', status: 'PASS', artifact: 'a' },
        { id: 'gate:tests:web', status: 'PASS', artifact: 'a' },
        { id: 'AC1', status: 'PASS', artifact: 'a' },
      ],
    },
  },
  review: { state: 'found', sha, blockers: 0, important: 0, minor: 1, verdict: 'APTO' },
  mr: null,
  artifacts: new Set(),
  ...over,
});
const at = (state: string, attested: FlowRun['attested'] = {}) => ({ state, attested });
const statuses = (g: { gate: string; status: string }[]) =>
  Object.fromEntries(g.map((x) => [x.gate, x.status]));

describe('flow runs as a projection of events', () => {
  it('starts, moves, blocks, records decisions and resumes', () => {
    const repo = 'C:/r';
    const events = [
      ev({
        type: 'workflow.started',
        taskId: '7',
        repo,
        root: 'C:/r/.radome/worktrees/feat-7',
        workflow: 'feature',
        state: 'NEW',
        branch: 'feat/7-x',
      }),
      ev({
        type: 'workflow.transition',
        taskId: '7',
        repo,
        from: 'NEW',
        to: 'PLANNED',
        reason: 'gates passed',
        retries: 0,
      }),
      ev({
        type: 'approval.resolved',
        taskId: '7',
        repo,
        gate: 'scope_approved',
        approved: true,
        note: 'ok',
      }),
    ];
    let s = replayFlows(events);
    let run = s.runs.get(flowKey(repo, '7'))!;
    expect(run).toMatchObject({
      state: 'PLANNED',
      workflow: 'feature',
      branch: 'feat/7-x',
      attested: { scope_approved: { approved: true, note: 'ok' } },
    });
    // Events without repo find the only run of the task.
    s = applyFlowEvent(
      s,
      ev({ type: 'workflow.transition', taskId: '7', from: 'PLANNED', to: 'BLOCKED', reason: 'r' }),
    );
    s = applyFlowEvent(s, ev({ type: 'approval.requested', taskId: '7', reason: 'retries exhausted: lint' }));
    run = s.runs.get(flowKey(repo, '7'))!;
    expect(run).toMatchObject({
      state: 'BLOCKED',
      blockedFrom: 'PLANNED',
      pending: 'retries exhausted: lint',
      attested: {},
    });
    s = applyFlowEvent(
      s,
      ev({
        type: 'workflow.transition',
        taskId: '7',
        repo,
        from: 'BLOCKED',
        to: 'PLANNED',
        reason: 'reanudada',
        retries: 0,
      }),
    );
    run = s.runs.get(flowKey(repo, '7'))!;
    expect(run.blockedFrom).toBeUndefined();
    expect(run.pending).toBeUndefined();
    expect(run.history.map((h) => h.to)).toEqual(['PLANNED', 'BLOCKED', 'PLANNED']);
    // Unknown tasks and unrelated events change nothing.
    expect(applyFlowEvent(s, ev({ type: 'workflow.transition', taskId: '9', from: 'a', to: 'b' }))).toBe(s);
    expect(applyFlowEvent(s, ev({ type: 'approval.resolved', taskId: '7', approved: true }))).toBe(s);
    expect(applyFlowEvent(emptyFlows(), ev({ type: 'session.closed', sessionId: 's' })).runs.size).toBe(0);
  });

  it('picks the workflow by task type', () => {
    expect([
      workflowFor('fix'),
      workflowFor('spike'),
      workflowFor('refactor'),
      workflowFor('feat'),
      workflowFor(undefined),
    ]).toEqual(['bug', 'spike', 'refactor', 'feature', 'feature']);
  });
});

describe('evaluateGates', () => {
  it('passes a healthy implementation: commits and the runner evidence of HEAD', () => {
    const g = evaluateGates(wf, at('IMPLEMENTING'), facts());
    expect(statuses(g)).toEqual({ commit_available: 'PASS', compile: 'PASS', lint: 'PASS', tests: 'PASS' });
    expect(g.find((x) => x.gate === 'tests')!.detail).toContain('gate:tests:api, gate:tests:web');
  });

  it('waits on stale, missing or partial evidence and fails on a failed row', () => {
    expect(
      statuses(evaluateGates(wf, at('IMPLEMENTING'), facts({ evidence: { state: 'missing' }, ahead: 0 }))),
    ).toEqual({
      commit_available: 'BLOCKED',
      compile: 'BLOCKED',
      lint: 'BLOCKED',
      tests: 'BLOCKED',
    });
    const stale = evaluateGates(wf, at('IMPLEMENTING'), facts({ headSha: 'd'.repeat(40) }));
    expect(stale.find((x) => x.gate === 'compile')!.detail).toContain('no de ddddddd: rad run verify');
    const f = facts();
    const report = (f.evidence as { report: { criteria: { id: string; status: string }[] } }).report;
    report.criteria[1]!.status = 'FAIL';
    report.criteria = report.criteria.filter((c) => c.id !== 'gate:compile');
    expect(statuses(evaluateGates(wf, at('IMPLEMENTING'), f))).toMatchObject({
      compile: 'BLOCKED',
      lint: 'FAIL',
    });
    expect(
      evaluateGates(wf, at('IMPLEMENTING'), facts({ evidence: { state: 'invalid', error: 'JSON' } }))[1]!
        .detail,
    ).toContain('no se puede leer');
    expect(evaluateGates(wf, at('IMPLEMENTING'), facts({ dirty: ['src/a.ts'] }))[0]).toMatchObject({
      status: 'BLOCKED',
    });
  });

  it('checks the mandatory criteria against the manifest', () => {
    expect(statuses(evaluateGates(wf, at('VERIFYING'), facts()))).toEqual({
      mandatory_criteria_pass: 'PASS',
    });
    const g = evaluateGates(
      wf,
      at('VERIFYING'),
      facts({ manifest: { approval: 'approved', mandatory: ['AC1', 'AC2'] } }),
    );
    expect(g[0]).toMatchObject({
      status: 'BLOCKED',
      detail: expect.stringContaining('missing criterion AC2'),
    });
  });

  it('leaves the scope to a person unless the autonomy allows it', () => {
    const pending = facts({ manifest: { approval: 'pending', mandatory: [] } });
    expect(evaluateGates(wf, at('PLANNED'), pending)[0]).toMatchObject({ status: 'BLOCKED', by: 'person' });
    expect(evaluateGates(wf, at('PLANNED'), { ...pending, scopeApprovalRequired: false })[0]!.status).toBe(
      'PASS',
    );
    expect(
      evaluateGates(wf, at('PLANNED', { scope_approved: { approved: true } }), pending)[0],
    ).toMatchObject({ status: 'PASS', by: 'person' });
    expect(evaluateGates(wf, at('PLANNED'), facts({ manifest: undefined }))[0]!.detail).toContain(
      'rad analyze',
    );
    expect(
      evaluateGates(wf, at('PLANNED'), facts({ manifest: { approval: 'rejected', mandatory: [] } }))[0]!
        .status,
    ).toBe('FAIL');
  });

  it('reads review and CI on the head commit', () => {
    const mr = {
      headSha: sha,
      checks: [{ name: 'ci', status: 'pass' }],
      reviewDecision: null,
    } as unknown as MergeRequest;
    expect(statuses(evaluateGates(wf, at('REVIEWING'), facts({ mr })))).toEqual({
      no_blocking_findings: 'PASS',
      ci_pass_on_final_sha: 'PASS',
    });
    expect(statuses(evaluateGates(wf, at('REVIEWING'), facts({ review: { state: 'missing' } })))).toEqual({
      no_blocking_findings: 'BLOCKED',
      ci_pass_on_final_sha: 'BLOCKED',
    });
  });

  it('asks a person for what it cannot check; a person cannot overrule what it can', () => {
    const g = evaluateGates(bug, at('NEW'), facts());
    expect(g[0]).toMatchObject({
      status: 'BLOCKED',
      by: 'person',
      detail: expect.stringContaining('--gate reproduced_on_affected_version'),
    });
    expect(
      evaluateGates(bug, at('NEW', { reproduced_on_affected_version: { approved: false } }), facts())[0]!
        .status,
    ).toBe('FAIL');
    const overruled = evaluateGates(
      wf,
      at('IMPLEMENTING', { lint: { approved: true } }),
      facts({ evidence: { state: 'missing' } }),
    );
    expect(overruled.find((x) => x.gate === 'lint')).toMatchObject({ status: 'BLOCKED', by: 'daemon' });
    expect(isPersonGate('reproduced_on_affected_version')).toBe(true);
    expect(isPersonGate('scope_approved')).toBe(true);
    expect(isPersonGate('lint')).toBe(false);
    expect(isPersonGate('report_available')).toBe(false);
  });

  it('finds the spike report in the task folder', () => {
    const spike = compileWorkflow({
      ...feature,
      name: 'spike',
      transitions: {
        ...feature.transitions,
        NEW: { next: 'PLANNED', agent: 'architect', gates: ['report_available'] },
      },
    });
    expect(evaluateGates(spike, at('NEW'), facts())[0]!.status).toBe('BLOCKED');
    expect(evaluateGates(spike, at('NEW'), facts({ artifacts: new Set(['adr']) }))[0]!.status).toBe('PASS');
  });
});

describe('advanceFlow', () => {
  const run = { state: 'IMPLEMENTING', retries: 0, history: [] };
  const g = (s: Record<string, 'PASS' | 'FAIL' | 'BLOCKED'>) =>
    Object.entries(s).map(([gate, status]) => ({ gate, status, detail: '', by: 'daemon' as const }));

  it('waits while a gate is still to be met, without blocking', () => {
    expect(
      advanceFlow(wf, run, g({ commit_available: 'PASS', compile: 'BLOCKED', lint: 'PASS', tests: 'PASS' }))
        .outcome,
    ).toEqual({
      kind: 'waiting',
      gates: ['compile'],
    });
  });
  it('advances, retries, then blocks when retries run out', () => {
    // A required gate not evaluated is still to be met.
    expect(advanceFlow(wf, run, g({ compile: 'PASS' })).outcome).toEqual({
      kind: 'waiting',
      gates: ['commit_available', 'lint', 'tests'],
    });
    expect(
      advanceFlow(wf, run, g({ commit_available: 'PASS', compile: 'PASS', lint: 'PASS', tests: 'PASS' }))
        .outcome,
    ).toEqual({ kind: 'advanced', to: 'VERIFYING' });
    const r1 = advanceFlow(wf, run, g({ lint: 'FAIL', tests: 'BLOCKED' }));
    expect(r1.outcome).toMatchObject({ kind: 'retry', to: 'IMPLEMENTING', attempt: 1 });
    expect(advanceFlow(wf, r1.run, g({ lint: 'FAIL' })).outcome).toMatchObject({
      kind: 'blocked',
      to: 'BLOCKED',
    });
  });
  it('blocks a failure before the retry state instead of retrying it', () => {
    const planned = { state: 'PLANNED', retries: 0, history: [] };
    expect(advanceFlow(wf, planned, g({ scope_approved: 'FAIL' })).outcome).toEqual({
      kind: 'blocked',
      to: 'BLOCKED',
      reason: 'failed: scope_approved',
      gates: ['scope_approved'],
    });
  });
  it('takes a named alternative exit', () => {
    expect(
      advanceFlow(bug, { state: 'NEW', retries: 0, history: [] }, [], 'not_reproduced').outcome,
    ).toMatchObject({ kind: 'alternative', to: 'NOT_REPRODUCED' });
  });
});

describe('nextAction', () => {
  const gate = (
    gate: string,
    status: 'PASS' | 'FAIL' | 'BLOCKED',
    by: 'daemon' | 'person' = 'daemon',
    detail = '',
  ) => ({ gate, status, detail, by });
  const next = (state: string, gates: ReturnType<typeof gate>[], w = wf) =>
    nextAction(w, { state, taskId: '7' }, gates).command;
  it('says what moves the run today', () => {
    expect(nextAction(wf, { state: 'NEW', taskId: '7' }, [])).toEqual({
      agent: 'analyst',
      skill: 'intake',
      command: 'rad flow advance 7',
    });
    expect(next('PLANNED', [gate('scope_approved', 'BLOCKED', 'person')])).toBe(
      'rad flow approve 7 --gate scope_approved',
    );
    expect(next('IMPLEMENTING', [gate('commit_available', 'BLOCKED')])).toContain('haz commit');
    expect(next('IMPLEMENTING', [gate('commit_available', 'PASS'), gate('compile', 'BLOCKED')])).toBe(
      'rad run verify 7',
    );
    expect(next('IMPLEMENTING', [gate('lint', 'FAIL')])).toBe('arregla, haz commit y rad run verify 7');
    expect(next('REVIEWING', [gate('no_blocking_findings', 'BLOCKED')])).toBe('rad mr review');
    expect(
      next('REVIEWING', [
        gate('no_blocking_findings', 'PASS'),
        gate('ci_pass_on_final_sha', 'BLOCKED', 'daemon', 'no hay MR para esta rama: rad mr create'),
      ]),
    ).toBe('rad mr create');
    expect(next('REVIEWING', [gate('ci_pass_on_final_sha', 'BLOCKED', 'daemon', 'en curso: ci')])).toBe(
      'git push y espera a CI',
    );
    expect(next('BLOCKED', [])).toContain('rad flow approve 7');
    expect(nextAction(wf, { state: 'READY_FOR_MR', taskId: '7' }, [])).toEqual({});
    const spike = compileWorkflow({
      ...feature,
      name: 'spike',
      transitions: {
        ...feature.transitions,
        NEW: { next: 'PLANNED', agent: 'architect', gates: ['report_available'] },
      },
    });
    expect(next('NEW', [gate('report_available', 'BLOCKED')], spike)).toBe('rad analyze 7 --architect');
  });
});
