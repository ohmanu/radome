import type { AgentState, StoredEvent } from '@radome/protocol';
import { FINISHED_STATES } from '@radome/protocol';

/**
 * The schematic graph of a session's agents (RF-M5-03, RF-M5-05; proyección `workflowGraph`
 * del análisis técnico): who worked, what each one left (artifacts), who took over from whom
 * (handoffs, live while the next one works) and what they read from the shared memory and the
 * docs. Built from the event log alone, so it replays.
 */
export interface GraphNode {
  id: string;
  kind: 'agent' | 'artifact' | 'memory' | 'doc';
  label: string;
  sub?: string;
  /** Agents: their run id and state now. */
  agentId?: string;
  state?: AgentState;
  /** Artifacts and docs: the path. */
  path?: string;
  /** Tasks the agent worked on, by its folder (a task's worktree). */
  taskId?: string;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: 'produces' | 'handoff' | 'memory' | 'reads';
  label?: string;
  /** Happening now: the agent at its end is working. */
  live: boolean;
}

export interface AgentGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

const dirKey = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
const working = (s: AgentState | undefined) => !!s && !FINISHED_STATES.includes(s);
const DOC = /\.(md|markdown)$/i;
const MAX_DOCS = 12;

interface AgentAcc {
  node: GraphNode;
  seq: number;
  sessionId: string;
  cwd: string;
  memoryTokens: number;
  docs: Map<string, number>;
}

/**
 * What the graph needs of the log, kept up to date event by event, so drawing it never reads the
 * log again. Unlike the other projections it changes in place: agents stream many events.
 */
export interface GraphLog {
  agents: Map<string, AgentAcc>;
  /** dirKey(root) → taskId */
  taskRoots: Map<string, string>;
  artifacts: { seq: number; taskId: string; path: string; kind: string }[];
}

export const emptyGraphLog = (): GraphLog => ({ agents: new Map(), taskRoots: new Map(), artifacts: [] });

const docKey = (root: string, path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '') || root;

export function applyGraphEvent({ agents, taskRoots, artifacts }: GraphLog, e: StoredEvent): void {
  switch (e.type) {
    case 'workflow.started':
      taskRoots.set(dirKey(e.root), e.taskId);
      break;
    case 'agent.started':
      agents.set(e.agentRunId, {
        node: {
          id: `agent:${e.agentRunId}`,
          kind: 'agent',
          label: e.role,
          sub: `${e.engine}${e.model ? ` · ${e.model}` : ''}`,
          agentId: e.agentRunId,
          state: 'starting',
          ...(taskRoots.get(dirKey(e.cwd)) ? { taskId: taskRoots.get(dirKey(e.cwd))! } : {}),
        },
        seq: e.seq,
        sessionId: e.sessionId,
        cwd: dirKey(e.cwd),
        memoryTokens: 0,
        docs: new Map(),
      });
      break;
    case 'agent.state': {
      const a = agents.get(e.agentRunId);
      if (a) a.node.state = e.state;
      break;
    }
    case 'agent.reassigned': {
      const a = agents.get(e.agentRunId);
      if (a) a.node.sub = `${e.engine}${e.model ? ` · ${e.model}` : ''}`;
      break;
    }
    case 'agent.tool': {
      const a = agents.get(e.agentRunId);
      if (a && e.target && DOC.test(e.target)) {
        const k = docKey(a.cwd, e.target);
        a.docs.set(k, (a.docs.get(k) ?? 0) + 1);
      }
      break;
    }
    case 'memory.query': {
      const a = e.agentRunId ? agents.get(e.agentRunId) : undefined;
      if (!a) break;
      a.memoryTokens += e.tokensServed;
      // A section read whole is a document consulted; search hits are only candidates.
      if (e.tool === 'read_section')
        for (const h of e.hits) a.docs.set(h.path, (a.docs.get(h.path) ?? 0) + 1);
      break;
    }
    case 'artifact.created':
      artifacts.push({ seq: e.seq, taskId: e.taskId, path: e.path, kind: e.kind });
      break;
    default:
      break;
  }
}

/** The graph of the agents of `sessionId` (all sessions when undefined). */
export function agentGraph(
  events: readonly StoredEvent[],
  scope: { sessionId?: string | undefined } = {},
): AgentGraph {
  const log = emptyGraphLog();
  for (const e of events) applyGraphEvent(log, e);
  return drawGraph(log, scope);
}

/** The same graph, from the log already folded. */
export function drawGraph(
  { agents, artifacts }: GraphLog,
  scope: { sessionId?: string | undefined } = {},
): AgentGraph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const list = [...agents.values()]
    .filter((a) => !scope.sessionId || a.sessionId === scope.sessionId)
    .sort((a, b) => a.seq - b.seq);
  for (const a of list) nodes.push({ ...a.node });

  // Each artifact belongs to the last agent that started in its task's folder before it.
  const produced = new Map<string, string[]>(); // agent node id → artifact node ids
  for (const art of artifacts) {
    const owner = list
      .filter((a) => a.node.taskId?.toLowerCase() === art.taskId.toLowerCase() && a.seq < art.seq)
      .at(-1);
    if (!owner) continue;
    const id = `artifact:${art.taskId}:${art.path}`;
    if (!nodes.some((n) => n.id === id))
      nodes.push({
        id,
        kind: 'artifact',
        label: art.path.split('/').pop() ?? art.path,
        sub: art.kind,
        path: art.path,
        taskId: art.taskId,
      });
    const mine = produced.get(owner.node.id) ?? [];
    if (!mine.includes(id)) {
      mine.push(id);
      produced.set(owner.node.id, mine);
      edges.push({
        id: `p:${owner.node.id}>${id}`,
        from: owner.node.id,
        to: id,
        kind: 'produces',
        live: false,
      });
    }
  }

  // Handoffs: in a task's worktree, the next agent takes over from what the previous one left.
  // Agents asked by hand in the same project are independent: no chain between them.
  const byFolder = new Map<string, AgentAcc[]>();
  for (const a of list) if (a.node.taskId) byFolder.set(a.cwd, [...(byFolder.get(a.cwd) ?? []), a]);
  for (const chain of byFolder.values())
    for (let i = 1; i < chain.length; i++) {
      const prev = chain[i - 1]!;
      const next = chain[i]!;
      const live = working(next.node.state);
      const from = produced.get(prev.node.id) ?? [prev.node.id];
      for (const f of from)
        edges.push({ id: `h:${f}>${next.node.id}`, from: f, to: next.node.id, kind: 'handoff', live });
    }

  // Shared memory: one node, an edge per agent with what it served.
  const users = list.filter((a) => a.memoryTokens > 0);
  if (users.length) {
    nodes.push({ id: 'memory', kind: 'memory', label: 'memoria compartida' });
    for (const a of users)
      edges.push({
        id: `m:${a.node.id}`,
        from: 'memory',
        to: a.node.id,
        kind: 'memory',
        label: `${a.memoryTokens} tok`,
        live: working(a.node.state),
      });
  }

  // Docs consulted: the most read ones, shared between agents.
  const reads = new Map<string, number>();
  for (const a of list) for (const [p, n] of a.docs) reads.set(p, (reads.get(p) ?? 0) + n);
  const top = new Set(
    [...reads.entries()]
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .slice(0, MAX_DOCS)
      .map(([p]) => p),
  );
  for (const p of top) nodes.push({ id: `doc:${p}`, kind: 'doc', label: p.split('/').pop() ?? p, path: p });
  for (const a of list)
    for (const [p, n] of a.docs)
      if (top.has(p))
        edges.push({
          id: `r:${p}>${a.node.id}`,
          from: `doc:${p}`,
          to: a.node.id,
          kind: 'reads',
          ...(n > 1 ? { label: `×${n}` } : {}),
          live: false,
        });

  return { nodes, edges };
}
