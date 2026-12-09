import type { RadEvent, StoredEvent } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import type { SessionError } from './sessions.ts';
import {
  applyEvent,
  emptySessions,
  findSession,
  listSessions,
  nextSessionId,
  planClose,
  planCreate,
  planFocus,
  planRename,
  replay,
  slugify,
  type SessionsState,
} from './sessions.ts';

let seq = 0;
const store = (e: RadEvent): StoredEvent => {
  seq += 1;
  return { ...e, seq, ts: `2026-12-09T10:00:${String(seq).padStart(2, '0')}Z` };
};
const run = (state: SessionsState, e: RadEvent) => applyEvent(state, store(e));
const kind = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as SessionError).kind;
  }
  return 'ok';
};

describe('slugify / nextSessionId', () => {
  it('makes ASCII slugs', () => {
    expect(slugify('Feature: Login ñandú')).toBe('feature-login-nandu');
    expect(slugify('  ---  ')).toBe('session');
    expect(slugify('x'.repeat(60))).toHaveLength(40);
  });
  it('never reuses an id', () => {
    expect(nextSessionId('main', new Set())).toBe('main');
    expect(nextSessionId('Main', new Set(['main', 'main-2']))).toBe('main-3');
  });
});

describe('session lifecycle', () => {
  it('creates, renames, focuses and closes', () => {
    let s = emptySessions();
    s = run(s, planCreate(s, { name: ' Main  repo ', cwd: 'C:/repo' }));
    const main = findSession(s, 'main-repo');
    expect(main).toMatchObject({ name: 'Main repo', cwd: 'C:/repo', state: 'open' });
    s = run(s, planRename(s, 'main repo', 'API'));
    expect(findSession(s, 'api')).toMatchObject({ id: 'main-repo', name: 'API' });
    expect(findSession(s, 'main-repo').updatedAt > main.updatedAt).toBe(true);
    s = run(s, planFocus(s, 'main-repo'));
    expect(s.focused).toBe('main-repo');
    s = run(s, planClose(s, 'API'));
    expect(s.focused).toBeUndefined();
    expect(findSession(s, 'main-repo').state).toBe('closed');
    expect(listSessions(s)).toEqual([]);
    expect(listSessions(s, true).map((x) => x.id)).toEqual(['main-repo']);
  });

  it('rejects duplicates, bad names, unknown and closed sessions', () => {
    let s = emptySessions();
    s = run(s, planCreate(s, { name: 'web', cwd: '/w' }));
    s = run(s, planCreate(s, { name: 'api', cwd: '/a' }));
    expect(kind(() => planCreate(s, { name: 'WEB', cwd: '/x' }))).toBe('conflict');
    expect(kind(() => planRename(s, 'api', 'Web'))).toBe('conflict');
    expect(kind(() => planRename(s, 'api', '   '))).toBe('invalid_name');
    expect(kind(() => planCreate(s, { name: 'x'.repeat(65), cwd: '/' }))).toBe('invalid_name');
    expect(kind(() => planClose(s, 'nope'))).toBe('not_found');
    s = run(s, planClose(s, 'web'));
    expect(kind(() => planFocus(s, 'web'))).toBe('invalid_state');
    // a closed session frees its name, but not its id
    s = run(s, planCreate(s, { name: 'web', cwd: '/w2' }));
    expect(findSession(s, 'web')).toMatchObject({ id: 'web-2', cwd: '/w2' });
    expect(listSessions(s, true).map((x) => `${x.id}:${x.state}`)).toEqual([
      'api:open',
      'web-2:open',
      'web:closed',
    ]);
  });

  it('ignores events for unknown sessions and other event types', () => {
    const s = emptySessions();
    for (const e of [
      { type: 'session.renamed', sessionId: 'x', name: 'y' },
      { type: 'session.closed', sessionId: 'x' },
      { type: 'session.focused', sessionId: 'x' },
      { type: 'approval.requested', taskId: 't', reason: 'r' },
    ] as RadEvent[])
      expect(run(s, e)).toBe(s);
  });

  it('rebuilds the same state from the stored events', () => {
    const events: StoredEvent[] = [];
    let s = emptySessions();
    for (const plan of [
      (x: SessionsState) => planCreate(x, { name: 'one', cwd: '/1' }),
      (x: SessionsState) => planCreate(x, { name: 'two', cwd: '/2' }),
      (x: SessionsState) => planRename(x, 'one', 'uno'),
      (x: SessionsState) => planClose(x, 'two'),
    ]) {
      const e = store(plan(s));
      events.push(e);
      s = applyEvent(s, e);
    }
    expect(replay(events)).toEqual(s);
  });
});
