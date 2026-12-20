import type { RadEvent, StateWorkflowFile, StoredEvent } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { taskTimeline, workflowMermaid } from './timeline.ts';
import { compileWorkflow } from './workflow.ts';

let seq = 0;
const ev = (e: RadEvent): StoredEvent =>
  ({ ...e, seq: ++seq, ts: `2026-12-18T10:00:${String(seq).padStart(2, '0')}Z` }) as StoredEvent;

const repo = 'C:/r';
const root = 'C:\\r\\.radome\\worktrees\\feat-7';

describe('taskTimeline (RF-M7-02)', () => {
  it('tells the task from its events and from the agents that worked in its checkout', () => {
    const events = [
      ev({ type: 'task.created', taskId: 'L1', source: 'local', title: 'otra', root: repo }),
      ev({ type: 'task.created', taskId: '7', source: 'local', title: 'Aviso', root: repo }),
      ev({ type: 'branch.created', taskId: '7', branch: 'feat/7', base: 'main' }),
      ev({ type: 'workflow.started', taskId: '7', repo: 'c:\\r\\', root, workflow: 'feature', state: 'NEW' }),
      ev({ type: 'workflow.started', taskId: '7', repo: 'C:/otro', root, workflow: 'feature', state: 'NEW' }),
      ev({ type: 'workflow.auto', taskId: '7', repo, on: true }),
      ev({ type: 'workflow.auto', taskId: '7', repo, on: false, reason: 'parado' }),
      ev({
        type: 'agent.started',
        sessionId: 's',
        agentRunId: 'a1',
        role: 'analyst',
        engine: 'codex',
        model: 'gpt',
        prompt: `Analiza la tarea 7\nmás`,
        cwd: 'c:/r/.radome/worktrees/feat-7/',
      }),
      ev({
        type: 'agent.started',
        sessionId: 's',
        agentRunId: 'x',
        role: 'backend',
        engine: 'claude',
        model: '',
        prompt: 'x'.repeat(200),
        cwd: 'C:/r',
      }),
      ev({ type: 'agent.state', agentRunId: 'x', state: 'done' }),
      ev({ type: 'agent.state', agentRunId: 'a1', state: 'thinking' }),
      ev({ type: 'agent.state', agentRunId: 'a1', state: 'done' }),
      ev({
        type: 'artifact.created',
        taskId: '7',
        kind: 'brief',
        path: '.radome/tasks/7/brief.md',
        sha: 'abcdef123',
      }),
      ev({ type: 'artifact.created', taskId: '7', kind: 'plan', path: '.radome/tasks/7/plan.md' }),
      ev({ type: 'approval.requested', taskId: '7', repo, reason: 'aprueba el alcance' }),
      ev({ type: 'approval.resolved', taskId: '7', repo, gate: 'scope_approved', approved: true }),
      ev({ type: 'approval.resolved', taskId: '7', approved: false, note: 'no' }),
      ev({
        type: 'workflow.transition',
        taskId: '7',
        repo,
        from: 'NEW',
        to: 'PLANNED',
        reason: 'brief listo',
      }),
      ev({ type: 'gate.result', taskId: '7', repo, gate: 'tests', status: 'FAIL' }),
      ev({ type: 'gate.result', taskId: '7', gate: 'lint', status: 'PASS' }),
      ev({ type: 'gate.result', taskId: '7', gate: 'ci', status: 'BLOCKED' }),
      ev({
        type: 'policy.denied',
        taskId: '7',
        action: 'push',
        rule: 'skip_ci',
        reason: 'el commit pide saltar la CI',
      }),
      ev({ type: 'policy.denied', action: 'push', rule: 'x', reason: 'sin tarea' }),
      ev({
        type: 'agent.started',
        sessionId: 's',
        agentRunId: 'a2',
        role: 'backend',
        engine: 'claude',
        model: '',
        prompt: 'p',
        cwd: root,
      }),
      ev({ type: 'agent.state', agentRunId: 'a2', state: 'failed', error: 'sin créditos' }),
      ev({ type: 'agent.state', agentRunId: 'a2', state: 'blocked' }),
      ev({ type: 'agent.state', agentRunId: 'a2', state: 'stopped' }),
      ev({ type: 'workflow.transition', taskId: '7', repo, from: 'IMPLEMENTING', to: 'BLOCKED' }),
      ev({ type: 'mr.created', taskId: '7', number: 9, url: 'https://x/9', branch: 'feat/7', draft: true }),
      ev({ type: 'mr.created', number: 3, url: 'https://x/3', branch: 'b', draft: false }),
      ev({ type: 'mr.validated', taskId: '7', branch: 'feat/7', sha: '1234567890', steps: [], ready: false }),
      ev({ type: 'mr.validated', taskId: '7', branch: 'feat/7', sha: '1234567890', steps: [], ready: true }),
      ev({ type: 'session.closed', sessionId: 's' }),
    ];
    const items = taskTimeline(events, { taskId: '7', repo, root });
    expect(items.map((i) => [i.kind, i.mark, i.title])).toEqual([
      ['task', 'info', 'Tarea creada: Aviso'],
      ['branch', 'info', 'Rama feat/7'],
      ['flow', 'info', 'Entra en el workflow feature (NEW)'],
      ['flow', 'info', 'El scheduler la mueve'],
      ['flow', 'info', 'El scheduler la deja'],
      ['agent', 'info', 'analyst empieza (codex · gpt)'],
      ['agent', 'ok', 'analyst termina'],
      ['artifact', 'info', 'Artefacto brief'],
      ['artifact', 'info', 'Artefacto plan'],
      ['approval', 'wait', 'Espera a una persona'],
      ['approval', 'ok', 'Aprobado · scope_approved'],
      ['approval', 'fail', 'Rechazado'],
      ['flow', 'ok', 'NEW → PLANNED'],
      ['gate', 'fail', 'tests: FAIL'],
      ['gate', 'ok', 'lint: PASS'],
      ['gate', 'wait', 'ci: BLOCKED'],
      ['policy', 'fail', 'Política: skip_ci'],
      ['agent', 'info', 'backend empieza (claude)'],
      ['agent', 'fail', 'backend falla'],
      ['agent', 'fail', 'backend se bloquea'],
      ['agent', 'info', 'backend se detiene'],
      ['flow', 'fail', 'IMPLEMENTING → BLOCKED'],
      ['mr', 'info', 'MR #9 en borrador'],
      ['mr', 'wait', 'MR validada: aún no se puede fusionar'],
      ['mr', 'ok', 'MR validada: se puede fusionar'],
    ]);
    expect(items.find((i) => i.title.startsWith('analyst empieza'))?.detail).toBe('Analiza la tarea 7');
    expect(items.find((i) => i.title === 'Artefacto brief')).toMatchObject({
      path: '.radome/tasks/7/brief.md',
      detail: 'commit abcdef1',
    });
    expect(items.find((i) => i.kind === 'mr')).toMatchObject({ url: 'https://x/9', detail: 'feat/7' });
    expect(items.find((i) => i.title === 'backend falla')?.detail).toBe('sin créditos');
    expect(items[0]).toMatchObject({ seq: 2, ts: expect.any(String) });
  });

  it('cuts a long first line', () => {
    seq = 0;
    const [i] = taskTimeline(
      [
        ev({
          type: 'agent.started',
          sessionId: 's',
          agentRunId: 'a',
          role: 'backend',
          engine: 'codex',
          model: 'm',
          prompt: 'y'.repeat(200),
          cwd: root,
        }),
      ],
      { taskId: '7', repo, root },
    );
    expect(i?.detail).toHaveLength(140);
    expect(i?.detail?.endsWith('…')).toBe(true);
  });
});

const def: StateWorkflowFile = {
  name: 'bug',
  states: ['NEW', 'FIXING', 'VERIFYING', 'DONE', 'BLOCKED', 'NOT-REPRODUCED'],
  transitions: {
    NEW: { next: 'FIXING', agent: 'analyst', alternatives: { not_reproduced: 'NOT-REPRODUCED' } },
    FIXING: { next: 'VERIFYING', agent: 'backend', gates: ['tests', 'lint'] },
    VERIFYING: { next: 'DONE', agent: 'verifier' },
  },
  on_failure: { retry_state: 'FIXING', max_retries: 1, otherwise: 'BLOCKED' },
  merge: 'human_approval_required',
};

describe('workflowMermaid (RF-M7-03)', () => {
  it('draws states, exits, retries and the end', () => {
    expect(workflowMermaid(compileWorkflow(def))).toBe(
      [
        'stateDiagram-v2',
        '  [*] --> NEW',
        '  NEW --> FIXING',
        '  NEW --> NOT_REPRODUCED : not_reproduced',
        '  FIXING --> VERIFYING : tests, lint',
        '  VERIFYING --> DONE',
        '  VERIFYING --> FIXING : fallo',
        '  FIXING --> BLOCKED : sin reintentos',
        '  DONE --> [*]',
        '  NOT_REPRODUCED --> [*]',
      ].join('\n'),
    );
  });

  it('marks the path taken and where the run is', () => {
    const m = workflowMermaid(compileWorkflow(def), {
      state: 'VERIFYING',
      history: [
        { from: 'NEW', to: 'FIXING', reason: '' },
        { from: 'FIXING', to: 'VERIFYING', reason: '' },
      ],
    });
    expect(m).toContain('  class NEW,FIXING done');
    expect(m.endsWith('  class VERIFYING now')).toBe(true);
    expect(workflowMermaid(compileWorkflow(def), { state: 'NEW', history: [] })).not.toContain(' done\n');
  });
});
