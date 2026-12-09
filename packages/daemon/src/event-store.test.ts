import { describe, expect, it } from 'vitest';
import { SqliteEventStore } from './event-store.ts';

describe('SqliteEventStore', () => {
  it('assigns seq and ts, lists in order and validates events', () => {
    let t = 0;
    const store = new SqliteEventStore(':memory:', () => new Date(Date.UTC(2026, 11, 9, 0, 0, t++)));
    const a = store.append({ type: 'session.created', sessionId: 's', name: 'S', cwd: '/' });
    const b = store.append({ type: 'approval.requested', taskId: 't', reason: 'r', seq: 99, ts: 'ignored' });
    expect(a).toMatchObject({ seq: 1, ts: '2026-12-09T00:00:00.000Z', sessionId: 's' });
    expect(b).toMatchObject({ seq: 2, ts: '2026-12-09T00:00:01.000Z', taskId: 't' });
    expect(store.list()).toEqual([a, b]);
    expect(store.list(1)).toEqual([b]);
    expect(store.list(0, 1)).toEqual([a]);
    expect(() => store.append({ type: 'nope' } as never)).toThrow();
    store.close();
    store.close();
  });
});
