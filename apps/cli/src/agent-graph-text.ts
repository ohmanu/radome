import { FINISHED_STATES, type AgentGraph, type AgentState } from '@radome/protocol';

const isWorking = (s: AgentState) => s !== 'paused' && !FINISHED_STATES.includes(s);

/** The graph as text, for a terminal without a RADOME window: the handoff chains. */
export function graphLines(g: AgentGraph): string[] {
  const label = (id: string) => {
    const n = g.nodes.find((x) => x.id === id);
    if (!n) return id;
    return n.kind === 'agent' ? `${n.label}${!!n.state && isWorking(n.state) ? '*' : ''}` : `[${n.label}]`;
  };
  const out: string[] = [];
  const firsts = g.nodes.filter(
    (n) => n.kind === 'agent' && !g.edges.some((e) => e.kind === 'handoff' && e.to === n.id),
  );
  for (const start of firsts) {
    const parts: string[] = [];
    let cur: string | undefined = start.id;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const made = g.edges.filter((e) => e.kind === 'produces' && e.from === cur).map((e) => label(e.to));
      parts.push(made.length ? `${label(cur)} → ${made.join(' ')}` : label(cur));
      const id: string = cur;
      cur = g.edges.find(
        (e) =>
          e.kind === 'handoff' &&
          (e.from === id || g.edges.some((p) => p.kind === 'produces' && p.from === id && p.to === e.from)),
      )?.to;
    }
    out.push(parts.join(' → '));
  }
  return out;
}
