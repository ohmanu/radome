import type { AgentGraph } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { graphLines } from './agent-graph-text.ts';

const agent = (id: string, label: string, state: 'done' | 'thinking' | 'starting') => ({
  id: `agent:${id}`,
  kind: 'agent' as const,
  label,
  agentId: id,
  state,
});
const art = (name: string) => ({ id: `artifact:${name}`, kind: 'artifact' as const, label: name });
const edge = (kind: 'produces' | 'handoff', from: string, to: string) => ({
  id: `${kind}:${from}>${to}`,
  kind,
  from,
  to,
  live: false,
});

describe('graphLines', () => {
  it('tells the handoff chains as text, working agents starred', () => {
    const g: AgentGraph = {
      nodes: [
        agent('a1', 'analyst', 'done'),
        agent('a2', 'backend', 'done'),
        agent('a3', 'reviewer', 'thinking'),
        agent('b1', 'backend', 'starting'),
        art('brief.md'),
        art('plan.md'),
        art('review.md'),
      ],
      edges: [
        edge('produces', 'agent:a1', 'artifact:brief.md'),
        edge('produces', 'agent:a1', 'artifact:plan.md'),
        edge('produces', 'agent:a3', 'artifact:review.md'),
        edge('handoff', 'artifact:brief.md', 'agent:a2'),
        edge('handoff', 'artifact:plan.md', 'agent:a2'),
        edge('handoff', 'agent:a2', 'agent:a3'),
      ],
    };
    expect(graphLines(g)).toEqual([
      'analyst → [brief.md] [plan.md] → backend → reviewer* → [review.md]',
      'backend*',
    ]);
    expect(graphLines({ nodes: [], edges: [] })).toEqual([]);
  });
});
