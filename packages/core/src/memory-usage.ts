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

/** Root → ref → its usage, kept up to date event by event (in place, like GraphLog). */
export type UsageLog = Map<string, Map<string, SectionUsage>>;

export function applyUsageEvent(log: UsageLog, e: StoredEvent): void {
  if (e.type !== 'memory.query' || !e.hits.length) return;
  const root = norm(e.root);
  const out = log.get(root) ?? new Map<string, SectionUsage>();
  log.set(root, out);
  const read = e.tool === 'read_section';
  for (const h of e.hits) {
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

export function sectionUsage(
  events: readonly StoredEvent[],
  o: { root: string; path?: string | undefined },
): SectionUsage[] {
  const log: UsageLog = new Map();
  for (const e of events) applyUsageEvent(log, e);
  return usageOf(log, o);
}

/** The sections of a project (or of one of its documents), most read first. */
export function usageOf(log: UsageLog, o: { root: string; path?: string | undefined }): SectionUsage[] {
  return [...(log.get(norm(o.root))?.values() ?? [])]
    .filter((u) => !o.path || u.path === o.path)
    .sort((a, b) => b.reads - a.reads || b.shown - a.shown || b.lastAt.localeCompare(a.lastAt));
}
