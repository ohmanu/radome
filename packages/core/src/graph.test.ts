import { describe, expect, it } from 'vitest';
import { layoutGraph } from './graph.ts';

const c = (sha: string, ...parents: string[]) => ({ sha, parents });

describe('layoutGraph', () => {
  it('keeps a straight history in one lane', () => {
    const { rows, lanes } = layoutGraph([c('c', 'b'), c('b', 'a'), c('a')]);
    expect(lanes).toBe(1);
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(rows[0]!.edges).toEqual([[0, 0]]);
    expect(rows[2]!.edges).toEqual([]);
  });

  it('opens a lane for a merged branch and closes it where it forks', () => {
    // m merges f into main; f and b both come from a.
    const { rows, lanes } = layoutGraph([c('m', 'b', 'f'), c('f', 'a'), c('b', 'a'), c('a')]);
    expect(lanes).toBe(2);
    expect(rows.map((r) => r.lane)).toEqual([0, 1, 0, 0]);
    expect(rows[0]!.edges).toEqual([
      [0, 0],
      [0, 1],
    ]);
    // f's line keeps lane 1 past b, then joins a in lane 0.
    expect(rows[1]!.edges).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(rows[2]!.edges).toEqual([
      [1, 0],
      [0, 0],
    ]);
  });

  it('gives two tips their own lanes and joins them at the common parent', () => {
    const { rows } = layoutGraph([c('x', 'a'), c('y', 'a'), c('a')]);
    expect(rows.map((r) => r.lane)).toEqual([0, 1, 0]);
    expect(rows[1]!.edges).toEqual([
      [0, 0],
      [1, 0],
    ]);
  });

  it('reuses a free lane and draws to a parent already waiting in another lane', () => {
    // n merges b, which another lane is already waiting for.
    const { rows } = layoutGraph([c('t', 'b'), c('n', 'a', 'b'), c('b', 'a'), c('a')]);
    expect(rows[1]!.lane).toBe(1);
    expect(rows[1]!.edges).toContainEqual([1, 0]);
    expect(rows[3]!.lane).toBe(0);
  });

  it('ends lines at the bottom when the parents are not in the page', () => {
    const { rows } = layoutGraph([c('b', 'a', 'z')]);
    expect(rows[0]!.edges).toEqual([
      [0, 0],
      [0, 1],
    ]);
  });

  it('lays out nothing for no commits', () => {
    expect(layoutGraph([])).toEqual({ rows: [], lanes: 0 });
  });
});
