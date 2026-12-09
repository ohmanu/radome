/**
 * Keyboard shortcuts (RF-M0-07). Matched on `code`, not `key`, so they work the same on any
 * layout; Ctrl+Alt (AltGr on Spanish keyboards) never matches, so typing @ or # is safe.
 */
export type Shortcut =
  | { kind: 'palette' }
  | { kind: 'session'; index: number }
  | { kind: 'view'; index: number }
  | { kind: 'newTerminal' }
  | { kind: 'newSession' }
  | { kind: 'closeView' };

export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

export const SHORTCUT_KEYS = {
  palette: 'Ctrl+K',
  newSession: 'Ctrl+Shift+N',
  newTerminal: 'Ctrl+Shift+T',
  closeView: 'Ctrl+Shift+W',
  session: 'Ctrl+1…9',
  view: 'Alt+1…9',
} as const;

export function matchShortcut(e: KeyLike): Shortcut | undefined {
  if (e.metaKey) return undefined;
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
  if (e.ctrlKey && !e.altKey && !e.shiftKey) {
    if (e.code === 'KeyK') return { kind: 'palette' };
    if (digit) return { kind: 'session', index: Number(digit) - 1 };
  }
  if (e.altKey && !e.ctrlKey && !e.shiftKey && digit) return { kind: 'view', index: Number(digit) - 1 };
  if (e.ctrlKey && e.shiftKey && !e.altKey) {
    if (e.code === 'KeyT') return { kind: 'newTerminal' };
    if (e.code === 'KeyN') return { kind: 'newSession' };
    if (e.code === 'KeyW') return { kind: 'closeView' };
  }
  return undefined;
}
