import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RadEvent } from '@radome/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('gives only the events of some types, in order', () => {
    const store = new SqliteEventStore(':memory:');
    store.append({ type: 'session.created', sessionId: 's', name: 'S', cwd: '/' });
    store.append({ type: 'approval.requested', taskId: 't', reason: 'r' });
    store.append({ type: 'session.created', sessionId: 'z', name: 'Z', cwd: '/' });
    expect(store.ofTypes(['session.created']).map((e) => e.seq)).toEqual([1, 3]);
    expect(store.ofTypes(['approval.requested', 'session.created']).map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(store.ofTypes(['mr.created'])).toEqual([]);
    store.close();
  });
});

describe('leftovers of the MEMORY view (ADR-0024)', () => {
  const dirs: string[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const query = (over: object = {}): RadEvent =>
    ({
      type: 'memory.query',
      root: 'C:/r',
      tool: 'recall',
      query: '',
      hits: [],
      tokensServed: 0,
      ms: 1,
      ...over,
    }) as RadEvent;
  /** A log written by a version that did not clean. */
  const old = () => {
    const dir = mkdtempSync(join(tmpdir(), 'radome-store-'));
    dirs.push(dir);
    const path = join(dir, 'radome.db');
    const store = new SqliteEventStore(path);
    store.append({ type: 'session.created', sessionId: 's', name: 'S', cwd: '/' });
    for (let i = 0; i < 50; i++) store.append(query({ sessionId: 's' }));
    store.append(query({ agentRunId: 'backend-1' }));
    store.append(query({ query: 'política' }));
    store.append(query({ tool: 'search' }));
    store.append(query({ tool: 'read_section', hits: [{ path: 'a.md', anchor: '', tokens: 1 }] }));
    store.close();
    const db = new DatabaseSync(path);
    db.exec('pragma user_version = 0');
    db.close();
    return { dir, path };
  };
  const copies = (dir: string) => readdirSync(dir).filter((f) => f.startsWith('radome-antes-de-limpiar-'));

  it('drops only them, once, and keeps a whole copy of the log', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { dir, path } = old();
    const store = new SqliteEventStore(path);
    expect(store.list().map((e) => e.seq)).toEqual([1, 52, 53, 54, 55]);
    // New events never reuse the numbers of the removed ones.
    expect(store.append(query()).seq).toBe(56);
    store.close();
    expect(copies(dir)).toHaveLength(1);
    const copy = new DatabaseSync(join(dir, copies(dir)[0]!));
    expect(copy.prepare('select count(*) n from events').get()).toEqual({ n: 55 });
    copy.close();

    const again = new SqliteEventStore(path);
    expect(again.list()).toHaveLength(6);
    again.close();
    expect(copies(dir)).toHaveLength(1);
  });

  it('leaves the log as it was when it cannot be cleaned, and starts anyway', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { dir, path } = old();
    const other = new DatabaseSync(path);
    other.exec('begin immediate');
    const store = new SqliteEventStore(path);
    expect(error).toHaveBeenCalledOnce();
    expect(store.list()).toHaveLength(55);
    expect(copies(dir)).toEqual([]);
    other.exec('rollback');
    other.close();
    store.close();
  });

  it('makes no copy when there is nothing to remove', () => {
    const dir = mkdtempSync(join(tmpdir(), 'radome-store-'));
    dirs.push(dir);
    new SqliteEventStore(join(dir, 'radome.db')).close();
    expect(copies(dir)).toEqual([]);
  });
});
