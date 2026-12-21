/** Command palette (RF-M0-06): items and fuzzy filtering, independent of the DOM. */
export interface PaletteItem {
  id: string;
  group: string;
  label: string;
  /** Second line or right-hand hint (a summary, a path). */
  hint?: string | undefined;
  /** Shortcut shown on the right, e.g. `Ctrl+Shift+N`. */
  keys?: string | undefined;
  /** Extra words that match but are not shown. */
  terms?: string | undefined;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Subsequence match: every character of the query, in order. Higher is better: contiguous
 * runs and word starts count more; `undefined` when it does not match.
 */
export function fuzzyScore(query: string, text: string): number | undefined {
  const q = fold(query).replace(/\s+/g, '');
  const t = fold(text);
  if (!q) return 0;
  let score = 0;
  let from = 0;
  let prev = -2;
  for (const ch of q) {
    const i = t.indexOf(ch, from);
    if (i < 0) return undefined;
    const start = i === 0 || /[\s\-_./@:]/.test(t[i - 1]!);
    score += 1 + (i === prev + 1 ? 3 : 0) + (start ? 2 : 0);
    prev = i;
    from = i + 1;
  }
  return score - t.length / 100;
}

/** Matching items, best first; the original order breaks ties and stays as is with no query. */
export function filterItems<T extends PaletteItem>(items: readonly T[], query: string): T[] {
  if (!query.trim()) return [...items];
  return items
    .map((item, i) => {
      const label = fuzzyScore(query, item.label);
      const rest = fuzzyScore(query, `${item.group} ${item.hint ?? ''} ${item.terms ?? ''}`);
      const score = label !== undefined ? label + 10 : rest;
      return { item, i, score };
    })
    .filter((x): x is { item: T; i: number; score: number } => x.score !== undefined)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.item);
}

/** Move the selection, wrapping around. */
export const moveIndex = (i: number, delta: number, length: number): number =>
  length ? (((i + delta) % length) + length) % length : 0;

/**
 * A tab in the palette: its title and the number the tab bar shows next to it (`TERMINAL 2`),
 * so «terminal 2» finds the second tab.
 */
export const viewItemLabel = (title: string, index: number): string => `${title} ${index + 1}`;
