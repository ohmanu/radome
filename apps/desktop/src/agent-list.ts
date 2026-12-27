import type { AgentRun } from '@radome/protocol';

/** The list with these agents updated or added, in the daemon's order (start, then id). */
export function mergeAgents(list: readonly AgentRun[], changed: readonly AgentRun[]): AgentRun[] {
  const byId = new Map(list.map((a) => [a.id, a]));
  for (const a of changed) byId.set(a.id, a);
  return [...byId.values()].sort(
    (a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id),
  );
}
