import type { StoredEvent } from '@radome/protocol';
import type { Workflow, WorkflowRun } from './workflow.ts';
import { BLOCKED } from './workflow.ts';

/**
 * A task told as it happened (RF-M7-02, ADR-0015): its workflow, the agents that worked in
 * its checkout, gates, artifacts, approvals and the MR, built from the event log.
 */
export interface TimelineItem {
  seq: number;
  ts: string;
  kind: 'flow' | 'agent' | 'gate' | 'artifact' | 'approval' | 'policy' | 'task' | 'branch' | 'mr';
  mark: 'ok' | 'fail' | 'wait' | 'info';
  title: string;
  detail?: string;
  /** An artifact of the task, relative to its checkout. */
  path?: string;
  url?: string;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const dirKey = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
const firstLine = (s: string, max = 140) => {
  const l = s.trim().split(/\r?\n/, 1)[0] ?? '';
  return l.length > max ? `${l.slice(0, max - 1)}…` : l;
};

/** The only events a timeline reads: whoever keeps the log can fetch just these. */
export const TIMELINE_EVENTS = [
  'agent.started',
  'agent.state',
  'task.created',
  'branch.created',
  'workflow.started',
  'workflow.transition',
  'workflow.auto',
  'approval.requested',
  'approval.resolved',
  'artifact.created',
  'gate.result',
  'policy.denied',
  'mr.created',
  'mr.validated',
] as const satisfies readonly StoredEvent['type'][];

/** Events of the task `taskId` of `repo`, and of the agents that ran in its checkout `root`. */
export function taskTimeline(
  events: readonly StoredEvent[],
  t: { taskId: string; repo: string; root: string },
): TimelineItem[] {
  const agents = new Map<string, string>();
  const out: TimelineItem[] = [];
  const ofTask = (e: { taskId?: string | undefined; repo?: string | undefined }) =>
    !!e.taskId && same(e.taskId, t.taskId) && (!e.repo || same(dirKey(e.repo), dirKey(t.repo)));
  const add = (e: StoredEvent, item: Omit<TimelineItem, 'seq' | 'ts'>) =>
    out.push({ seq: e.seq, ts: e.ts, ...item });

  for (const e of events) {
    switch (e.type) {
      case 'agent.started':
        if (dirKey(e.cwd) !== dirKey(t.root)) break;
        agents.set(e.agentRunId, e.role);
        add(e, {
          kind: 'agent',
          mark: 'info',
          title: `${e.role} empieza (${e.engine}${e.model ? ` · ${e.model}` : ''})`,
          detail: firstLine(e.prompt),
        });
        break;
      case 'agent.state': {
        const role = agents.get(e.agentRunId);
        if (!role) break;
        if (e.state === 'done') add(e, { kind: 'agent', mark: 'ok', title: `${role} termina` });
        else if (e.state === 'failed' || e.state === 'blocked')
          add(e, {
            kind: 'agent',
            mark: 'fail',
            title: `${role} ${e.state === 'failed' ? 'falla' : 'se bloquea'}`,
            ...(e.error ? { detail: firstLine(e.error) } : {}),
          });
        else if (e.state === 'stopped') add(e, { kind: 'agent', mark: 'info', title: `${role} se detiene` });
        break;
      }
      case 'task.created':
        if (same(e.taskId, t.taskId))
          add(e, { kind: 'task', mark: 'info', title: `Tarea creada: ${e.title}` });
        break;
      case 'branch.created':
        if (same(e.taskId, t.taskId))
          add(e, { kind: 'branch', mark: 'info', title: `Rama ${e.branch}`, detail: `desde ${e.base}` });
        break;
      case 'workflow.started':
        if (ofTask(e))
          add(e, { kind: 'flow', mark: 'info', title: `Entra en el workflow ${e.workflow} (${e.state})` });
        break;
      case 'workflow.transition':
        if (ofTask(e))
          add(e, {
            kind: 'flow',
            mark: e.to === BLOCKED || e.to === 'FAILED' ? 'fail' : 'ok',
            title: `${e.from} → ${e.to}`,
            ...(e.reason ? { detail: firstLine(e.reason, 300) } : {}),
          });
        break;
      case 'workflow.auto':
        if (ofTask(e))
          add(e, {
            kind: 'flow',
            mark: 'info',
            title: e.on ? 'El scheduler la mueve' : 'El scheduler la deja',
            ...(e.reason ? { detail: firstLine(e.reason, 300) } : {}),
          });
        break;
      case 'approval.requested':
        if (ofTask(e))
          add(e, {
            kind: 'approval',
            mark: 'wait',
            title: 'Espera a una persona',
            detail: firstLine(e.reason, 300),
          });
        break;
      case 'approval.resolved':
        if (ofTask(e))
          add(e, {
            kind: 'approval',
            mark: e.approved ? 'ok' : 'fail',
            title: `${e.approved ? 'Aprobado' : 'Rechazado'}${e.gate ? ` · ${e.gate}` : ''}`,
            ...(e.note ? { detail: firstLine(e.note, 300) } : {}),
          });
        break;
      case 'artifact.created':
        if (same(e.taskId, t.taskId))
          add(e, {
            kind: 'artifact',
            mark: 'info',
            title: `Artefacto ${e.kind}`,
            path: e.path,
            ...(e.sha ? { detail: `commit ${e.sha.slice(0, 7)}` } : {}),
          });
        break;
      case 'gate.result':
        if (ofTask(e))
          add(e, {
            kind: 'gate',
            mark: e.status === 'PASS' ? 'ok' : e.status === 'FAIL' ? 'fail' : 'wait',
            title: `${e.gate}: ${e.status}`,
          });
        break;
      case 'policy.denied':
        if (ofTask(e))
          add(e, {
            kind: 'policy',
            mark: 'fail',
            title: `Política: ${e.rule}`,
            detail: firstLine(e.reason, 300),
          });
        break;
      case 'mr.created':
        if (e.taskId && same(e.taskId, t.taskId))
          add(e, {
            kind: 'mr',
            mark: 'info',
            title: `MR #${e.number}${e.draft ? ' en borrador' : ''}`,
            detail: e.branch,
            url: e.url,
          });
        break;
      case 'mr.validated':
        if (e.taskId && same(e.taskId, t.taskId))
          add(e, {
            kind: 'mr',
            mark: e.ready ? 'ok' : 'wait',
            title: e.ready ? 'MR validada: se puede fusionar' : 'MR validada: aún no se puede fusionar',
            detail: `commit ${e.sha.slice(0, 7)}`,
          });
        break;
      default:
        break;
    }
  }
  return out;
}

/** Mermaid state id: letters, digits and `_`. */
const sid = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');

/**
 * The workflow as a Mermaid state diagram (RF-M7-03): its states and exits, with the path the
 * run took and where it is now. Retries and BLOCKED are drawn as the workflow defines them.
 */
export function workflowMermaid(wf: Workflow, run?: Pick<WorkflowRun, 'state' | 'history'>): string {
  const def = wf.def;
  // Top to bottom: it reads in a side panel, where the eight states of a feature do not fit across.
  const lines = ['stateDiagram-v2', `  [*] --> ${sid(wf.initial)}`];
  for (const [from, t] of Object.entries(def.transitions)) {
    const gates = t.gates?.length ? ` : ${t.gates.join(', ')}` : '';
    lines.push(`  ${sid(from)} --> ${sid(t.next)}${gates}`);
    for (const [name, to] of Object.entries(t.alternatives ?? {}))
      lines.push(`  ${sid(from)} --> ${sid(to)} : ${name}`);
  }
  const retry = def.on_failure.retry_state;
  const worked = Object.keys(def.transitions).filter((s) => s !== retry && s !== wf.initial);
  for (const s of worked) lines.push(`  ${sid(s)} --> ${sid(retry)} : fallo`);
  lines.push(`  ${sid(retry)} --> ${sid(def.on_failure.otherwise)} : sin reintentos`);
  for (const s of wf.states) if (!def.transitions[s] && s !== BLOCKED) lines.push(`  ${sid(s)} --> [*]`);
  if (run) {
    const visited = new Set([wf.initial, ...run.history.flatMap((h) => [h.from, h.to])]);
    visited.delete(run.state);
    lines.push(
      '  classDef done fill:#d6cfbe,stroke:#1b1b18,stroke-width:2px',
      '  classDef now fill:#1b1b18,color:#f4efe3,stroke:#1b1b18',
    );
    const done = [...visited].filter((s) => wf.states.has(s)).map(sid);
    if (done.length) lines.push(`  class ${done.join(',')} done`);
    lines.push(`  class ${sid(run.state)} now`);
  }
  return lines.join('\n');
}
