import type { SectionUsage } from '@radome/protocol';

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Who analysed a section and when (RF-M7-05): «analyst-3 ×2 · 18/12, 12:16». */
export function readersLine(u: Pick<SectionUsage, 'reads' | 'readers'> | undefined): string {
  if (!u?.reads) return '';
  return u.readers.map((r) => `${r.who}${r.reads > 1 ? ` ×${r.reads}` : ''} · ${when(r.lastAt)}`).join(' — ');
}

/** A whole document's readers, from its sections': reads added, the latest time kept. */
export function docReaders(sections: readonly SectionUsage[]): Pick<SectionUsage, 'reads' | 'readers'> {
  const by = new Map<string, SectionUsage['readers'][number]>();
  for (const s of sections)
    for (const r of s.readers) {
      const b = by.get(r.who);
      by.set(
        r.who,
        b
          ? { who: r.who, reads: b.reads + r.reads, lastAt: b.lastAt > r.lastAt ? b.lastAt : r.lastAt }
          : { ...r },
      );
    }
  const readers = [...by.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return { reads: readers.reduce((n, r) => n + r.reads, 0), readers };
}
