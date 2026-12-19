import type { AgentRun, AgentState } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { retryDelay } from './App.tsx';
import { alertText, alertsFor, snapshot } from './alerts.ts';
import { resolveDocPath, splitTarget } from './DocsView.tsx';
import { externalUrl } from './links.ts';
import { matchShortcut, type KeyLike } from './shortcuts.ts';
import { docReaders, readersLine } from './usage-text.ts';

const key = (code: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe('shortcuts (RF-M0-07)', () => {
  it('maps the documented keys by physical code', () => {
    expect(matchShortcut(key('KeyK', { ctrlKey: true }))).toEqual({ kind: 'palette' });
    expect(matchShortcut(key('Digit3', { ctrlKey: true }))).toEqual({ kind: 'session', index: 2 });
    expect(matchShortcut(key('Numpad1', { altKey: true }))).toEqual({ kind: 'view', index: 0 });
    expect(matchShortcut(key('KeyT', { ctrlKey: true, shiftKey: true }))).toEqual({ kind: 'newTerminal' });
    expect(matchShortcut(key('KeyN', { ctrlKey: true, shiftKey: true }))).toEqual({ kind: 'newSession' });
    expect(matchShortcut(key('KeyW', { ctrlKey: true, shiftKey: true }))).toEqual({ kind: 'closeView' });
  });

  it('leaves typing alone: AltGr, plain keys, Ctrl+C and the Windows key', () => {
    expect(matchShortcut(key('Digit2', { ctrlKey: true, altKey: true }))).toBeUndefined();
    expect(matchShortcut(key('KeyK'))).toBeUndefined();
    expect(matchShortcut(key('KeyC', { ctrlKey: true }))).toBeUndefined();
    expect(matchShortcut(key('Digit0', { ctrlKey: true }))).toBeUndefined();
    expect(matchShortcut(key('KeyK', { ctrlKey: true, metaKey: true }))).toBeUndefined();
  });
});

const agent = (id: string, state: AgentState, error?: string): AgentRun =>
  ({ id, state, engine: 'claude', ...(error ? { error } : {}) }) as AgentRun;

describe('alerts (RF-M0-08)', () => {
  it('reports what changed, never the first snapshot', () => {
    const before = [
      agent('a', 'thinking'),
      agent('b', 'tool'),
      agent('c', 'thinking'),
      agent('d', 'blocked'),
    ];
    expect(alertsFor(undefined, before)).toEqual([]);
    const after = [
      agent('a', 'blocked'),
      agent('b', 'done'),
      agent('c', 'failed', 'sin cuota'),
      agent('d', 'waiting'),
      agent('e', 'waiting'),
    ];
    expect(alertsFor(snapshot(before), after).map((x) => [x.kind, x.agent.id])).toEqual([
      ['attention', 'a'],
      ['done', 'b'],
      ['failed', 'c'],
      ['attention', 'e'],
    ]);
    expect(alertsFor(snapshot(after), after)).toEqual([]);
  });

  it('words each alert', () => {
    expect(alertText({ kind: 'attention', agent: agent('a', 'blocked') }, 'web').title).toBe('▲ a BLOQUEADO');
    expect(alertText({ kind: 'attention', agent: agent('a', 'waiting') }, 'web').title).toContain(
      'APROBACIÓN',
    );
    expect(alertText({ kind: 'failed', agent: agent('c', 'failed', 'sin cuota') }, 'web').detail).toBe(
      'sin cuota · sesión web',
    );
    expect(alertText({ kind: 'done', agent: agent('b', 'done') }, 'web')).toEqual({
      title: 'b HECHO',
      detail: 'b · claude · sesión web',
    });
  });
});

describe('external links', () => {
  it('sends only web and mail links to the browser', () => {
    expect(externalUrl('https://github.com/o/r/pull/6')).toBe('https://github.com/o/r/pull/6');
    expect(externalUrl('mailto:a@b.c')).toBe('mailto:a@b.c');
    for (const h of [undefined, null, '', '#x', '/local', 'javascript:alert(1)', 'file:///C:/x'])
      expect(externalUrl(h)).toBeUndefined();
  });
});

describe('DOCS links (RF-M7-04)', () => {
  it('resolves a link from the document it is in, as GitHub does', () => {
    expect(resolveDocPath('docs/plan/03.md', 'demo-f6.md')).toBe('docs/plan/demo-f6.md');
    expect(resolveDocPath('docs/plan/03.md', '../adr/./0012.md')).toBe('docs/adr/0012.md');
    expect(resolveDocPath('docs/plan/03.md', '/README.md')).toBe('README.md');
    expect(resolveDocPath('README.md', 'docs/')).toBe('docs');
    expect(splitTarget('0012.md#6-l%C3%ADmite')).toEqual({ path: '0012.md', anchor: '6-límite' });
    expect(splitTarget('#arriba')).toEqual({ path: '', anchor: 'arriba' });
    expect(splitTarget('x.md#%E0%A4%A')).toEqual({ path: 'x.md', anchor: '%E0%A4%A' });
  });
});

describe('analysed marks (RF-M7-05)', () => {
  const u = (ref: string, readers: [string, number, string][]) => ({
    ref,
    path: 'docs/a.md',
    reads: readers.reduce((n, r) => n + r[1], 0),
    shown: 0,
    lastAt: '2026-12-18T10:00:00Z',
    readers: readers.map(([who, reads, lastAt]) => ({ who, reads, lastAt })),
  });

  it("adds a document's readers over its sections, latest first", () => {
    const d = docReaders([
      u('docs/a.md#x', [
        ['analyst-1', 2, '2026-12-18T10:00:00Z'],
        ['persona', 1, '2026-12-18T09:00:00Z'],
      ]),
      u('docs/a.md#y', [['persona', 1, '2026-12-18T11:00:00Z']]),
    ]);
    expect(d).toEqual({
      reads: 4,
      readers: [
        { who: 'persona', reads: 2, lastAt: '2026-12-18T11:00:00Z' },
        { who: 'analyst-1', reads: 2, lastAt: '2026-12-18T10:00:00Z' },
      ],
    });
    expect(readersLine(d)).toMatch(/^persona ×2 · .+ — analyst-1 ×2 · .+$/);
    expect(readersLine(docReaders([]))).toBe('');
    expect(readersLine(undefined)).toBe('');
  });
});

describe('reconnection', () => {
  it('waits 1, 2, 4 and 8 s, then every 10 s', () => {
    expect([0, 1, 2, 3, 4, 9].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 10_000, 10_000]);
  });
});
