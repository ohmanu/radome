import type { RadEvent, StoredEvent } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import type { SessionError } from './sessions.ts';
import {
  applyEvent,
  commandTitle,
  emptySessions,
  findSession,
  listSessions,
  nextSessionId,
  planClose,
  planCloseView,
  planCreate,
  planFocus,
  planFocusView,
  planOpenView,
  planRename,
  replay,
  slugify,
  targetSession,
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
      { type: 'session.task', sessionId: 'x', task: null },
      { type: 'approval.requested', taskId: 't', reason: 'r' },
    ] as RadEvent[])
      expect(run(s, e)).toBe(s);
  });

  it('links a task to a session and unlinks it', () => {
    let s = run(emptySessions(), planCreate(emptySessions(), { name: 'w', cwd: '/w' }));
    s = run(s, {
      type: 'session.task',
      sessionId: 'w',
      task: { id: '12', title: 'Login', branch: 'feat/12-login' },
    });
    expect(findSession(s, 'w').task).toEqual({ id: '12', title: 'Login', branch: 'feat/12-login' });
    s = run(s, { type: 'session.task', sessionId: 'w', task: null });
    expect(findSession(s, 'w')).not.toHaveProperty('task');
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

describe('views (tabs of a session)', () => {
  const fresh = () => {
    let s = emptySessions();
    s = run(s, planCreate(s, { name: 'web', cwd: '/w' }));
    return s;
  };
  const web = (s: SessionsState) => findSession(s, 'web');

  it('starts every session with one terminal', () => {
    expect(web(fresh())).toMatchObject({
      views: [{ id: 'terminal', kind: 'terminal', title: 'TERMINAL' }],
      activeView: 'terminal',
    });
  });

  it('opens terminals and commands with free ids, and native views once', () => {
    let s = fresh();
    s = run(s, planOpenView(web(s), {}));
    s = run(s, planOpenView(web(s), { command: ['C:/tools/lazygit.exe', '--debug'] }));
    s = run(s, planOpenView(web(s), { command: ['lazygit'], title: '  git tui ' }));
    s = run(s, planOpenView(web(s), { kind: 'agents' }));
    expect(web(s).views.map((v) => [v.id, v.title])).toEqual([
      ['terminal', 'TERMINAL'],
      ['terminal-2', 'TERMINAL'],
      ['lazygit', 'LAZYGIT'],
      ['lazygit-2', 'git tui'],
      ['agents', 'AGENTES'],
    ]);
    expect(web(s).views[2]).toMatchObject({ command: ['C:/tools/lazygit.exe', '--debug'] });
    expect(web(s).activeView).toBe('agents');
    s = run(s, planFocusView(web(s), 'terminal'));
    expect(planOpenView(web(s), { kind: 'agents' })).toEqual({
      type: 'view.focused',
      sessionId: 'web',
      viewId: 'agents',
    });
    expect(commandTitle([])).toBe('APP');
    expect(commandTitle(['run.cmd'])).toBe('RUN');
  });

  it('refuses later-phase views, commands outside terminals and unknown tabs', () => {
    const s = fresh();
    expect(kind(() => planOpenView(web(s), { kind: 'config' }))).toBe('invalid_state');
    expect(() => planOpenView(web(s), { kind: 'config' })).toThrow('llega en una fase posterior');
    expect(kind(() => planOpenView(web(s), { kind: 'agents', command: ['x'] }))).toBe('invalid_name');
    expect(kind(() => planCloseView(web(s), 'nope'))).toBe('not_found');
    expect(kind(() => planFocusView(web(s), 'nope'))).toBe('not_found');
  });

  it('closing the active tab focuses its neighbour; the last one leaves none', () => {
    let s = fresh();
    s = run(s, planOpenView(web(s), {}));
    s = run(s, planOpenView(web(s), { kind: 'agents' }));
    s = run(s, planFocusView(web(s), 'terminal-2'));
    s = run(s, planCloseView(web(s), 'terminal-2'));
    expect(web(s).activeView).toBe('agents');
    s = run(s, planCloseView(web(s), 'agents'));
    expect(web(s).activeView).toBe('terminal');
    s = run(s, planOpenView(web(s), {}));
    s = run(s, planCloseView(web(s), 'terminal'));
    expect(web(s).activeView).toBe('terminal-2');
    s = run(s, planCloseView(web(s), 'terminal-2'));
    expect(web(s).views).toEqual([]);
    expect(web(s).activeView).toBeUndefined();
  });

  it('ignores view events for unknown sessions, duplicates and missing tabs', () => {
    const s = fresh();
    const same = (e: RadEvent) => expect(run(s, e)).toBe(s);
    same({ type: 'view.opened', sessionId: 'nope', viewId: 'x', kind: 'terminal', title: 'X' });
    same({ type: 'view.opened', sessionId: 'web', viewId: 'terminal', kind: 'terminal', title: 'X' });
    same({ type: 'view.closed', sessionId: 'web', viewId: 'x' });
    same({ type: 'view.focused', sessionId: 'web', viewId: 'x' });
  });

  it('targets the given session or the focused one', () => {
    let s = fresh();
    expect(kind(() => targetSession(s, undefined))).toBe('not_found');
    s = run(s, planFocus(s, 'web'));
    expect(targetSession(s, undefined).id).toBe('web');
    expect(targetSession(s, 'web').id).toBe('web');
    s = run(s, planClose(s, 'web'));
    expect(kind(() => targetSession(s, 'web'))).toBe('invalid_state');
  });
});
