import type { RadEvent, StoredEvent } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { sectionUsage } from './memory-usage.ts';

let seq = 0;
const q = (
  tool: 'search' | 'read_section' | 'related' | 'recall',
  hits: [string, string][],
  agentRunId?: string,
  root = 'C:\\r\\',
): StoredEvent =>
  ({
    type: 'memory.query',
    root,
    tool,
    query: 'q',
    hits: hits.map(([path, anchor]) => ({ path, anchor, tokens: 5 })),
    tokensServed: 5,
    ms: 1,
    ...(agentRunId ? { agentRunId } : {}),
    seq: ++seq,
    ts: `2026-12-18T10:00:0${seq}Z`,
  }) as RadEvent as StoredEvent;

describe('sectionUsage (RF-M7-05)', () => {
  const events = [
    q('search', [
      ['docs/a.md', 'x'],
      ['docs/b.md', ''],
    ]),
    q('read_section', [['docs/a.md', 'x']], 'analyst-1'),
    q('read_section', [['docs/a.md', 'x']], 'reviewer-1'),
    q('read_section', [['docs/a.md', 'x']], 'analyst-1'),
    q('read_section', [['docs/b.md', '']]),
    q('read_section', [['docs/a.md', 'x']], 'otro', 'C:/elsewhere'),
    { type: 'agent.tool', agentRunId: 'a', tool: 'Read', seq: ++seq, ts: 'z' } as unknown as StoredEvent,
  ];

  it('counts reads per section and reader, most read first', () => {
    expect(sectionUsage(events, { root: 'c:/r' })).toEqual([
      {
        ref: 'docs/a.md#x',
        path: 'docs/a.md',
        reads: 3,
        shown: 1,
        lastAt: '2026-12-18T10:00:04Z',
        readers: [
          { who: 'analyst-1', reads: 2, lastAt: '2026-12-18T10:00:04Z' },
          { who: 'reviewer-1', reads: 1, lastAt: '2026-12-18T10:00:03Z' },
        ],
      },
      {
        ref: 'docs/b.md',
        path: 'docs/b.md',
        reads: 1,
        shown: 1,
        lastAt: '2026-12-18T10:00:05Z',
        readers: [{ who: 'persona', reads: 1, lastAt: '2026-12-18T10:00:05Z' }],
      },
    ]);
  });

  it('narrows to a file', () => {
    expect(sectionUsage(events, { root: 'C:/r', path: 'docs/b.md' }).map((u) => u.ref)).toEqual([
      'docs/b.md',
    ]);
    expect(sectionUsage([], { root: 'C:/r' })).toEqual([]);
  });
});
