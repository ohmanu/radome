import {
  flowKey,
  overBudget,
  planStep,
  effectiveBudget,
  spentBudget,
  type AgentsState,
  type Budget,
  type FlowRun,
  type FlowsState,
  type JobKind,
} from '@radome/core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readTaskFiles, taskDir } from '@radome/git';
import type { AgentRun, Engine, EngineInfo, PolicyFile, Role, StoredEvent, Task } from '@radome/protocol';
import type { FlowService } from './flows.ts';
import type { WorkService } from './work.ts';

export interface SchedulerHost {
  flows(): FlowsState;
  agents(): AgentsState;
  policy(): PolicyFile | undefined;
  engines(): Promise<EngineInfo[]>;
  /** Stop an agent (budget, rad flow stop) and move one to another engine (fallback). */
  stopAgent(id: string): void;
  reassign(id: string, engine: Engine): Promise<AgentRun>;
  now(): number;
  /** How often runs waiting on CI are checked again; 60 s by default. */
  pollMs?: number | undefined;
}

export interface Job {
  kind: JobKind;
  why: string;
  agentId?: string | undefined;
  startedAt: number;
}

interface Memory {
  /** Jobs run since the last transition (a retry back to the same state counts as a new visit). */
  visit: number;
  tried: Set<JobKind>;
  /** HEAD when the last retry sent the run back to the worker. */
  fixSha?: string | undefined;
}

/** Role of the worker that implements, when the manifest says nothing (RF-M3-03). */
const DEFAULT_WORKER: Role = 'backend';

/**
 * The scheduler (RF-M3-03/05, ADR-0012): drives the runs set to auto. For each one it asks
 * planStep what is missing and runs that job (an agent, the runner, a push), at most
 * `max_parallel_workers` at a time, inside the run's budget. When a job leaves the state no
 * better, or the budget runs out, the run is BLOCKED for a person. An agent that fails moves to
 * another installed engine before giving up (RF-M2-07).
 */
export class Scheduler {
  private readonly host: SchedulerHost;
  private readonly flows: FlowService;
  private readonly work: WorkService;
  private readonly jobs = new Map<string, Job>();
  private readonly memory = new Map<string, Memory>();
  private ticking = false;
  private stopped = false;
  /** Work in flight (a pass, a verification, a commit): drain() waits for it. */
  private readonly inflight = new Set<Promise<unknown>>();
  private again = false;
  private poll: ReturnType<typeof setTimeout> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: SchedulerHost, flows: FlowService, work: WorkService) {
    this.host = host;
    this.flows = flows;
    this.work = work;
  }

  job(run: Pick<FlowRun, 'repo' | 'taskId'>): Job | undefined {
    return this.jobs.get(flowKey(run.repo, run.taskId));
  }

  /** Every stored event: a finished agent ends its job; anything about a run may unblock it. */
  onEvent(e: StoredEvent): void {
    if (e.type === 'agent.state') {
      const hit = [...this.jobs.entries()].find(([, j]) => j.agentId === e.agentRunId);
      if (!hit) return;
      const [key, job] = hit;
      if (e.state === 'done') this.finishAgentJob(key, job);
      else if (e.state === 'failed') void this.fallback(key, job, e.error);
      else if (e.state === 'stopped') {
        this.jobs.delete(key);
        const run = this.host.flows().runs.get(key);
        if (run?.auto) this.flows.setAuto(run, false, 'una persona detuvo el agente');
      }
      return;
    }
    if (e.type === 'agent.usage') {
      if ([...this.jobs.values()].some((j) => j.agentId === e.agentRunId)) this.kick();
      return;
    }
    if (
      e.type === 'workflow.auto' ||
      e.type === 'workflow.transition' ||
      e.type === 'approval.resolved' ||
      e.type === 'mr.created' ||
      e.type === 'workflow.started'
    )
      this.kick();
  }

  /** Look at the auto runs soon (after the current event's follow-ups). */
  kick(): void {
    if (this.timer || this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.track(this.tick());
    }, 0);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.poll);
  }

  /** Stop, and wait for what is in flight (radomed stopping, tests). */
  async drain(): Promise<void> {
    this.stop();
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.inflight.add(p);
    void p.then(
      () => this.inflight.delete(p),
      () => this.inflight.delete(p),
    );
    return p;
  }

  /** One pass over the auto runs. Re-entrant calls collapse into one more pass. */
  async tick(): Promise<void> {
    if (this.ticking) {
      this.again = true;
      return;
    }
    this.ticking = true;
    try {
      do {
        this.again = false;
        let waiting = false;
        const runs = [...this.host.flows().runs.entries()]
          .filter(([, r]) => r.auto)
          .sort(([, a], [, b]) => a.updatedAt.localeCompare(b.updatedAt));
        for (const [key, run] of runs) {
          if (this.jobs.has(key)) {
            this.checkBudget(key, run);
            continue;
          }
          try {
            if ((await this.drive(key, run)) === 'wait') waiting = true;
          } catch (e) {
            this.flows.block(run, `el scheduler no pudo seguir: ${(e as Error).message}`);
          }
        }
        clearTimeout(this.poll);
        if (waiting) this.poll = setTimeout(() => this.kick(), this.host.pollMs ?? 60_000);
      } while (this.again);
    } finally {
      this.ticking = false;
    }
  }

  private memo(key: string, run: FlowRun): Memory {
    let m = this.memory.get(key);
    if (!m) {
      m = { visit: run.history.length, tried: new Set() };
      this.memory.set(key, m);
    } else if (m.visit !== run.history.length) {
      m.visit = run.history.length;
      m.tried = new Set();
    }
    return m;
  }

  private limit(run: FlowRun): Budget {
    const tf = readTaskFiles(run.root, run.taskId);
    const b = tf.manifest?.ok ? tf.manifest.value.budget : undefined;
    const p = this.host.policy()?.execution.budget;
    return effectiveBudget(
      b && typeof b === 'object' ? { tokens: b.tokens, minutes: b.minutes } : undefined,
      p ? { tokens: p.tokens_per_task, minutes: p.minutes_per_task } : undefined,
    );
  }

  /** What the task's agents spent since the budget window opened (working time, not waiting). */
  private spent(run: FlowRun): Budget {
    const now = this.host.now();
    const since = run.autoSince ? Date.parse(run.autoSince) : now;
    return spentBudget(this.host.agents().agents.values(), run.root, since, now);
  }

  /** Over budget: stop what runs and hand it to a person. */
  private checkBudget(key: string, run: FlowRun): boolean {
    const over = overBudget(this.limit(run), this.spent(run));
    if (!over) return false;
    const job = this.jobs.get(key);
    this.jobs.delete(key);
    if (job?.agentId) this.host.stopAgent(job.agentId);
    this.flows.block(this.host.flows().runs.get(key) ?? run, over);
    return true;
  }

  private running(): number {
    return this.jobs.size;
  }

  /** Decide and start the next thing for one run. */
  private async drive(key: string, run: FlowRun): Promise<'wait' | void> {
    if (this.checkBudget(key, run)) return;
    const wf = this.flows.workflowOf(run);
    const facts = await this.flows.facts(run);
    const gates = await this.flows.gates(run, wf, facts);
    const m = this.memo(key, run);
    const step = planStep({
      wf,
      state: run.state,
      gates,
      artifacts: artifactsOf(run),
      mr: {
        exists: Boolean(facts.mr),
        behind: Boolean(facts.mr?.headSha && facts.mr.headSha !== facts.headSha),
      },
      needsFix: m.fixSha !== undefined && m.fixSha === facts.headSha,
      tried: m.tried,
    });
    switch (step.kind) {
      case 'idle':
        return;
      case 'wait':
        return 'wait';
      case 'ask':
        this.flows.ask(run, step.reason);
        return;
      case 'block':
        this.flows.block(run, step.reason);
        return;
      case 'advance': {
        const outcome = this.flows.move(run, wf, gates);
        if (outcome.kind === 'retry') {
          // The worker gets the failure next, on this same commit.
          const next = this.memo(key, this.host.flows().runs.get(key)!);
          next.fixSha = facts.headSha;
        } else this.memo(key, this.host.flows().runs.get(key)!).fixSha = undefined;
        this.again = true;
        return;
      }
      case 'job': {
        const max = this.host.policy()?.execution.max_parallel_workers ?? 2;
        if (this.running() >= max) return; // queued: picked up when a job ends
        m.tried.add(step.job);
        const failed = gates.filter((g) => g.status === 'FAIL');
        // A run sent back from REVIEWING by CI no longer has that gate in view: ask the forge.
        const fix =
          step.job === 'implement'
            ? [
                ...(await this.flows.evidenceFailures(run).catch(() => [])),
                ...(await this.flows.ciFailures(run).catch(() => [])),
              ]
            : [];
        await this.start(key, run, step.job, step.why, [
          ...failed.map((g) => `${g.gate}: ${g.detail}`),
          ...fix,
        ]);
        return;
      }
    }
  }

  private async task(run: FlowRun): Promise<Task> {
    return this.work.task(await this.work.repo(run.root), run.taskId);
  }

  private async start(key: string, run: FlowRun, kind: JobKind, why: string, failures: string[]) {
    const job: Job = { kind, why, startedAt: this.host.now() };
    this.jobs.set(key, job);
    const track = (a: AgentRun) => (job.agentId = a.id);
    try {
      switch (kind) {
        case 'analyze': {
          const r = await this.work.analyze(run.root, run.taskId, {});
          track(r.agents[0]!);
          return;
        }
        case 'architect':
          track(await this.work.architect(run.root, await this.task(run)));
          return;
        case 'implement': {
          const task = await this.task(run);
          track(await this.work.implement(run.root, task, { role: DEFAULT_WORKER, failures }));
          return;
        }
        case 'review': {
          const r = await this.work.mrReview(run.root, {});
          track(r.agent);
          return;
        }
        case 'verify':
        case 'push':
          // In the background: a verification takes minutes and other runs go on meanwhile.
          void this.track<unknown>(
            kind === 'verify'
              ? this.work.runVerify(run.root, run.taskId)
              : this.work.pushBranch(run.root, run.taskId),
          )
            .catch((e: Error) => this.flows.block(run, `${kind} falló: ${e.message}`))
            .finally(() => {
              this.jobs.delete(key);
              this.kick();
            });
          return;
      }
    } catch (e) {
      this.jobs.delete(key);
      throw e;
    }
  }

  /** An agent job is done: commit a worker's changes, then look again. */
  private finishAgentJob(key: string, job: Job) {
    const run = this.host.flows().runs.get(key);
    const done = async () => {
      if (run && job.kind === 'implement') {
        const r = await this.work.commitWork(run.root, await this.task(run));
        if (r.outside.length)
          this.flows.block(
            run,
            `el worker tocó ficheros fuera del alcance: ${r.outside.slice(0, 5).join(', ')}`,
          );
      }
    };
    void this.track(done())
      .catch((e: Error) => run && this.flows.block(run, `no se pudo cerrar el trabajo: ${e.message}`))
      .finally(() => {
        this.jobs.delete(key);
        this.kick();
      });
  }

  /** RF-M2-07: a failed agent moves to another installed engine it has not tried yet. */
  private fallback(key: string, job: Job, error?: string): Promise<void> {
    return this.track(this.fallbackNow(key, job, error));
  }

  private async fallbackNow(key: string, job: Job, error?: string) {
    const a = job.agentId ? this.host.agents().agents.get(job.agentId) : undefined;
    const run = this.host.flows().runs.get(key);
    const tried = new Set<Engine>([...(a?.previousEngines ?? []), ...(a ? [a.engine] : [])]);
    const next = (await this.host.engines()).find(
      (e) => e.installed && e.auth !== 'none' && !tried.has(e.id),
    );
    if (a && next) {
      try {
        await this.host.reassign(a.id, next.id);
        return;
      } catch {
        /* fall through: give up */
      }
    }
    this.jobs.delete(key);
    if (run)
      this.flows.block(
        run,
        `el agente ${a?.id ?? ''} falló${error ? `: ${error}` : ''}${tried.size > 1 ? ` (probado con ${[...tried].join(', ')})` : ''}`,
      );
  }
}

/** Artifacts present in the task folder, by the names the workflows use. */
function artifactsOf(run: FlowRun): Set<string> {
  const tf = readTaskFiles(run.root, run.taskId);
  const out = new Set<string>();
  if (tf.brief !== undefined) out.add('brief');
  if (tf.plan !== undefined) out.add('plan');
  if (tf.manifest?.ok) out.add('task-manifest');
  if (existsSync(join(taskDir(run.root, run.taskId), 'adr-draft.md'))) out.add('adr');
  if (existsSync(join(taskDir(run.root, run.taskId), 'report.md'))) out.add('report');
  return out;
}
