/**
 * Workflow runs (RF-M3-02, ADR-0011). A run is a projection of events, like sessions and agents:
 * `workflow.started`, `workflow.transition` and `approval.*`. Gates are evaluated from facts the
 * daemon gathers (evidence, review, MR, manifest); the ones it cannot check are a person's call.
 */
import type { GateStatus, MergeRequest, StoredEvent, TaskType } from '@radome/protocol';
import { validateEvidence } from './evidence.ts';
import { ciOnHead, reviewOnHead, type MrFacts } from './work.ts';
import {
  agentFor,
  isFinal,
  requiredGates,
  step,
  type StepOutcome,
  type Workflow,
  type WorkflowRun,
} from './workflow.ts';

export interface FlowRun extends WorkflowRun {
  taskId: string;
  repo: string;
  root: string;
  branch?: string | undefined;
  workflow: string;
  /** A person's decisions on the current state's gates; cleared when the state changes. */
  attested: Record<string, { approved: boolean; note?: string | undefined }>;
  /** Why the run waits for a person (BLOCKED, or a gate only a person can pass). */
  pending?: string | undefined;
  /** The scheduler drives it (rad flow run). */
  auto: boolean;
  /** Start of the scheduler's budget window: auto on, or the last resume. */
  autoSince?: string | undefined;
  startedAt: string;
  updatedAt: string;
}

export interface FlowsState {
  runs: ReadonlyMap<string, FlowRun>;
}

export const flowKey = (repo: string, taskId: string) => `${repo.toLowerCase()}|${taskId.toLowerCase()}`;

export const emptyFlows = (): FlowsState => ({ runs: new Map() });

export function applyFlowEvent(state: FlowsState, e: StoredEvent): FlowsState {
  const put = (key: string, run: FlowRun) => {
    const runs = new Map(state.runs);
    runs.set(key, run);
    return { runs };
  };
  const find = (taskId: string, repo?: string) => {
    if (repo) {
      const key = flowKey(repo, taskId);
      const run = state.runs.get(key);
      return run ? { key, run } : undefined;
    }
    // Events without repo: the only run of that task, if there is just one.
    const hits = [...state.runs.entries()].filter(([, r]) => r.taskId.toLowerCase() === taskId.toLowerCase());
    return hits.length === 1 ? { key: hits[0]![0], run: hits[0]![1] } : undefined;
  };
  switch (e.type) {
    case 'workflow.started':
      return put(flowKey(e.repo, e.taskId), {
        taskId: e.taskId,
        repo: e.repo,
        root: e.root,
        branch: e.branch,
        workflow: e.workflow,
        state: e.state,
        retries: 0,
        history: [],
        attested: {},
        auto: false,
        startedAt: e.ts,
        updatedAt: e.ts,
      });
    case 'workflow.auto': {
      const hit = find(e.taskId, e.repo);
      if (!hit) return state;
      const next: FlowRun = { ...hit.run, auto: e.on, updatedAt: e.ts };
      if (e.on) next.autoSince = e.ts;
      else delete next.autoSince;
      return put(hit.key, next);
    }
    case 'workflow.transition': {
      const hit = find(e.taskId, e.repo);
      if (!hit) return state;
      const { run } = hit;
      const next: FlowRun = {
        ...run,
        state: e.to,
        retries: e.retries ?? run.retries,
        history: [...run.history, { from: e.from, to: e.to, reason: e.reason ?? '' }],
        attested: {},
        updatedAt: e.ts,
      };
      if (e.to === 'BLOCKED') next.blockedFrom = e.from;
      else {
        delete next.blockedFrom;
        delete next.pending;
      }
      // A person resumed it: the scheduler gets a fresh budget.
      if (e.from === 'BLOCKED' && run.auto) next.autoSince = e.ts;
      return put(hit.key, next);
    }
    case 'approval.requested': {
      const hit = find(e.taskId, e.repo);
      return hit ? put(hit.key, { ...hit.run, pending: e.reason, updatedAt: e.ts }) : state;
    }
    case 'approval.resolved': {
      const hit = find(e.taskId, e.repo);
      if (!hit || !e.gate) return state;
      return put(hit.key, {
        ...hit.run,
        attested: { ...hit.run.attested, [e.gate]: { approved: e.approved, note: e.note } },
        updatedAt: e.ts,
      });
    }
    default:
      return state;
  }
}

export function replayFlows(events: readonly StoredEvent[]): FlowsState {
  return events.reduce(applyFlowEvent, emptyFlows());
}

/** Which workflow a task follows by default. */
export function workflowFor(type: TaskType | undefined): string {
  return type === 'fix' ? 'bug' : type === 'spike' ? 'spike' : type === 'refactor' ? 'refactor' : 'feature';
}

// ---------------------------------------------------------------- gates

/** What the daemon found about the task's checkout; every gate reads only its part. */
export interface FlowFacts {
  headSha: string;
  /** Commits on the branch over its base. */
  ahead: number;
  /** Uncommitted paths outside `.radome/tasks/`. */
  dirty: readonly string[];
  manifest?: { approval: string; mandatory: readonly string[] } | undefined;
  /** The project's autonomy needs a person to approve the scope (policy.require_scope_approval). */
  scopeApprovalRequired: boolean;
  environment: string;
  evidence: { state: 'missing' } | { state: 'invalid'; error: string } | { state: 'found'; report: unknown };
  review: MrFacts['review'];
  mr: MergeRequest | null;
  /** Artifacts in the task folder (adr-draft.md, report.md…). */
  artifacts: ReadonlySet<string>;
}

export interface GateEval {
  gate: string;
  status: GateStatus;
  detail: string;
  /** `person` when it is a person's call (rad flow approve). */
  by: 'daemon' | 'person';
}

/** Stack gates are proven by the runner's rows `gate:<g>` (one per stack). */
const STACK_GATES = new Set(['compile', 'lint', 'tests', 'architecture', 'runtime', 'security']);

const short = (sha: string) => sha.slice(0, 7);

function evidenceRows(f: FlowFacts): { rows: { id: string; status: string }[]; stale?: string } | string {
  if (f.evidence.state === 'missing') return 'no hay evidencia: rad run verify';
  if (f.evidence.state === 'invalid') return `evidence.json no se puede leer: ${f.evidence.error}`;
  const r = f.evidence.report as { commit?: unknown; criteria?: unknown };
  if (r.commit !== f.headSha)
    return `la evidencia es de ${typeof r.commit === 'string' ? short(r.commit) : '?'}, no de ${short(f.headSha)}: rad run verify`;
  const rows = Array.isArray(r.criteria)
    ? (r.criteria as { id?: unknown; status?: unknown }[]).map((c) => ({
        id: String(c.id),
        status: String(c.status),
      }))
    : [];
  return { rows };
}

function daemonGate(
  gate: string,
  f: FlowFacts,
): (Omit<GateEval, 'gate' | 'by'> & { by?: GateEval['by'] }) | undefined {
  if (STACK_GATES.has(gate)) {
    const ev = evidenceRows(f);
    if (typeof ev === 'string') return { status: 'BLOCKED', detail: ev };
    const rows = ev.rows.filter((r) => r.id === `gate:${gate}` || r.id.startsWith(`gate:${gate}:`));
    if (!rows.length) return { status: 'BLOCKED', detail: `la evidencia no tiene el gate ${gate}` };
    const bad = rows.find((r) => r.status !== 'PASS');
    return bad
      ? {
          status: bad.status === 'FAIL' ? 'FAIL' : 'BLOCKED',
          detail: `${bad.id} ${bad.status} en ${short(f.headSha)}`,
        }
      : { status: 'PASS', detail: `${rows.map((r) => r.id).join(', ')} en verde en ${short(f.headSha)}` };
  }
  switch (gate) {
    case 'scope_approved':
      if (!f.manifest) return { status: 'BLOCKED', detail: 'no hay manifiesto: rad analyze <tarea>' };
      if (f.manifest.approval === 'approved') return { status: 'PASS', detail: 'manifiesto aprobado' };
      if (f.manifest.approval === 'rejected')
        return { status: 'FAIL', detail: 'el manifiesto está rechazado' };
      return f.scopeApprovalRequired
        ? {
            status: 'BLOCKED',
            detail: 'el alcance lo aprueba una persona: rad flow approve <tarea> --gate scope_approved',
            by: 'person',
          }
        : { status: 'PASS', detail: 'la autonomía del proyecto no exige aprobar el alcance' };
    case 'commit_available':
      if (f.dirty.length)
        return { status: 'BLOCKED', detail: `hay cambios sin commitear (${f.dirty.slice(0, 3).join(', ')})` };
      return f.ahead > 0
        ? { status: 'PASS', detail: `${f.ahead} commits en la rama, último ${short(f.headSha)}` }
        : { status: 'BLOCKED', detail: 'la rama aún no tiene commits' };
    case 'mandatory_criteria_pass':
    case 'regression_test_passes': {
      const ev = evidenceRows(f);
      if (typeof ev === 'string') return { status: 'BLOCKED', detail: ev };
      const errors = validateEvidence(f.evidence.state === 'found' ? f.evidence.report : null, {
        sha: f.headSha,
        required: f.manifest?.mandatory ?? [],
        environment: f.environment,
      });
      if (!errors.length) return { status: 'PASS', detail: `evidencia válida para ${short(f.headSha)}` };
      const failed = ev.rows.some((r) => r.status === 'FAIL');
      return { status: failed ? 'FAIL' : 'BLOCKED', detail: errors.join(', ') };
    }
    case 'no_blocking_findings':
      return reviewOnHead(f.review, f.mr, f.headSha);
    case 'ci_pass_on_final_sha':
      return ciOnHead(f.mr, f.headSha);
    case 'report_available':
      return f.artifacts.has('adr') || f.artifacts.has('report')
        ? { status: 'PASS', detail: 'hay informe o ADR en la carpeta de la tarea' }
        : { status: 'BLOCKED', detail: 'falta report.md o adr-draft.md en la carpeta de la tarea' };
    default:
      return undefined;
  }
}

/** Gates the daemon cannot check and a person may confirm. scope_approved is also theirs. */
export function isPersonGate(gate: string): boolean {
  return gate === 'scope_approved' || daemonGate(gate, NO_FACTS) === undefined;
}

const NO_FACTS: FlowFacts = {
  headSha: '',
  ahead: 0,
  dirty: [],
  scopeApprovalRequired: true,
  environment: '',
  evidence: { state: 'missing' },
  review: { state: 'missing' },
  mr: null,
  artifacts: new Set(),
};

/** Every gate of the run's current state, evaluated. */
export function evaluateGates(
  wf: Workflow,
  run: Pick<FlowRun, 'state' | 'attested'>,
  f: FlowFacts,
): GateEval[] {
  return requiredGates(wf, run.state).map((gate) => {
    const a = run.attested[gate];
    const computed = daemonGate(gate, f);
    // A person decides only what the daemon cannot check, and the scope.
    if (a && (computed === undefined || gate === 'scope_approved'))
      return {
        gate,
        status: a.approved ? 'PASS' : 'FAIL',
        detail: `${a.approved ? 'confirmado' : 'rechazado'} por una persona${a.note ? `: ${a.note}` : ''}`,
        by: 'person',
      };
    if (computed) return { gate, by: 'daemon', ...computed };
    return {
      gate,
      status: 'BLOCKED',
      detail: `RADOME no sabe comprobarlo: lo confirma una persona (rad flow approve <tarea> --gate ${gate})`,
      by: 'person',
    };
  });
}

export type FlowOutcome = StepOutcome | { kind: 'waiting'; gates: string[] };

/**
 * One step of a run with its evaluated gates. A gate still to be satisfied keeps the run where it
 * is (`waiting`): only a FAIL retries or blocks it. Blocking for a missing precondition is the
 * scheduler's call, not a too-early `advance`.
 */
export function advanceFlow(
  wf: Workflow,
  run: WorkflowRun,
  gates: readonly GateEval[],
  alternative?: string,
): { run: WorkflowRun; outcome: FlowOutcome } {
  if (alternative !== undefined) return step(wf, run, { alternative });
  const fail = gates.some((g) => g.status === 'FAIL');
  // A required gate not evaluated at all counts as still to be met.
  const seen = new Map(gates.map((g) => [g.gate, g.status]));
  const waiting = requiredGates(wf, run.state).filter(
    (g) => seen.get(g) !== 'PASS' && seen.get(g) !== 'FAIL',
  );
  if (!fail && waiting.length) return { run, outcome: { kind: 'waiting', gates: waiting } };
  return step(wf, run, { gates: Object.fromEntries(gates.map((g) => [g.gate, g.status])) });
}

/** Gates the verification runner proves (rad run verify). */
const RUNNER_GATES = new Set([...STACK_GATES, 'mandatory_criteria_pass', 'regression_test_passes']);

/** Who works the current state, and the command that moves it today (until the scheduler does). */
export function nextAction(
  wf: Workflow,
  run: Pick<FlowRun, 'state' | 'taskId'>,
  gates: readonly GateEval[],
): { agent?: string | undefined; skill?: string | undefined; command?: string | undefined } {
  const t = run.taskId;
  if (run.state === 'BLOCKED') return { command: `rad flow approve ${t}  ·  rad flow reject ${t}` };
  if (isFinal(wf, run.state)) return {};
  const agent = agentFor(wf, run.state);
  const skill = wf.def.transitions[run.state]?.skill;
  const pending = gates.find((g) => g.status !== 'PASS');
  const command = !pending
    ? `rad flow advance ${t}`
    : pending.by === 'person'
      ? `rad flow approve ${t} --gate ${pending.gate}`
      : RUNNER_GATES.has(pending.gate)
        ? pending.status === 'FAIL'
          ? `arregla, haz commit y rad run verify ${t}`
          : `rad run verify ${t}`
        : pending.gate === 'commit_available'
          ? 'implementa y haz commit en la rama de la tarea'
          : pending.gate === 'no_blocking_findings'
            ? 'rad mr review'
            : pending.gate === 'ci_pass_on_final_sha'
              ? pending.detail.includes('rad mr create')
                ? 'rad mr create'
                : 'git push y espera a CI'
              : agent === 'analyst'
                ? `rad analyze ${t}`
                : agent === 'architect'
                  ? `rad analyze ${t} --architect`
                  : undefined;
  return { agent, skill, command };
}
