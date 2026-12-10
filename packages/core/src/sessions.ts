import {
  DEFAULT_VIEW,
  VIEW_CATALOG,
  type RadEvent,
  type Session,
  type SessionView,
  type StoredEvent,
  type ViewKind,
} from '@radome/protocol';

/**
 * Sessions are event-sourced: the daemon stores `session.*` events and rebuilds this state by
 * replaying them at start-up, so sessions survive restarts. Everything here is pure.
 */
export interface SessionsState {
  readonly sessions: ReadonlyMap<string, Session>;
  readonly focused: string | undefined;
}

export const emptySessions = (): SessionsState => ({ sessions: new Map(), focused: undefined });

export type SessionErrorKind = 'not_found' | 'conflict' | 'invalid_state' | 'invalid_name';

export class SessionError extends Error {
  readonly kind: SessionErrorKind;
  constructor(kind: SessionErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Fold one stored event into the state. Unknown or irrelevant events leave it unchanged. */
export function applyEvent(state: SessionsState, e: StoredEvent): SessionsState {
  if (e.type.startsWith('view.')) return applyViewEvent(state, e);
  if (!e.type.startsWith('session.')) return state;
  const sessions = new Map(state.sessions);
  switch (e.type) {
    case 'session.created':
      sessions.set(e.sessionId, {
        id: e.sessionId,
        name: e.name,
        cwd: e.cwd,
        state: 'open',
        views: [DEFAULT_VIEW],
        activeView: DEFAULT_VIEW.id,
        createdAt: e.ts,
        updatedAt: e.ts,
      });
      return { sessions, focused: state.focused };
    case 'session.renamed': {
      const s = sessions.get(e.sessionId);
      if (!s) return state;
      sessions.set(e.sessionId, { ...s, name: e.name, updatedAt: e.ts });
      return { sessions, focused: state.focused };
    }
    case 'session.closed': {
      const s = sessions.get(e.sessionId);
      if (!s) return state;
      sessions.set(e.sessionId, { ...s, state: 'closed', updatedAt: e.ts });
      return { sessions, focused: state.focused === e.sessionId ? undefined : state.focused };
    }
    case 'session.focused':
      return sessions.has(e.sessionId) ? { sessions, focused: e.sessionId } : state;
    case 'session.task': {
      const s = sessions.get(e.sessionId);
      if (!s) return state;
      const { task: _old, ...rest } = s;
      sessions.set(e.sessionId, { ...rest, ...(e.task ? { task: e.task } : {}), updatedAt: e.ts });
      return { sessions, focused: state.focused };
    }
    default:
      return state;
  }
}

function applyViewEvent(state: SessionsState, e: StoredEvent): SessionsState {
  if (e.type !== 'view.opened' && e.type !== 'view.closed' && e.type !== 'view.focused') return state;
  const s = state.sessions.get(e.sessionId);
  if (!s) return state;
  let next: Session;
  if (e.type === 'view.opened') {
    if (s.views.some((v) => v.id === e.viewId)) return state;
    const view: SessionView = {
      id: e.viewId,
      kind: e.kind,
      title: e.title,
      ...(e.command ? { command: e.command } : {}),
    };
    next = { ...s, views: [...s.views, view], activeView: view.id };
  } else if (e.type === 'view.closed') {
    const i = s.views.findIndex((v) => v.id === e.viewId);
    if (i < 0) return state;
    const views = s.views.filter((v) => v.id !== e.viewId);
    // Closing the active tab focuses its neighbour, as browsers do.
    const activeView = s.activeView === e.viewId ? (views[i] ?? views[i - 1])?.id : s.activeView;
    next = { ...s, views };
    if (activeView) next.activeView = activeView;
    else delete next.activeView;
  } else {
    if (!s.views.some((v) => v.id === e.viewId)) return state;
    next = { ...s, activeView: e.viewId };
  }
  const sessions = new Map(state.sessions);
  sessions.set(s.id, { ...next, updatedAt: e.ts });
  return { sessions, focused: state.focused };
}

export const replay = (events: Iterable<StoredEvent>): SessionsState => {
  let s = emptySessions();
  for (const e of events) s = applyEvent(s, e);
  return s;
};

/** Lower-case ASCII slug: "Feature: Login ñ" → "feature-login-n". */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || 'session';
}

/** A free id for a new session; ids are never reused, not even after a session is closed. */
export function nextSessionId(
  name: string,
  taken: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): string {
  const base = slugify(name);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

function cleanName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n || n.length > 64)
    throw new SessionError('invalid_name', 'el nombre debe tener entre 1 y 64 caracteres');
  return n;
}

function openWithName(state: SessionsState, name: string, except?: string) {
  const lower = name.toLowerCase();
  return [...state.sessions.values()].find(
    (s) => s.state === 'open' && s.id !== except && s.name.toLowerCase() === lower,
  );
}

/** Resolve a session by id or name (case-insensitive). Open sessions win over closed ones. */
export function findSession(state: SessionsState, ref: string): Session {
  const byId = state.sessions.get(ref);
  if (byId?.state === 'open') return byId;
  const byName = openWithName(state, ref);
  if (byName) return byName;
  if (byId) return byId;
  throw new SessionError('not_found', `no existe la sesión «${ref}»`);
}

export function planCreate(state: SessionsState, p: { name: string; cwd: string }): RadEvent {
  const name = cleanName(p.name);
  if (openWithName(state, name))
    throw new SessionError('conflict', `ya hay una sesión abierta llamada «${name}»`);
  return { type: 'session.created', sessionId: nextSessionId(name, state.sessions), name, cwd: p.cwd };
}

export function planRename(state: SessionsState, ref: string, newName: string): RadEvent {
  const s = requireOpen(state, ref);
  const name = cleanName(newName);
  if (openWithName(state, name, s.id))
    throw new SessionError('conflict', `ya hay una sesión abierta llamada «${name}»`);
  return { type: 'session.renamed', sessionId: s.id, name };
}

export function planClose(state: SessionsState, ref: string): RadEvent {
  return { type: 'session.closed', sessionId: requireOpen(state, ref).id };
}

export function planFocus(state: SessionsState, ref: string): RadEvent {
  return { type: 'session.focused', sessionId: requireOpen(state, ref).id };
}

function requireOpen(state: SessionsState, ref: string): Session {
  const s = findSession(state, ref);
  if (s.state !== 'open') throw new SessionError('invalid_state', `la sesión «${s.name}» está cerrada`);
  return s;
}

/** Session for `rad open` and the GUI: the given one, else the focused one. */
export function targetSession(state: SessionsState, ref: string | undefined): Session {
  const id = ref ?? state.focused;
  if (!id) throw new SessionError('not_found', 'no hay ninguna sesión enfocada: indica una con --session');
  return requireOpen(state, id);
}

/** Tab label for a command: `lazygit --x` → `LAZYGIT`. */
export function commandTitle(command: readonly string[]): string {
  const exe = (command[0] ?? 'app')
    .split(/[\\/]/)
    .pop()!
    .replace(/\.(exe|cmd|bat|ps1)$/i, '');
  return (exe.toUpperCase() || 'APP').slice(0, 32);
}

/**
 * Open a tab. Native views (agents…) exist once per session: asking again focuses the open
 * one. Views of later phases are refused with the phase that brings them.
 */
export function planOpenView(
  session: Session,
  p: { kind?: ViewKind | undefined; command?: readonly string[] | undefined; title?: string | undefined },
): RadEvent {
  const kind = p.kind ?? 'terminal';
  const spec = VIEW_CATALOG[kind];
  if (!spec.ready) throw new SessionError('invalid_state', `la vista ${spec.title} llega en ${spec.phase}`);
  if (p.command && kind !== 'terminal')
    throw new SessionError('invalid_name', 'solo una terminal puede ejecutar un comando');
  if (spec.single) {
    const open = session.views.find((v) => v.kind === kind);
    if (open) return { type: 'view.focused', sessionId: session.id, viewId: open.id };
  }
  const base = p.command ? slugify(commandTitle(p.command)) : kind;
  const taken = new Set(session.views.map((v) => v.id));
  let viewId = base;
  for (let i = 2; taken.has(viewId); i++) viewId = `${base}-${i}`;
  const title =
    (p.title ?? (p.command ? commandTitle(p.command) : spec.title)).trim().slice(0, 32) || spec.title;
  return {
    type: 'view.opened',
    sessionId: session.id,
    viewId,
    kind,
    title,
    ...(p.command ? { command: [...p.command] } : {}),
  };
}

function requireView(session: Session, viewId: string): SessionView {
  const v = session.views.find((x) => x.id === viewId);
  if (!v) throw new SessionError('not_found', `la sesión «${session.name}» no tiene la vista «${viewId}»`);
  return v;
}

export function planCloseView(session: Session, viewId: string): RadEvent {
  return { type: 'view.closed', sessionId: session.id, viewId: requireView(session, viewId).id };
}

export function planFocusView(session: Session, viewId: string): RadEvent {
  return { type: 'view.focused', sessionId: session.id, viewId: requireView(session, viewId).id };
}

/** Open sessions first (oldest first), then closed ones if asked. */
export function listSessions(state: SessionsState, all = false): Session[] {
  const list = [...state.sessions.values()].filter((s) => all || s.state === 'open');
  return list.sort((a, b) =>
    a.state === b.state ? a.createdAt.localeCompare(b.createdAt) : a.state === 'open' ? -1 : 1,
  );
}
