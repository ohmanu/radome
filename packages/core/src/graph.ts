/**
 * Branch graph in lanes (análisis técnico M4): commits come newest first in topological
 * order, as `git log --topo-order` prints them; each gets a lane (column) and the lines that
 * leave its row. Pure, linear in commits × lanes, so thousands of commits lay out at once.
 */
export interface GraphCommit {
  sha: string;
  parents: readonly string[];
}

export interface LaidOut {
  lane: number;
  /** [lane in this row, lane in the next row] for every line leaving this row. */
  edges: [number, number][];
}

export function layoutGraph(commits: readonly GraphCommit[]): { rows: LaidOut[]; lanes: number } {
  /** What each lane waits for: the sha of the next commit it leads to. */
  let lanes: (string | null)[] = [];
  const rows: LaidOut[] = [];
  /** Lines of each row before the next row's lanes are known: [from, slot]. */
  const pending: { from: number; slot: number }[][] = [];
  const after: (string | null)[][] = [];
  let width = 0;

  const free = (l: (string | null)[]) => {
    const i = l.indexOf(null);
    return i < 0 ? l.length : i;
  };

  for (const c of commits) {
    const next = [...lanes];
    const holders = next.flatMap((s, i) => (s === c.sha ? [i] : []));
    const lane = holders[0] ?? free(next);
    for (const h of holders) next[h] = null;
    next[lane] = null;
    const lines: { from: number; slot: number }[] = [];
    for (let i = 0; i < next.length; i++) if (next[i] !== null) lines.push({ from: i, slot: i });
    c.parents.forEach((p, j) => {
      const at = next.indexOf(p);
      if (at > lane && j === 0 && next[lane] === null) {
        // The first parent already waits further right: pull it into this lane (leftmost wins).
        next[at] = null;
        next[lane] = p;
        for (const l of lines) if (l.slot === at) l.slot = lane;
        lines.push({ from: lane, slot: lane });
        return;
      }
      if (at >= 0) {
        lines.push({ from: lane, slot: at });
        return;
      }
      const slot = j === 0 && next[lane] === null ? lane : free(next);
      next[slot] = p;
      lines.push({ from: lane, slot });
    });
    while (next.length && next.at(-1) === null) next.pop();
    width = Math.max(width, lane + 1, next.length);
    rows.push({ lane, edges: [] });
    pending.push(lines);
    after.push(next);
    lanes = next;
  }

  // A line ends where its commit is drawn in the next row, or keeps its lane.
  rows.forEach((row, i) => {
    const nextCommit = commits[i + 1];
    const nextRow = rows[i + 1];
    row.edges = pending[i]!.map(({ from, slot }) => [
      from,
      nextCommit && nextRow && after[i]![slot] === nextCommit.sha ? nextRow.lane : slot,
    ]);
  });
  return { rows, lanes: width };
}
