/**
 * The branch graph as text for `rad branch graph`. The daemon lays out the lanes (core's
 * layoutGraph); this only draws them.
 */
export interface LaidOut {
  lane: number;
  edges: readonly (readonly [number, number])[];
}

/**
 * The graph as text for `rad branch graph`: `●` the commit, `│` lanes passing, box corners where
 * lines join or split. Each commit takes two lines: its own and the joints below it. Lane L is
 * column 2·L, so lines have room to run sideways.
 */
export function renderGraphText(rows: readonly LaidOut[], width: number): { node: string; joint: string }[] {
  const cols = Math.max(0, width * 2 - 1);
  return rows.map((row) => {
    const node = Array.from({ length: cols }, () => ' ');
    const joint: Dir[] = Array.from({ length: cols }, () => 0);
    for (const [from, to] of row.edges) {
      if (from !== row.lane) node[from * 2] = '│';
      if (from === to) joint[from * 2]! |= U | D;
    }
    node[row.lane * 2] = '●';
    for (const [from, to] of row.edges) {
      if (from === to) continue;
      const [lo, hi] = from < to ? [from, to] : [to, from];
      for (let i = lo * 2 + 1; i < hi * 2; i++) joint[i]! |= L | R;
      // The line leaves `from` going down and sideways, and turns down into `to`.
      joint[from * 2]! |= U | (from < to ? R : L);
      joint[to * 2]! |= D | (from < to ? L : R);
    }
    return {
      node: node.join('').trimEnd(),
      joint: joint
        .map((d) => GLYPH[d] ?? ' ')
        .join('')
        .trimEnd(),
    };
  });
}

type Dir = number;
const U = 1;
const D = 2;
const L = 4;
const R = 8;
const GLYPH: Record<number, string> = {
  [U | D]: '│',
  [L | R]: '─',
  [U | R]: '╰',
  [D | R]: '╭',
  [L | D]: '╮',
  [U | L]: '╯',
  [U | D | R]: '├',
  [U | D | L]: '┤',
  [L | R | D]: '┬',
  [L | R | U]: '┴',
  [U | D | L | R]: '┼',
};
