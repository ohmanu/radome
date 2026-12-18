import type { RadEvent, StoredEvent } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { agentGraph } from './agent-graph.ts';

let seq = 0;
const ev = (e: RadEvent): StoredEvent => ({ ...e, seq: ++seq, ts: '2026-12-18T10:00:00Z' }) as StoredEvent;
const root = 'C:/r/.radome/worktrees/feat-7';
const started = (id: string, role: string, sessionId = 's', cwd = root) =>
  ev({
    type: 'agent.started',
    sessionId,
    agentRunId: id,
    role: role as never,
    engine: 'codex',
    model: id === 'a1' ? 'gpt' : '',
    prompt: 'p',
    cwd,
  });

function demo() {
  seq = 0;
  return [
    ev({
      type: 'workflow.started',
      taskId: '7',
      repo: 'C:/r',
      root: 'c:\\r\\.radome\\worktrees\\feat-7\\',
      workflow: 'feature',
      state: 'NEW',
    }),
    started('a1', 'analyst'),
    ev({
      type: 'memory.query',
      root: 'C:/r',
      tool: 'search',
      query: 'q',
      hits: [{ path: 'docs/x.md', anchor: '', tokens: 5 }],
      tokensServed: 40,
      ms: 1,
      agentRunId: 'a1',
    }),
    ev({
      type: 'memory.query',
      root: 'C:/r',
      tool: 'read_section',
      query: 'q',
      hits: [{ path: 'docs/adr.md', anchor: 'a', tokens: 5 }],
      tokensServed: 60,
      ms: 1,
      agentRunId: 'a1',
    }),
    ev({ type: 'agent.tool', agentRunId: 'a1', tool: 'Read', target: './docs/adr.md' }),
    ev({ type: 'agent.tool', agentRunId: 'a1', tool: 'Read', target: 'src/a.ts' }),
    ev({ type: 'agent.tool', agentRunId: 'zz', tool: 'Read', target: 'x.md' }),
    ev({
      type: 'memory.query',
      root: 'C:/r',
      tool: 'search',
      query: 'q',
      hits: [],
      tokensServed: 9,
      ms: 1,
      agentRunId: 'zz',
    }),
    ev({ type: 'agent.state', agentRunId: 'a1', state: 'done' }),
    ev({ type: 'agent.state', agentRunId: 'zz', state: 'done' }),
    ev({ type: 'artifact.created', taskId: '7', kind: 'brief', path: '.radome/tasks/7/brief.md' }),
    ev({ type: 'artifact.created', taskId: '7', kind: 'plan', path: '.radome/tasks/7/plan.md' }),
    ev({ type: 'artifact.created', taskId: '9', kind: 'plan', path: '.radome/tasks/9/plan.md' }),
    started('a2', 'backend'),
    ev({ type: 'agent.reassigned', agentRunId: 'a2', engine: 'claude', model: 'opus' }),
    ev({ type: 'agent.reassigned', agentRunId: 'nope', engine: 'claude', model: '' }),
    ev({ type: 'agent.state', agentRunId: 'a2', state: 'done' }),
    started('a3', 'reviewer'),
    ev({ type: 'agent.state', agentRunId: 'a3', state: 'thinking' }),
    ev({
      type: 'memory.query',
      root: 'C:/r',
      tool: 'recall',
      query: '',
      hits: [],
      tokensServed: 5,
      ms: 1,
      agentRunId: 'a3',
    }),
    started('o1', 'analyst', 'other'),
    started('b1', 'backend', 's', 'C:/r'),
    started('b2', 'backend', 's', 'C:/r'),
    ev({ type: 'artifact.created', taskId: '7', kind: 'review', path: '.radome/tasks/7/review.md' }),
  ];
}

describe('agentGraph (RF-M5-03, RF-M5-05)', () => {
  it('links agents, their artifacts, handoffs, memory and docs of a session', () => {
    const g = agentGraph(demo(), { sessionId: 's' });
    expect(g.nodes.map((n) => n.id)).toEqual([
      'agent:a1',
      'agent:a2',
      'agent:a3',
      'agent:b1',
      'agent:b2',
      'artifact:7:.radome/tasks/7/brief.md',
      'artifact:7:.radome/tasks/7/plan.md',
      'artifact:7:.radome/tasks/7/review.md',
      'memory',
      'doc:docs/adr.md',
    ]);
    expect(g.nodes[0]).toMatchObject({ label: 'analyst', sub: 'codex · gpt', state: 'done', taskId: '7' });
    expect(g.nodes[1]).toMatchObject({ sub: 'claude · opus' });
    expect(g.nodes[3]).not.toHaveProperty('taskId');
    expect(g.edges.map((e) => [e.kind, e.from, e.to, e.label ?? '', e.live])).toEqual([
      ['produces', 'agent:a1', 'artifact:7:.radome/tasks/7/brief.md', '', false],
      ['produces', 'agent:a1', 'artifact:7:.radome/tasks/7/plan.md', '', false],
      ['produces', 'agent:a3', 'artifact:7:.radome/tasks/7/review.md', '', false],
      ['handoff', 'artifact:7:.radome/tasks/7/brief.md', 'agent:a2', '', false],
      ['handoff', 'artifact:7:.radome/tasks/7/plan.md', 'agent:a2', '', false],
      ['handoff', 'agent:a2', 'agent:a3', '', true],
      ['memory', 'memory', 'agent:a1', '100 tok', false],
      ['memory', 'memory', 'agent:a3', '5 tok', true],
      ['reads', 'doc:docs/adr.md', 'agent:a1', '×2', false],
    ]);
  });

  it('takes every session when none is given, and is empty without agents', () => {
    expect(agentGraph(demo()).nodes.some((n) => n.id === 'agent:o1')).toBe(true);
    expect(agentGraph([])).toEqual({ nodes: [], edges: [] });
  });

  it('keeps only the most read docs', () => {
    seq = 0;
    const events = [started('a', 'analyst')];
    for (let i = 0; i < 15; i++)
      for (let n = 0; n <= i; n++)
        events.push(ev({ type: 'agent.tool', agentRunId: 'a', tool: 'Read', target: `d${i}.md` }));
    const docs = agentGraph(events).nodes.filter((n) => n.kind === 'doc');
    expect(docs).toHaveLength(12);
    expect(docs[0]).toMatchObject({ path: 'd14.md', label: 'd14.md' });
  });
});
