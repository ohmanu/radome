import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  advanceFlow,
  ciLogExcerpt,
  compileWorkflow,
  dirtyOutsideTasks,
  evaluateGates,
  flowKey,
  isFinal,
  isPersonGate,
  nextAction,
  parseReview,
  requiredGates,
  taskIdFromBranch,
  TIMELINE_EVENTS,
  taskTimeline,
  workflowFor,
  workflowMermaid,
  type FlowFacts,
  type FlowRun,
  type FlowsState,
  type GateEval,
  type Workflow,
} from '@radome/core';
import { readTaskFiles, taskDir } from '@radome/git';
import { EvidenceReport } from '@radome/protocol';
import type {
  BoardCard,
  FlowStatus,
  FlowSummary,
  MethodResult,
  PolicyFile,
  RadEvent,
  RadomeConfig,
  StateWorkflowFile,
  StoredEvent,
} from '@radome/protocol';
import { WorkError, type WorkService } from './work.ts';

export interface FlowHost {
  emit(e: RadEvent): StoredEvent;
  flows(): FlowsState;
  workflow(name: string): StateWorkflowFile | undefined;
  workflowNames(): string[];
  config(root: string): RadomeConfig | undefined;
  policy(): PolicyFile | undefined;
  environment(): string;
  /** The logged events of these types, for the task board and timelines (M7). */
  events?(types: readonly StoredEvent['type'][]): readonly StoredEvent[];
  /** What the scheduler is doing for a run, if anything. */
  job?(
    run: FlowRun,
  ): { kind: string; why: string; agentId?: string | undefined; startedAt: number } | undefined;
}

/**
 * Workflow runs in radomed (RF-M3-02, ADR-0011): start a task in its workflow, evaluate the
 * gates of its state from what is on disk and in the forge, move it, and record a person's
 * decisions. Who does the work in each state is still the person's call (the scheduler comes next).
 */
export class FlowService {
  private readonly host: FlowHost;
  private readonly work: WorkService;

  constructor(host: FlowHost, work: WorkService) {
    this.host = host;
    this.work = work;
  }

  private compiled(name: string): Workflow {
    const def = this.host.workflow(name);
    if (!def)
      throw new WorkError(
        'invalid',
        `no hay un workflow ${name} en el kit (${this.host.workflowNames().join(', ')})`,
      );
    return compileWorkflow(def);
  }

  /** The run of the task named by `ref`, the session's task or the branch of `dir`. */
  private async find(dir: string, ref?: string, taskHint?: string) {
    const { repo, taskId } = await this.work.context(dir, ref, taskHint);
    if (!taskId)
      throw new WorkError('precondition', 'no sé de qué tarea hablas: indícala o hazlo desde su rama');
    const run = this.host.flows().runs.get(flowKey(repo.mainRoot, taskId));
    if (!run)
      throw new WorkError(
        'not_found',
        `la tarea ${taskId} no está en ningún workflow: rad flow start ${taskId}`,
      );
    return { run, wf: this.compiled(run.workflow) };
  }

  async start(
    dir: string,
    o: { ref?: string | undefined; taskHint?: string | undefined; workflow?: string | undefined },
  ): Promise<FlowStatus> {
    const { repo, h, task, taskId } = await this.work.context(dir, o.ref, o.taskHint);
    if (!taskId)
      throw new WorkError('precondition', 'no sé qué tarea arrancar: indícala (rad flow start <tarea>)');
    const key = flowKey(repo.mainRoot, taskId);
    const existing = this.host.flows().runs.get(key);
    if (existing && !isFinal(this.compiled(existing.workflow), existing.state))
      throw new WorkError(
        'precondition',
        `la tarea ${taskId} ya está en el workflow ${existing.workflow} (${existing.state})`,
      );
    const name = o.workflow ?? workflowFor(task?.type);
    const wf = this.compiled(name);
    // Work happens on the task's branch: here if this is it, else in its worktree.
    let root = repo.root;
    let branch = h.branch ?? undefined;
    if (!(h.branch && taskIdFromBranch(h.branch)?.toLowerCase() === taskId.toLowerCase()) && task) {
      const b = await this.work.taskBranch(repo, task);
      if (b) {
        branch = b.name;
        if (b.worktree) root = b.worktree;
      }
    }
    this.host.emit({
      type: 'workflow.started',
      taskId,
      repo: repo.mainRoot,
      root,
      workflow: wf.name,
      state: wf.initial,
      ...(branch ? { branch } : {}),
    });
    return this.status(dir, { ref: taskId });
  }

  /**
   * What CI said about the head commit, for a worker sent to fix it: per failed check, the lines of
   * its log worth reading. Without them a worker only knows that "node" failed.
   */
  async ciFailures(run: FlowRun): Promise<string[]> {
    const repo = await this.work.repo(run.root);
    const branch = (await repo.head()).branch;
    const client = (await this.work.forge(repo)).client;
    if (!branch || !client?.checkLog) return [];
    const mr = await client.mrForBranch(branch).catch(() => null);
    const head = (await repo.git(['rev-parse', 'HEAD'])).trim();
    if (!mr || (mr.headSha && mr.headSha !== head)) return []; // that CI is about another commit
    const out: string[] = [];
    for (const c of mr.checks.filter((k) => k.status === 'fail')) {
      const lines = ciLogExcerpt(await client.checkLog(c).catch(() => ''));
      out.push(
        lines.length
          ? `CI · ${c.name}, su log:\n${lines.map((l) => `    ${l}`).join('\n')}`
          : `CI · ${c.name} falló; su log no está disponible${c.url ? `: ${c.url}` : ''}`,
      );
    }
    return out;
  }

  /**
   * The rows of the head commit's evidence that did not pass, each with the end of its log. A
   * workflow names only some gates; a stack can add more (format), and the worker must see them all.
   */
  async evidenceFailures(run: FlowRun): Promise<string[]> {
    const repo = await this.work.repo(run.root);
    const head = (await repo.git(['rev-parse', 'HEAD'])).trim();
    const raw = readTaskFiles(repo.root, run.taskId).evidence;
    const ev = raw?.ok ? EvidenceReport.safeParse(raw.value) : undefined;
    if (!ev?.success || ev.data.commit !== head) return [];
    return ev.data.criteria
      .filter((c) => c.status === 'FAIL')
      .map((c) => {
        let log = '';
        try {
          log = c.artifact ? readFileSync(join(repo.root, c.artifact), 'utf8') : '';
        } catch {
          /* the log is gone: the row is still worth naming */
        }
        const lines = ciLogExcerpt(log, 15);
        return `${c.id}: ${c.reason ?? 'falló'}${c.artifact ? ` (log: ${c.artifact})` : ''}${lines.length ? `\n${lines.map((l) => `    ${l}`).join('\n')}` : ''}`;
      });
  }

  /** What the daemon can find about the run's checkout right now. */
  async facts(run: FlowRun): Promise<FlowFacts> {
    const repo = await this.work.repo(run.root);
    const h = await repo.head();
    const headSha = (await repo.git(['rev-parse', 'HEAD'])).trim();
    const baseRef = await repo.baseRef(await repo.defaultBranch());
    const [subjects, porcelain, forge] = await Promise.all([
      repo.subjects(baseRef).catch(() => []),
      repo.git(['status', '--porcelain=v1', '-z', '--untracked-files=normal']),
      this.work.forge(repo),
    ]);
    const tf = readTaskFiles(repo.root, run.taskId);
    const manifest = tf.manifest?.ok ? tf.manifest.value : undefined;
    const policy = this.host.policy();
    const autonomy = this.host.config(repo.root)?.autonomy ?? policy?.autonomy.default ?? 'L1';
    const folder = taskDir(repo.root, run.taskId);
    const mr = h.branch && forge.client ? await forge.client.mrForBranch(h.branch).catch(() => null) : null;
    return {
      headSha,
      ahead: subjects.length,
      dirty: dirtyOutsideTasks(porcelain),
      manifest: manifest && {
        approval: manifest.approval,
        mandatory: manifest.acceptance_criteria.filter((c) => c.mandatory).map((c) => c.id),
      },
      scopeApprovalRequired: policy ? policy.autonomy.require_scope_approval.includes(autonomy) : true,
      environment: this.host.environment(),
      evidence: !tf.evidence
        ? { state: 'missing' }
        : tf.evidence.ok
          ? { state: 'found', report: tf.evidence.value }
          : { state: 'invalid', error: tf.evidence.error },
      review: tf.review ? { state: 'found', ...parseReview(tf.review) } : { state: 'missing' },
      mr,
      artifacts: new Set(
        [
          ['adr', 'adr-draft.md'],
          ['report', 'report.md'],
        ]
          .filter(([, f]) => existsSync(join(folder, f!)))
          .map(([k]) => k!),
      ),
    };
  }

  async gates(run: FlowRun, wf: Workflow, facts?: FlowFacts): Promise<GateEval[]> {
    if (run.state === 'BLOCKED' || isFinal(wf, run.state)) return [];
    return evaluateGates(wf, run, facts ?? (await this.facts(run)));
  }

  private view(run: FlowRun, wf: Workflow, gates: GateEval[]): FlowStatus {
    const next = nextAction(wf, run, gates);
    const job = this.host.job?.(run);
    return {
      taskId: run.taskId,
      workflow: run.workflow,
      state: run.state,
      final: isFinal(wf, run.state),
      retries: run.retries,
      maxRetries: wf.def.on_failure.max_retries,
      root: run.root,
      ...(run.branch ? { branch: run.branch } : {}),
      gates,
      ...(next.agent ? { agent: next.agent } : {}),
      ...(next.skill ? { skill: next.skill } : {}),
      ...(next.command ? { next: next.command } : {}),
      ...(run.pending ? { pending: run.pending } : {}),
      auto: run.auto,
      ...(job
        ? {
            job: {
              kind: job.kind,
              why: job.why,
              ...(job.agentId ? { agentId: job.agentId } : {}),
              startedAt: new Date(job.startedAt).toISOString(),
            },
          }
        : {}),
      history: run.history,
      updatedAt: run.updatedAt,
    };
  }

  async status(
    dir: string,
    o: { ref?: string | undefined; taskHint?: string | undefined },
  ): Promise<FlowStatus> {
    const { run, wf } = await this.find(dir, o.ref, o.taskHint);
    return this.view(run, wf, await this.gates(run, wf));
  }

  list(o: { repo?: string | undefined; all?: boolean | undefined }): FlowSummary[] {
    return [...this.host.flows().runs.values()]
      .filter((r) => !o.repo || r.repo.toLowerCase() === o.repo.toLowerCase())
      .map((r) => {
        let final = false;
        try {
          final = isFinal(this.compiled(r.workflow), r.state);
        } catch {
          /* workflow gone from the kit: show it as is */
        }
        return {
          taskId: r.taskId,
          repo: r.repo,
          root: r.root,
          workflow: r.workflow,
          state: r.state,
          final,
          ...(r.pending ? { pending: r.pending } : {}),
          auto: r.auto,
          updatedAt: r.updatedAt,
        };
      })
      .filter((r) => o.all || !r.final)
      .sort(
        (a, b) =>
          (a.state === 'BLOCKED' ? 0 : 1) - (b.state === 'BLOCKED' ? 0 : 1) ||
          b.updatedAt.localeCompare(a.updatedAt),
      );
  }

  /** Titles the event log knows: local tasks and tasks linked to a session. */
  private titles(): Map<string, string> {
    const out = new Map<string, string>();
    for (const e of this.host.events?.(['task.created', 'session.task']) ?? []) {
      if (e.type === 'task.created') out.set(e.taskId.toLowerCase(), e.title);
      else if (e.type === 'session.task' && e.task)
        out.set(e.task.id.replace(/^#/, '').toLowerCase(), e.task.title);
    }
    return out;
  }

  private card(r: FlowRun, titles: Map<string, string>): BoardCard {
    let final = false;
    try {
      final = isFinal(this.compiled(r.workflow), r.state);
    } catch {
      /* workflow gone from the kit */
    }
    return {
      taskId: r.taskId,
      title: titles.get(r.taskId.toLowerCase()) ?? r.taskId,
      workflow: r.workflow,
      state: r.state,
      final,
      ...(r.pending ? { pending: r.pending } : {}),
      auto: r.auto,
      root: r.root,
      ...(r.branch ? { branch: r.branch } : {}),
      updatedAt: r.updatedAt,
    };
  }

  /** The repository's task board (RF-M7-02): every run, and each workflow's states in order. */
  async board(dir: string): Promise<MethodResult<'task.board'>> {
    const repo = await this.work.repo(dir).catch(() => undefined);
    const titles = this.titles();
    const runs = [...this.host.flows().runs.values()].filter(
      (r) => !repo || r.repo.toLowerCase() === repo.mainRoot.toLowerCase(),
    );
    const names = [...new Set([...this.host.workflowNames(), ...runs.map((r) => r.workflow)])];
    return {
      workflows: names.flatMap((name) => {
        const def = this.host.workflow(name);
        return def ? [{ name, states: [...def.states] }] : [];
      }),
      cards: runs.map((r) => this.card(r, titles)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }

  /** One task as it happened, its artifacts and its workflow drawn (RF-M7-02, RF-M7-03). */
  async timeline(dir: string, ref: string): Promise<MethodResult<'task.timeline'>> {
    const repo = await this.work.repo(dir);
    const taskId = ref.replace(/^#/, '');
    const run = this.host.flows().runs.get(flowKey(repo.mainRoot, taskId));
    if (!run)
      throw new WorkError(
        'not_found',
        `la tarea ${taskId} no está en ningún workflow: rad flow start ${taskId}`,
      );
    const folder = taskDir(run.root, run.taskId);
    const order = ['brief.md', 'plan.md', 'manifest.yaml', 'evidence.json', 'review.md'];
    const rank = (f: string) => (order.includes(f) ? order.indexOf(f) : order.length);
    const files = existsSync(folder)
      ? readdirSync(folder, { withFileTypes: true })
          .filter((f) => f.isFile())
          .map((f) => f.name)
          .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
      : [];
    let diagram = '';
    try {
      diagram = workflowMermaid(this.compiled(run.workflow), run);
    } catch {
      /* workflow gone from the kit: no drawing */
    }
    return {
      card: this.card(run, this.titles()),
      items: taskTimeline(this.host.events?.(TIMELINE_EVENTS) ?? [], {
        taskId: run.taskId,
        repo: run.repo,
        root: run.root,
      }),
      artifacts: files.map((f) => `.radome/tasks/${run.taskId}/${f}`),
      diagram,
    };
  }

  async listIn(dir: string | undefined, all?: boolean): Promise<FlowSummary[]> {
    if (!dir) return this.list({ all });
    const repo = await this.work.repo(dir).catch(() => undefined);
    return this.list({ repo: repo?.mainRoot, all });
  }

  async advance(
    dir: string,
    o: { ref?: string | undefined; taskHint?: string | undefined; alternative?: string | undefined },
  ): Promise<MethodResult<'flow.advance'>> {
    const { run, wf } = await this.find(dir, o.ref, o.taskHint);
    if (run.state === 'BLOCKED')
      throw new WorkError(
        'precondition',
        `la tarea ${run.taskId} está BLOCKED (${run.pending ?? 'espera a una persona'}): rad flow approve o rad flow reject`,
      );
    if (isFinal(wf, run.state))
      throw new WorkError('precondition', `la tarea ${run.taskId} ya terminó su workflow en ${run.state}`);
    const gates = o.alternative === undefined ? await this.gates(run, wf) : [];
    const outcome = this.move(run, wf, gates, o.alternative);
    const after = this.host.flows().runs.get(flowKey(run.repo, run.taskId))!;
    return {
      outcome: {
        kind: outcome.kind,
        ...('to' in outcome ? { to: outcome.to } : {}),
        ...('reason' in outcome ? { reason: outcome.reason } : {}),
        ...('gates' in outcome
          ? { gates: outcome.gates }
          : 'failed' in outcome
            ? { gates: outcome.failed }
            : {}),
      },
      status: this.view(after, wf, after === run ? gates : await this.gates(after, wf)),
    };
  }

  /** Evaluate-and-move with gates already evaluated: records the gates and any transition. */
  move(run: FlowRun, wf: Workflow, gates: readonly GateEval[], alternative?: string) {
    for (const g of gates)
      this.host.emit({
        type: 'gate.result',
        taskId: run.taskId,
        repo: run.repo,
        gate: `flow.${g.gate}`,
        status: g.status,
      });
    let r;
    try {
      r = advanceFlow(wf, run, gates, alternative);
    } catch (e) {
      throw new WorkError('invalid', (e as Error).message);
    }
    const { outcome } = r;
    if (outcome.kind !== 'waiting' && outcome.kind !== 'final') {
      const last = r.run.history.at(-1);
      this.host.emit({
        type: 'workflow.transition',
        taskId: run.taskId,
        repo: run.repo,
        from: run.state,
        to: r.run.state,
        reason: last?.reason ?? '',
        retries: r.run.retries,
      });
      if (outcome.kind === 'blocked')
        this.host.emit({
          type: 'approval.requested',
          taskId: run.taskId,
          repo: run.repo,
          reason: outcome.reason,
        });
    }
    return outcome;
  }

  /** The scheduler gave up on this state: BLOCKED until a person decides. */
  block(run: FlowRun, reason: string): void {
    if (run.state === 'BLOCKED') return;
    this.host.emit({
      type: 'workflow.transition',
      taskId: run.taskId,
      repo: run.repo,
      from: run.state,
      to: 'BLOCKED',
      reason,
      retries: run.retries,
    });
    this.host.emit({ type: 'approval.requested', taskId: run.taskId, repo: run.repo, reason });
  }

  /** A person has to act for the run to go on; asked once per reason. */
  ask(run: FlowRun, reason: string): void {
    if (run.pending === reason) return;
    this.host.emit({ type: 'approval.requested', taskId: run.taskId, repo: run.repo, reason });
  }

  /** The scheduler drives the run, or stops driving it. */
  setAuto(run: FlowRun, on: boolean, reason?: string): void {
    if (run.auto === on) return;
    this.host.emit({
      type: 'workflow.auto',
      taskId: run.taskId,
      repo: run.repo,
      on,
      ...(reason ? { reason } : {}),
    });
  }

  /** The run of a task, by folder or ref (rad flow run|stop). */
  async runOf(dir: string, ref?: string, taskHint?: string): Promise<FlowRun> {
    return (await this.find(dir, ref, taskHint)).run;
  }

  workflowOf(run: FlowRun): Workflow {
    return this.compiled(run.workflow);
  }

  async approve(
    dir: string,
    o: {
      ref?: string | undefined;
      taskHint?: string | undefined;
      gate?: string | undefined;
      approved: boolean;
      note?: string | undefined;
    },
  ): Promise<FlowStatus> {
    const { run, wf } = await this.find(dir, o.ref, o.taskHint);
    const base = { taskId: run.taskId, repo: run.repo, ...(o.note ? { note: o.note } : {}) };
    if (o.gate !== undefined) {
      if (run.state === 'BLOCKED' || isFinal(wf, run.state))
        throw new WorkError(
          'precondition',
          `la tarea ${run.taskId} está en ${run.state}: no hay gates que decidir`,
        );
      if (!requiredGates(wf, run.state).includes(o.gate))
        throw new WorkError(
          'invalid',
          `${run.state} no tiene el gate ${o.gate} (${requiredGates(wf, run.state).join(', ') || 'ninguno'})`,
        );
      if (!isPersonGate(o.gate))
        throw new WorkError('precondition', `${o.gate} lo comprueba RADOME, no una persona`);
      this.host.emit({ type: 'approval.resolved', ...base, gate: o.gate, approved: o.approved });
      // The scope lives in the manifest too: the runner only runs an approved manifest's commands.
      if (o.gate === 'scope_approved')
        setManifestApproval(run.root, run.taskId, o.approved ? 'approved' : 'rejected');
    } else {
      if (run.state !== 'BLOCKED')
        throw new WorkError(
          'precondition',
          `la tarea ${run.taskId} no está BLOCKED (${run.state}): indica el gate (--gate)`,
        );
      this.host.emit({ type: 'approval.resolved', ...base, approved: o.approved });
      const to = o.approved ? run.blockedFrom : wf.states.has('FAILED') ? 'FAILED' : undefined;
      if (!to)
        throw new WorkError('precondition', `el workflow ${wf.name} no tiene a dónde ir desde BLOCKED`);
      this.host.emit({
        type: 'workflow.transition',
        taskId: run.taskId,
        repo: run.repo,
        from: 'BLOCKED',
        to,
        reason: o.approved
          ? `reanudada por una persona${o.note ? `: ${o.note}` : ''}`
          : `rechazada por una persona${o.note ? `: ${o.note}` : ''}`,
        retries: 0,
      });
    }
    return this.status(dir, { ref: run.taskId });
  }
}

/** `approval:` of the task's manifest.yaml, keeping the rest of the file as it is. */
function setManifestApproval(root: string, taskId: string, value: 'approved' | 'rejected') {
  const file = join(taskDir(root, taskId), 'manifest.yaml');
  if (!existsSync(file)) return;
  const text = readFileSync(file, 'utf8');
  const next = /^approval:.*$/m.test(text)
    ? text.replace(/^approval:.*$/m, `approval: ${value}`)
    : `${text.replace(/\n?$/, '\n')}approval: ${value}\n`;
  if (next !== text) writeFileSync(file, next);
}
