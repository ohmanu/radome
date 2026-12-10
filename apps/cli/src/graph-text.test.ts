import { describe, expect, it } from 'vitest';
import { renderGraphText } from './graph-text.ts';

describe('renderGraphText', () => {
  it('draws nodes, lanes and the joints between them', () => {
    // m merges f into main; f and b both come from a (core's layoutGraph).
    const rows = [
      {
        lane: 0,
        edges: [
          [0, 0],
          [0, 1],
        ] as [number, number][],
      },
      {
        lane: 1,
        edges: [
          [0, 0],
          [1, 1],
        ] as [number, number][],
      },
      {
        lane: 0,
        edges: [
          [1, 0],
          [0, 0],
        ] as [number, number][],
      },
      { lane: 0, edges: [] },
    ];
    const text = renderGraphText(rows, 2);
    expect(text[0]).toEqual({ node: '●', joint: '├─╮' });
    expect(text[1]).toEqual({ node: '│ ●', joint: '│ │' });
    expect(text[2]).toEqual({ node: '● │', joint: '├─╯' });
    expect(text[3]).toEqual({ node: '●', joint: '' });
  });

  it('crosses lines that pass one another', () => {
    const text = renderGraphText(
      [
        {
          lane: 1,
          edges: [
            [0, 2],
            [2, 0],
            [1, 1],
          ],
        },
      ],
      3,
    );
    expect(text[0]!.node).toBe('│ ● │');
    expect(text[0]!.joint).toBe('├─┼─┤');
  });

  it('merges a turn into a lane that also goes straight down', () => {
    const text = renderGraphText(
      [
        {
          lane: 0,
          edges: [
            [1, 1],
            [2, 1],
          ],
        },
      ],
      3,
    );
    expect(text[0]!.joint).toBe('  ├─╯');
  });
});
