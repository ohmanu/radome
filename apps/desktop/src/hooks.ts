import type { AgentRun, EngineLimit, Session, SessionView, ViewKind } from '@radome/protocol';
import type { ThemeId } from '@radome/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';
import { mergeAgents } from './agent-list.ts';
import { begin } from './perf.ts';
import { pollWhileSeen } from './poll.ts';

/**
 * Sessions and their tabs are the daemon's: the GUI mirrors `session.list` and follows
 * `rad.event`, so `rad session …` and `rad open …` in any terminal show up here at once.
 */
export function useSessions(client: DaemonClient | undefined) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [active, setActive] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    if (!client) return;
    let r = await client.call('session.list', {});
    if (!r.sessions.length) {
      await client.call('session.create', {});
      r = await client.call('session.list', {});
    }
    setSessions(r.sessions);
    setActive((prev) => {
      const ids = new Set(r.sessions.map((s) => s.id));
      if (r.focused && ids.has(r.focused)) return r.focused;
      return prev && ids.has(prev) ? prev : r.sessions[0]?.id;
    });
  }, [client]);

  useEffect(() => {
    if (!client) return;
    const fail = (e: Error) => setError(e.message);
    load().catch(fail);
    return client.on('rad.event', (e) => {
      if (e.type.startsWith('session.') || e.type.startsWith('view.')) load().catch(fail);
    });
  }, [client, load]);

  const guard = useCallback((p: Promise<unknown>) => {
    setError(undefined);
    p.catch((e: Error) => setError(e.message));
  }, []);

  return {
    sessions,
    active,
    error,
    create: (name?: string) =>
      guard(
        (async () => {
          const s = await client!.call('session.create', name ? { name } : {});
          await client!.call('session.focus', { id: s.id });
        })(),
      ),
    focus: (id: string) => {
      begin('switch', { restart: true });
      setActive(id);
      guard(client!.call('session.focus', { id }));
    },
    close: (id: string) => guard(client!.call('session.close', { id })),
    openView: (sessionId: string, kind: ViewKind, command?: string[]) =>
      guard(client!.call('view.open', { sessionId, kind, ...(command ? { command } : {}) })),
    focusView: (s: Session, v: SessionView) => {
      // Optimistic: the tab switches at once (< 100 ms, RNF-01); the event confirms it.
      begin('switch', { restart: true });
      setSessions((list) => list.map((x) => (x.id === s.id ? { ...x, activeView: v.id } : x)));
      guard(client!.call('view.focus', { sessionId: s.id, viewId: v.id }));
    },
    closeView: (s: Session, v: SessionView) =>
      guard(client!.call('view.close', { sessionId: s.id, viewId: v.id })),
  };
}

/** Every agent (all sessions) and the engines' usage windows, live from `rad.event`. */
export function useAgents(client: DaemonClient | undefined) {
  const [agents, setAgents] = useState<AgentRun[]>([]);
  const [limits, setLimits] = useState<EngineLimit[]>([]);
  const [loaded, setLoaded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!client) return;
    let live = true;
    const load = () =>
      client
        .call('agent.list', { all: true })
        .then((r) => {
          if (!live) return;
          setAgents(r.agents);
          setLoaded(true);
        })
        .catch(() => undefined);
    // Then only the agents that moved: the whole list carries every prompt since the first day.
    const moved = new Set<string>();
    const refresh = () => {
      const ids = [...moved];
      moved.clear();
      client
        .call('agent.list', { ids })
        .then((r) => live && setAgents((list) => mergeAgents(list, r.agents)))
        .catch(() => live && void load());
    };
    void load();
    const off = client.on('rad.event', (e) => {
      if (e.type === 'engine.limits')
        setLimits((l) => [
          ...l.filter((x) => !(x.engine === e.engine && x.window === e.window)),
          {
            engine: e.engine,
            window: e.window,
            utilization: e.utilization,
            ...(e.resetsAt ? { resetsAt: e.resetsAt } : {}),
          },
        ]);
      // Agents stream many events: refresh at most every 150 ms (HUD ≤ 500 ms, RNF-01).
      if (!e.type.startsWith('agent.') || !('agentRunId' in e) || !e.agentRunId) return;
      begin('hud');
      moved.add(e.agentRunId);
      timer.current ??= setTimeout(() => ((timer.current = undefined), refresh()), 150);
    });
    return () => {
      live = false;
      off();
      clearTimeout(timer.current);
      timer.current = undefined;
    };
  }, [client]);

  return { agents, loaded, limits, setLimits };
}

const THEME_KEY = 'radome.theme';
export type ThemeChoice = ThemeId | 'auto';

/** radome-eink or high contrast (RNF-11): the user's choice, else `prefers-contrast: more`. */
export function useTheme(): { theme: ThemeId; choice: ThemeChoice; choose: (c: ThemeChoice) => void } {
  const [choice, setChoice] = useState<ThemeChoice>(
    () => (localStorage.getItem(THEME_KEY) as ThemeChoice) ?? 'auto',
  );
  const query = useMemo(() => matchMedia('(prefers-contrast: more)'), []);
  const [more, setMore] = useState(query.matches);
  useEffect(() => {
    const on = (e: MediaQueryListEvent) => setMore(e.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, [query]);
  const theme: ThemeId = choice === 'auto' ? (more ? 'radome-eink-hc' : 'radome-eink') : choice;
  useEffect(() => {
    document.documentElement.dataset['theme'] = theme;
  }, [theme]);
  return {
    theme,
    choice,
    choose: (c) => {
      localStorage.setItem(THEME_KEY, c);
      setChoice(c);
    },
  };
}

/** A boolean preference kept in localStorage. */
export function usePref(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [v, setV] = useState(() => {
    const s = localStorage.getItem(key);
    return s === null ? initial : s === '1';
  });
  return [
    v,
    (x) => {
      localStorage.setItem(key, x ? '1' : '0');
      setV(x);
    },
  ];
}

/**
 * The branch of every session's folder for the rail (RF-M0-01): asked on session and branch
 * events and every 10 s while the window is not minimized, since commits and switches happen in the
 * terminals.
 */
export function useBranches(client: DaemonClient | undefined, sessions: readonly Session[]) {
  const [map, setMap] = useState<Record<string, { branch: string; dirty: number }>>({});
  const key = sessions.map((s) => `${s.id}:${s.cwd}`).join('|');
  useEffect(() => {
    if (!client) return;
    let live = true;
    // One question per folder, however many sessions work in it.
    const folders = new Map(sessions.map((s) => [s.cwd, s.id]));
    const load = async () => {
      const heads = new Map(
        await Promise.all(
          [...folders].map(
            async ([cwd, sessionId]) =>
              [cwd, await client.call('git.head', { sessionId }).catch(() => undefined)] as const,
          ),
        ),
      );
      if (!live) return;
      const next: Record<string, { branch: string; dirty: number }> = {};
      for (const s of sessions) {
        const r = heads.get(s.cwd);
        if (r) next[s.id] = { branch: r.branch ?? `HEAD ${r.head.slice(0, 7)}`, dirty: r.dirty };
      }
      // Usually nothing changed: the same object draws nothing again.
      setMap((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    const stop = pollWhileSeen(load, 10_000);
    const off = client.on('rad.event', (e) => {
      if (e.type === 'branch.created' || e.type === 'mr.created' || e.type === 'session.task') void load();
    });
    return () => {
      live = false;
      stop();
      off();
    };
    // `key` stands for the sessions and their folders.
  }, [client, key]);
  return map;
}
