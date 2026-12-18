import type { StoredEvent } from '@radome/protocol';

/**
 * Who read each section of a project's memory, and when (RF-M7-05, RF-M6-07): the «analizado»
 * marks. A section is read when the memory served it whole (`read_section`); it was shown when
 * it came up in a search or among the related ones. From the event log, so it covers every
 * session and replays.
 */
export interface SectionUsage {
  ref: string;
  path: string;
  reads: number;
  shown: number;
  lastAt: string;
  /** Who read it, most recent first; people (no agent) are `persona`. */
  readers: { who: string; reads: number; lastAt: string }[];
}

const norm = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();

export function sectionUsage(
  events: readonly StoredEvent[],
  o: { root: string; path?: string | undefined },
): SectionUsage[] {
  const root = norm(o.root);
  const out = new Map<string, SectionUsage>();
  for (const e of events) {
    if (e.type !== 'memory.query' || norm(e.root) !== root) continue;
    const read = e.tool === 'read_section';
    for (const h of e.hits) {
      if (o.path && h.path !== o.path) continue;
      const ref = h.anchor ? `${h.path}#${h.anchor}` : h.path;
      const u = out.get(ref) ?? { ref, path: h.path, reads: 0, shown: 0, lastAt: e.ts, readers: [] };
      u.lastAt = e.ts;
      if (read) {
        u.reads++;
        const who = e.agentRunId ?? 'persona';
        // The latest reader goes first: events come in order, timestamps may tie.
        const i = u.readers.findIndex((x) => x.who === who);
        const r = i >= 0 ? u.readers.splice(i, 1)[0]! : { who, reads: 0, lastAt: e.ts };
        r.reads++;
        r.lastAt = e.ts;
        u.readers.unshift(r);
      } else u.shown++;
      out.set(ref, u);
    }
  }
  return [...out.values()].sort(
    (a, b) => b.reads - a.reads || b.shown - a.shown || b.lastAt.localeCompare(a.lastAt),
  );
}
