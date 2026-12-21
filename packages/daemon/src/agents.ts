import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  AgentError,
  COMPACT_PROMPT,
  compactedPrompt,
  composeBrief,
  continuationPrompt,
  estimateTokens,
  fallbackSummary,
  findAgent,
  isRunning,
  nextAgentId,
  planCompact,
  planPause,
  planReassign,
  planResume,
  planStop,
  resolveAssignment,
  type AgentsState,
} from '@radome/core';
import type {
  AgentRun,
  Engine,
  EngineInfo,
  RadEvent,
  RadomeConfig,
  Role,
  StoredEvent,
  TokenUsage,
} from '@radome/protocol';
import type { AgentProcess, Launcher, McpServer, Signal } from '@radome/providers';

export interface AgentHost {
  emit(e: RadEvent): StoredEvent;
  agents(): AgentsState;
  home: string;
  env(): Record<string, string>;
  launcher: Launcher;
  engines(): Promise<EngineInfo[]>;
  /** Goal of a role, from the kit's roles.yaml. */
  roleGoal(role: Role): string | undefined;
  /** Installed skills named by a role, relative to the agent's project. */
  roleSkills?(a: Pick<AgentRun, 'role' | 'cwd'>): { name: string; path: string }[];
  /**
   * The credential of an agent run (the same one while it is valid), given to its engine and to
   * its radome-memory: with it radomed knows the caller is that agent (core/caller.ts).
   */
  credential?(agentRunId: string): string;
  /** Its process ended: the credential stops working. */
  revoke?(agentRunId: string): void;
  /** Shared memory for an agent: the radome-memory server and the knowledge map (F4). None without a project. */
  memory?(a: Pick<AgentRun, 'id' | 'sessionId' | 'role' | 'cwd'>): Promise<AgentMemory | undefined>;
  /** Context percentage at which an agent is compacted on its own (policy compact_at_context_pct). */
  compactAt?(): number | undefined;
  /** Keep a compaction summary in the shared memory; returns the fact's id. */
  remember?(a: AgentRun, summary: string): Promise<string | undefined>;
}

export interface AgentMemory {
  mcp: McpServer;
  map: string;
}

export class EngineUnavailable extends Error {}

/**
 * Forge credentials an agent must not have: pushing, opening MRs and commenting go through
 * radomed and its policy (ADR-0010), never straight from an agent's shell.
 */
const FORGE_SECRETS =
  /^(GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|GITLAB_TOKEN|GLAB_TOKEN|CI_JOB_TOKEN)$/i;

/** The environment of an agent's engine: the daemon's, without forge credentials, plus who it is. */
export function agentEnv(
  base: Record<string, string>,
  a: Pick<AgentRun, 'id' | 'sessionId'>,
  credential: string | undefined,
): Record<string, string> {
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !FORGE_SECRETS.test(k)));
  return {
    ...env,
    RADOME: '1',
    RADOME_SESSION: a.sessionId,
    RADOME_AGENT: a.id,
    // Not *_TOKEN: Codex drops variables with TOKEN, KEY or SECRET from its shells.
    ...(credential ? { RADOME_AGENT_CREDENTIAL: credential } : {}),
  };
}

export interface AskInput {
  prompt: string;
  role: Role;
  sessionId: string;
  cwd: string;
  config: Pick<RadomeConfig, 'engines'> | undefined;
  engine?: Engine | undefined;
  model?: string | undefined;
  write: boolean;
}

const addUsage = (a: TokenUsage | undefined, b: TokenUsage): TokenUsage => ({
  input: (a?.input ?? 0) + b.input,
  output: (a?.output ?? 0) + b.output,
  cacheRead: (a?.cacheRead ?? 0) + b.cacheRead,
  cacheWrite: (a?.cacheWrite ?? 0) + b.cacheWrite,
  ...(a?.premiumRequests !== undefined || b.premiumRequests !== undefined
    ? { premiumRequests: (a?.premiumRequests ?? 0) + (b.premiumRequests ?? 0) }
    : {}),
});

/**
 * Runs agents on the engines' official CLIs and records what they do as `agent.*` events.
 * Pause and reassign stop the process; resume relaunches it on the same engine session.
 */
export class AgentManager {
  private readonly host: AgentHost;
  private readonly procs = new Map<string, AgentProcess>();
  /** Usage already counted before the current process (resumes and reassignments add up). */
  private readonly usageBase = new Map<string, TokenUsage | undefined>();
  /** Agents writing their compaction summary: what they say is kept here, not shown as an answer. */
  private readonly compacting = new Map<
    string,
    { text: string; usedTokens?: number | undefined; auto: boolean }
  >();

  constructor(host: AgentHost) {
    this.host = host;
  }

  get running(): number {
    return this.procs.size;
  }

  /** Agents that were running when radomed stopped have no process any more. */
  recover(): void {
    for (const a of this.host.agents().agents.values())
      if (isRunning(a.state))
        this.host.emit({
          type: 'agent.state',
          agentRunId: a.id,
          state: 'failed',
          error: 'radomed se detuvo mientras trabajaba: rad agent resume para seguir',
        });
  }

  async ask(i: AskInput): Promise<AgentRun> {
    const { engine, model } = resolveAssignment(i.config, i.role, { engine: i.engine, model: i.model });
    const path = await this.enginePath(engine);
    const id = nextAgentId(this.host.agents(), i.role);
    const memory = await this.memoryFor({ id, sessionId: i.sessionId, role: i.role, cwd: i.cwd });
    const brief = this.brief(i.role, i.prompt, memory, i.cwd);
    this.host.emit({
      type: 'agent.started',
      agentRunId: id,
      sessionId: i.sessionId,
      role: i.role,
      engine,
      model,
      prompt: i.prompt,
      cwd: i.cwd,
      write: i.write,
      briefTokens: estimateTokens(brief),
    });
    this.launch(this.get(id), path, brief, undefined, memory?.mcp);
    return this.get(id);
  }

  pause(ref: string): AgentRun {
    const a = findAgent(this.host.agents(), ref);
    planPause(a);
    this.kill(a.id);
    this.host.emit({ type: 'agent.state', agentRunId: a.id, state: 'paused' });
    return this.get(a.id);
  }

  async resume(ref: string, prompt?: string): Promise<AgentRun> {
    const a = findAgent(this.host.agents(), ref);
    planResume(a);
    const path = await this.enginePath(a.engine);
    const memory = await this.memoryFor(a);
    this.host.emit({ type: 'agent.state', agentRunId: a.id, state: 'starting' });
    this.launch(this.get(a.id), path, continuationPrompt(a, prompt), a.engineSessionId, memory?.mcp);
    return this.get(a.id);
  }

  stop(ref: string): AgentRun {
    const a = findAgent(this.host.agents(), ref);
    planStop(a);
    this.kill(a.id);
    this.host.emit({ type: 'agent.state', agentRunId: a.id, state: 'stopped' });
    return this.get(a.id);
  }

  async reassign(ref: string, engine: Engine, model?: string): Promise<AgentRun> {
    const a = findAgent(this.host.agents(), ref);
    planReassign(a, engine);
    const path = await this.enginePath(engine);
    this.kill(a.id);
    this.host.emit({ type: 'agent.reassigned', agentRunId: a.id, engine, model: model ?? '' });
    this.host.emit({ type: 'agent.state', agentRunId: a.id, state: 'starting' });
    const moved = this.get(a.id);
    const memory = await this.memoryFor(moved);
    // A new engine starts from nothing: it gets the brief again.
    this.launch(
      moved,
      path,
      this.brief(moved.role, continuationPrompt(moved), memory, moved.cwd),
      undefined,
      memory?.mcp,
    );
    return this.get(a.id);
  }

  /**
   * rad compact (RF-M0-05): the agent summarises its work in its own engine session, the summary
   * goes to the shared memory, and the agent starts again with a clean context and that summary.
   * Without an engine session, or if the summary fails, RADOME writes the summary from what it knows.
   */
  async compact(ref: string, o: { auto?: boolean } = {}): Promise<AgentRun> {
    const a = findAgent(this.host.agents(), ref);
    planCompact(a);
    if (isRunning(a.state)) this.kill(a.id);
    this.host.emit({ type: 'agent.state', agentRunId: a.id, state: 'compacting' });
    this.compacting.set(a.id, { text: '', usedTokens: a.context?.usedTokens, auto: o.auto === true });
    if (a.engineSessionId)
      try {
        const path = await this.enginePath(a.engine);
        // Read-only and without tools: it only writes the summary.
        this.launch(this.get(a.id), path, COMPACT_PROMPT, a.engineSessionId, undefined, false);
        return this.get(a.id);
      } catch {
        /* no engine: RADOME's summary */
      }
    await this.restartCompacted(a.id, undefined);
    return this.get(a.id);
  }

  private async restartCompacted(id: string, text: string | undefined): Promise<void> {
    const c = this.compacting.get(id);
    this.compacting.delete(id);
    const a = this.get(id);
    const own = text?.trim();
    const summary = own || fallbackSummary(a);
    let factId: string | undefined;
    try {
      factId = await this.host.remember?.(a, summary);
    } catch {
      /* no project memory: the summary still travels in the prompt */
    }
    this.host.emit({
      type: 'agent.compacted',
      agentRunId: id,
      summary,
      by: own ? 'agent' : 'radome',
      ...(factId ? { factId } : {}),
      ...(c?.usedTokens !== undefined ? { usedTokens: c.usedTokens } : {}),
      ...(c?.auto ? { auto: true } : {}),
    });
    this.host.emit({ type: 'agent.state', agentRunId: id, state: 'starting' });
    const fresh = this.get(id);
    try {
      const path = await this.enginePath(fresh.engine);
      const memory = await this.memoryFor(fresh);
      this.launch(
        fresh,
        path,
        this.brief(fresh.role, compactedPrompt(fresh, summary), memory, fresh.cwd),
        undefined,
        memory?.mcp,
      );
    } catch (e) {
      this.host.emit({ type: 'agent.state', agentRunId: id, state: 'failed', error: (e as Error).message });
    }
  }

  /** radomed is stopping: running agents are paused so they can be resumed later. */
  shutdown(): void {
    for (const id of [...this.procs.keys()]) {
      this.kill(id);
      this.host.emit({ type: 'agent.state', agentRunId: id, state: 'paused' });
    }
  }

  private get(id: string): AgentRun {
    return findAgent(this.host.agents(), id);
  }

  private kill(id: string) {
    const p = this.procs.get(id);
    this.procs.delete(id);
    p?.stop();
  }

  private async enginePath(engine: Engine): Promise<string> {
    const info = (await this.host.engines()).find((e) => e.id === engine);
    if (!info?.installed || !info.path)
      throw new EngineUnavailable(
        `${info?.label ?? engine} no está instalado en este equipo (${info?.install ?? 'consulta rad engine list'})`,
      );
    return info.path;
  }

  private async memoryFor(
    a: Pick<AgentRun, 'id' | 'sessionId' | 'role' | 'cwd'>,
  ): Promise<AgentMemory | undefined> {
    try {
      return await this.host.memory?.(a);
    } catch {
      return undefined; // no project or no index: the agent works without memory
    }
  }

  /** Role, installed skills, knowledge map and task: what the agent starts with. */
  private brief(role: Role, task: string, memory: AgentMemory | undefined, cwd: string): string {
    let skills: { name: string; path: string }[] = [];
    try {
      skills = this.host.roleSkills?.({ role, cwd }) ?? [];
    } catch {
      /* skills are optional context; a missing kit or lock must not stop the agent */
    }
    return composeBrief({
      role,
      goal: this.host.roleGoal(role),
      map: memory?.map,
      tools: memory?.mcp.tools,
      skills,
      task,
    });
  }

  private launch(
    a: AgentRun,
    path: string,
    text: string,
    resume?: string,
    mcp?: McpServer,
    write: boolean = a.write,
  ) {
    const dir = join(this.host.home, 'agents');
    mkdirSync(dir, { recursive: true });
    this.usageBase.set(a.id, a.usage);
    const proc = this.host.launcher({
      engine: a.engine,
      path,
      env: agentEnv(this.host.env(), a, this.host.credential?.(a.id)),
      request: {
        prompt: text,
        cwd: a.cwd,
        model: a.model || undefined,
        resume,
        write,
        usageFile: join(dir, `${a.id}.usage.json`),
        mcp,
      },
      onSignal: (s) => {
        if (this.procs.get(a.id) === proc) this.signal(a.id, s);
      },
    });
    this.procs.set(a.id, proc);
    void proc.finished.then(() => {
      // A relaunch (resume, compaction) already replaced it: that one keeps the credential.
      const now = this.procs.get(a.id);
      if (now && now !== proc) return;
      this.procs.delete(a.id);
      this.host.revoke?.(a.id);
    });
  }

  private signal(id: string, s: Signal) {
    const emit = (e: RadEvent) => this.host.emit(e);
    const current = this.host.agents().agents.get(id);
    const c = this.compacting.get(id);
    if (c) {
      // Writing its summary: only the cost is recorded; the text is the summary, not an answer.
      if (s.kind === 'text' && s.text) c.text = s.text;
      else if (s.kind === 'usage')
        emit({ type: 'agent.usage', agentRunId: id, usage: addUsage(this.usageBase.get(id), s.usage) });
      else if (s.kind === 'done' || s.kind === 'error') {
        this.procs.delete(id);
        void this.restartCompacted(id, s.kind === 'done' ? c.text : undefined);
      }
      return;
    }
    switch (s.kind) {
      case 'session':
        if (s.id)
          emit({
            type: 'agent.session',
            agentRunId: id,
            engineSessionId: s.id,
            ...(s.model ? { model: s.model } : {}),
          });
        return;
      case 'thinking':
        if (current?.state !== 'thinking') emit({ type: 'agent.state', agentRunId: id, state: 'thinking' });
        return;
      case 'tool':
        emit({ type: 'agent.tool', agentRunId: id, tool: s.tool, ...(s.target ? { target: s.target } : {}) });
        return;
      case 'text':
        if (s.text) emit({ type: 'agent.message', agentRunId: id, text: s.text });
        return;
      case 'context': {
        emit({
          type: 'agent.context',
          agentRunId: id,
          usedTokens: s.used,
          windowTokens: s.window,
          estimated: s.estimated,
        });
        // Only a measured context compacts on its own: an estimate (Codex, Copilot) can overshoot,
        // and compacting restarts the agent, which then repeats its work.
        const at = this.host.compactAt?.();
        if (at && !s.estimated && s.window > 0 && (s.used / s.window) * 100 >= at)
          void this.compact(id, { auto: true }).catch(() => undefined);
        return;
      }
      case 'usage':
        emit({ type: 'agent.usage', agentRunId: id, usage: addUsage(this.usageBase.get(id), s.usage) });
        return;
      case 'limit': {
        const engine = current?.engine;
        const prev = engine ? this.host.agents().limits.get(`${engine}/${s.window}`) : undefined;
        if (engine && prev?.utilization !== s.utilization)
          emit({
            type: 'engine.limits',
            engine,
            window: s.window,
            utilization: s.utilization,
            ...(s.resetsAt ? { resetsAt: s.resetsAt } : {}),
          });
        return;
      }
      case 'done':
        this.procs.delete(id);
        emit({ type: 'agent.state', agentRunId: id, state: 'done' });
        return;
      case 'error':
        this.procs.delete(id);
        emit({ type: 'agent.state', agentRunId: id, state: 'failed', error: s.message });
        return;
    }
  }
}

export { AgentError };
