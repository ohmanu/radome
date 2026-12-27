import { RAD_COMMANDS, VIEW_CATALOG, ViewKind, type Session } from '@radome/protocol';
import {
  Palette,
  Toasts,
  chooseLang,
  isWorking,
  lang,
  langChoice,
  needsAttention,
  t,
  takeQuietReload,
  viewItemLabel,
  type PaletteItem,
  type Toast,
} from '@radome/ui';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { alertText, alertsFor, osNotify, snapshot } from './alerts.ts';
import { AgentsView, trackAgentModes } from './AgentsView.tsx';
import { DaemonClient, findDaemon } from './daemon-client.ts';
import { DocsView, trackDocs } from './DocsView.tsx';
import { Hud } from './Hud.tsx';
import { MemoryView } from './MemoryView.tsx';
import { GitView, MrView, TasksView } from './WorkViews.tsx';
import { handleExternalLinks } from './links.ts';
import { useAgents, useBranches, usePref, useSessions, useTheme } from './hooks.ts';
import { SHORTCUT_KEYS, matchShortcut } from './shortcuts.ts';
import { end } from './perf.ts';
import { findUpdate, updatesSupported, type AppUpdate } from './updates.ts';
import { Splash } from './Splash.tsx';
import { Terminal, terminalKey, terminals, type PtyInfo, type SplashTicket } from './Terminal.tsx';

type Link =
  | { state: 'connecting' }
  | { state: 'ready'; client: DaemonClient; version: string; splash: boolean }
  | { state: 'down'; reason: string; attempt: number };

/** Wait before the next reconnection: 1, 2, 4, 8 s, then every 10 s while radomed is down. */
export const retryDelay = (attempt: number) => Math.min(1000 * 2 ** attempt, 10_000);

export function dtg(d = new Date()): string {
  const M = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}Z ${M[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
}

type Item = PaletteItem & { run: () => void };

/** Read once, when the window loads: reading it clears it, and React may render App twice. */
const quietReload = takeQuietReload();

export function App() {
  const [link, setLink] = useState<Link>({ state: 'connecting' });
  const [pty, setPty] = useState<PtyInfo | undefined>();
  const [clock, setClock] = useState(dtg());
  const { theme, choice, choose } = useTheme();
  const [osAlerts, setOsAlerts] = usePref('radome.osNotify', false);
  const [palette, setPalette] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [splash, setSplash] = useState(false);
  const [naming, setNaming] = useState(false);

  // The client in use (or being tried), closed when the window goes away.
  const live = useRef<DaemonClient | undefined>(undefined);
  /** `quiet`: an automatic retry, which keeps the notice on screen instead of «Conectando…». */
  const connect = useCallback((o: { quiet?: boolean } = {}) => {
    if (!o.quiet) setLink({ state: 'connecting' });
    const client = new DaemonClient();
    live.current = client;
    findDaemon()
      .then((ep) => client.connect(ep))
      .then(async (hello) => {
        client.onClose = (reason) =>
          setLink({ state: 'down', reason: `${t('conexión cerrada')}: ${reason}`, attempt: 0 });
        const ui = await client.call('ui.splash', {}).catch(() => ({ enabled: false }));
        setLink({ state: 'ready', client, version: hello.version, splash: ui.enabled });
      })
      .catch((e: Error) =>
        setLink((l) => ({
          state: 'down',
          reason: e.message,
          attempt: o.quiet && l.state === 'down' ? l.attempt + 1 : 0,
        })),
      );
  }, []);

  useEffect(() => {
    connect();
    return () => live.current?.close();
  }, [connect]);

  // radomed restarted or not up yet: keep trying, so the window comes back on its own.
  const retryIn = link.state === 'down' ? retryDelay(link.attempt) : undefined;
  useEffect(() => {
    if (retryIn === undefined) return;
    const timer = setTimeout(() => connect({ quiet: true }), retryIn);
    return () => clearTimeout(timer);
  }, [link, retryIn, connect]);

  useEffect(() => {
    const t = setInterval(() => setClock(dtg()), 15_000);
    return () => clearInterval(t);
  }, []);

  const client = link.state === 'ready' ? link.client : undefined;
  useEffect(() => client && trackDocs(client), [client]);
  useEffect(() => client && trackAgentModes(client), [client]);
  const s = useSessions(client);
  const { agents, loaded, limits, setLimits } = useAgents(client);
  const branches = useBranches(client, s.sessions);
  const current = s.sessions.find((x) => x.id === s.active);
  const sessionAgents = useMemo(
    () => agents.filter((a) => a.sessionId === current?.id),
    [agents, current?.id],
  );
  const activeView = current?.views.find((v) => v.id === current.activeView);

  // RNF-01: each measurement ends with the first paint that shows its result.
  useEffect(() => {
    if (client && current) end('startup');
  }, [client, current]);
  useEffect(() => end('switch'), [s.active, activeView?.id]);
  useEffect(() => end('hud'), [agents]);

  // The splash plays once per window, in the first terminal that opens.
  // A reload for a change of language comes back without it.
  const splashUsed = useRef(quietReload);
  const ticket = useMemo<SplashTicket>(
    () => ({
      take: () => {
        if (splashUsed.current || link.state !== 'ready' || !link.splash) return false;
        return (splashUsed.current = true);
      },
      release: () => {
        splashUsed.current = false;
      },
      fallback: () => setSplash(true),
    }),
    [link],
  );

  // Sessions already shown stay mounted (hidden), so coming back to one is instant: no new
  // terminals to attach, no views to load again.
  const shown = useRef(new Set<string>());
  if (current) shown.current.add(current.id);

  const toast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((l) => [...l.slice(-3), { ...t, id }]);
    if (t.mark !== 'blocked' && t.mark !== 'waiting' && t.mark !== 'fail')
      setTimeout(() => setToasts((l) => l.filter((x) => x.id !== id)), 6000);
  }, []);

  // Once per window: an update on offer stays as a notice until it is installed or dismissed.
  const offerUpdate = useCallback(
    (u: AppUpdate) =>
      toast({
        mark: 'waiting',
        title: t('RADOME {version} disponible', { version: u.version }),
        detail: t('Al actualizar, radomed se reinicia con la versión nueva y las terminales se cierran.'),
        action: {
          label: t('Actualizar y reiniciar'),
          run: () => {
            toast({ mark: 'running', title: t('Descargando RADOME {version}…', { version: u.version }) });
            // radomed runs from the installed files: it stops before the installer replaces them.
            void (client?.call('daemon.shutdown', {}).catch(() => undefined) ?? Promise.resolve())
              .then(() => u.install())
              .catch((e: Error) =>
                toast({ mark: 'fail', title: t('NO SE PUDO ACTUALIZAR'), detail: e.message }),
              );
          },
        },
      }),
    [client, toast],
  );
  const checkedUpdates = useRef(false);
  useEffect(() => {
    if (!client || checkedUpdates.current) return;
    checkedUpdates.current = true;
    findUpdate()
      .then((u) => u && offerUpdate(u))
      .catch(() => undefined); // offline or no release yet: try again next time
  }, [client, offerUpdate]);

  // Issues, MR and CI runs open in the person's browser, also from the native window.
  useEffect(
    () =>
      handleExternalLinks(document, (e) =>
        toast({ mark: 'fail', title: 'NO SE PUDO ABRIR EL ENLACE', detail: e.message }),
      ),
    [toast],
  );

  // Notifications (RF-M0-08): toast, badge in the rail and, if enabled, the system's.
  const seen = useRef<ReturnType<typeof snapshot> | undefined>(undefined);
  useEffect(() => {
    if (!loaded) return;
    for (const al of alertsFor(seen.current, agents)) {
      const session = s.sessions.find((x) => x.id === al.agent.sessionId);
      const text = alertText(al, session?.name ?? al.agent.sessionId);
      toast({
        mark: al.kind === 'attention' ? 'blocked' : al.kind === 'failed' ? 'fail' : 'pass',
        ...text,
        ...(session && session.id !== s.active
          ? { action: { label: 'Ir', run: () => s.focus(session.id) } }
          : {}),
      });
      if (osAlerts && al.kind !== 'done')
        void osNotify(`RADOME · ${text.title}`, text.detail).catch((e: Error) =>
          toast({ mark: 'fail', title: 'NOTIFICACIÓN DEL SISTEMA', detail: e.message }),
        );
    }
    seen.current = snapshot(agents);
    // Only agent changes are news; sessions are read for names.
  }, [agents, loaded]);

  const newTerminal = useCallback(() => current && s.openView(current.id, 'terminal'), [current, s]);
  const closeView = useCallback(
    () => current && activeView && s.closeView(current, activeView),
    [current, activeView, s],
  );

  /** Type a `rad` command in the active terminal (or the session's first one). */
  const typeInTerminal = useCallback(
    (text: string) => {
      if (!current) return;
      const target =
        activeView?.kind === 'terminal' ? activeView : current.views.find((v) => v.kind === 'terminal');
      if (!target)
        return toast({
          mark: 'idle',
          title: t('SIN TERMINAL'),
          detail: t('Abre una con {keys}', { keys: 'Ctrl+Shift+T' }),
        });
      // Typed before showing the tab: a terminal that starts now waits for it and skips its splash.
      const terminal = terminals.get(terminalKey(current.id, target.id));
      terminal?.type(text);
      if (target !== activeView) s.focusView(current, target);
      // The palette is still closing: the focus goes to the terminal after it.
      setTimeout(() => terminal?.focus(), 30);
    },
    [current, activeView, s, toast],
  );

  // Shortcuts (RF-M0-07), caught before xterm sees them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const sc = matchShortcut(e);
      if (!sc || !client) return;
      e.preventDefault();
      e.stopPropagation();
      switch (sc.kind) {
        case 'palette':
          return setPalette((p) => !p);
        case 'newSession':
          return setNaming(true);
        case 'newTerminal':
          return newTerminal();
        case 'closeView':
          return closeView();
        case 'session': {
          const target = s.sessions[sc.index];
          return target && s.focus(target.id);
        }
        case 'view': {
          const v = current?.views[sc.index];
          return current && v && s.focusView(current, v);
        }
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [client, s, current, newTerminal, closeView]);

  const items = useMemo<Item[]>(() => {
    if (!current) return [];
    const list: Item[] = [
      {
        id: 'a:new-session',
        group: t('ACCIONES'),
        label: t('Nueva sesión'),
        keys: SHORTCUT_KEYS.newSession,
        run: () => setNaming(true),
      },
      {
        id: 'a:new-terminal',
        group: t('ACCIONES'),
        label: t('Nueva terminal'),
        keys: SHORTCUT_KEYS.newTerminal,
        run: newTerminal,
      },
      ...ViewKind.options
        .filter((k) => k !== 'terminal' && VIEW_CATALOG[k].ready)
        .map((k) => ({
          id: `a:open-${k}`,
          group: t('ACCIONES'),
          label: t('Abrir {title}', { title: t(VIEW_CATALOG[k].title) }),
          hint: t(VIEW_CATALOG[k].summary),
          terms: k,
          run: () => s.openView(current.id, k),
        })),
      ...(activeView
        ? [
            {
              id: 'a:close-view',
              group: t('ACCIONES'),
              label: t('Cerrar la pestaña {title}', { title: t(activeView.title) }),
              keys: SHORTCUT_KEYS.closeView,
              run: closeView,
            },
          ]
        : []),
      {
        id: 'a:theme',
        group: t('ACCIONES'),
        label: theme === 'radome-eink-hc' ? t('Tema: volver a e-ink') : t('Tema: alto contraste'),
        hint: choice === 'auto' ? t('ahora según el sistema') : undefined,
        terms: 'contraste accesibilidad tema contrast accessibility theme',
        run: () => choose(theme === 'radome-eink-hc' ? 'radome-eink' : 'radome-eink-hc'),
      },
      ...(choice !== 'auto'
        ? [
            {
              id: 'a:theme-auto',
              group: t('ACCIONES'),
              label: t('Tema: según el sistema'),
              run: () => choose('auto'),
            },
          ]
        : []),
      {
        id: 'a:lang',
        group: t('ACCIONES'),
        label: lang() === 'es' ? 'Language: English' : 'Idioma: español',
        hint: langChoice() === 'auto' ? t('ahora según el sistema') : undefined,
        terms: 'idioma language english español ingles',
        run: () => chooseLang(lang() === 'es' ? 'en' : 'es'),
      },
      ...(langChoice() !== 'auto'
        ? [
            {
              id: 'a:lang-auto',
              group: t('ACCIONES'),
              label: t('Idioma: según el sistema'),
              run: () => chooseLang('auto'),
            },
          ]
        : []),
      ...(updatesSupported()
        ? [
            {
              id: 'a:update',
              group: t('ACCIONES'),
              label: t('Buscar actualizaciones'),
              run: () =>
                findUpdate()
                  .then((u) => (u ? offerUpdate(u) : toast({ mark: 'pass', title: t('RADOME está al día') })))
                  .catch((e: Error) =>
                    toast({ mark: 'fail', title: t('NO SE PUDO BUSCAR ACTUALIZACIONES'), detail: e.message }),
                  ),
            },
          ]
        : []),
      {
        id: 'a:os',
        group: t('ACCIONES'),
        label: osAlerts
          ? t('Desactivar las notificaciones del sistema')
          : t('Activar las notificaciones del sistema'),
        hint: t('agentes bloqueados, a la espera o con fallos'),
        terms: 'avisos notifications',
        run: () => setOsAlerts(!osAlerts),
      },
      {
        id: 'a:os-test',
        group: t('ACCIONES'),
        label: t('Probar la notificación del sistema'),
        terms: 'avisos notifications windows',
        run: () =>
          void osNotify(t('RADOME · prueba'), t('Las notificaciones del sistema funcionan.'), true)
            .then((r) =>
              toast({
                mark: r === 'sent' ? 'pass' : 'fail',
                title: t('NOTIFICACIÓN: {result}', { result: r.toUpperCase() }),
                detail: t('foco de la ventana: {focus}', { focus: document.hasFocus() ? t('sí') : t('no') }),
              }),
            )
            .catch((e: Error) => toast({ mark: 'fail', title: t('NOTIFICACIÓN: ERROR'), detail: e.message })),
      },
      {
        id: 'a:splash',
        group: t('ACCIONES'),
        label: t('Reproducir el splash'),
        hint: 'rad splash',
        run: () => typeInTerminal('rad splash\r'),
      },
      ...s.sessions.map((x, i) => ({
        id: `s:${x.id}`,
        group: t('SESIONES'),
        label: x.name,
        hint: x.cwd,
        ...(i < 9 ? { keys: `Ctrl+${i + 1}` } : {}),
        run: () => s.focus(x.id),
      })),
      ...current.views.map((v, i) => ({
        id: `v:${v.id}`,
        group: t('VISTAS'),
        label: viewItemLabel(t(v.title), i),
        terms: v.kind,
        hint: v.command?.join(' '),
        ...(i < 9 ? { keys: `Alt+${i + 1}` } : {}),
        run: () => s.focusView(current, v),
      })),
      ...RAD_COMMANDS.map((c) => ({
        id: `r:${c.usage}`,
        group: t('COMANDOS RAD'),
        label: c.usage,
        hint: t(c.summary),
        run: () => typeInTerminal(c.insert),
      })),
    ];
    return list;
  }, [
    current,
    activeView,
    s,
    theme,
    choice,
    choose,
    osAlerts,
    setOsAlerts,
    newTerminal,
    closeView,
    typeInTerminal,
  ]);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    setNaming(false);
    s.create(name || undefined);
  };

  return (
    <div className="shell">
      <aside className="rail">
        <div className="rail-head">
          <img src="/radome-mark.png" alt="" />
          <b>RADOME</b>
        </div>
        <ul className="sessions" aria-label={t('Sesiones')}>
          {s.sessions.map((x, i) => (
            <SessionItem
              key={x.id}
              session={x}
              index={i}
              on={x.id === s.active}
              agents={agents.filter((a) => a.sessionId === x.id)}
              branch={branches[x.id]}
              onFocus={() => s.focus(x.id)}
              onClose={() => s.close(x.id)}
            />
          ))}
        </ul>
        {s.error && <p className="rail-err">{s.error}</p>}
        <div className="rail-foot">
          {naming ? (
            <form onSubmit={submit}>
              <input
                name="name"
                autoFocus
                maxLength={64}
                placeholder={t('Nombre (Intro)')}
                onBlur={() => setNaming(false)}
                onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
              />
            </form>
          ) : (
            <button className="btn" type="button" disabled={!client} onClick={() => setNaming(true)}>
              ＋ {t('Nueva sesión')}
            </button>
          )}
        </div>
      </aside>
      <main className="main">
        <nav className="tabs" role="tablist" aria-label={t('Vistas de la sesión')}>
          {current?.views.map((v, i) => (
            <span key={v.id} className={`tab${v.id === activeView?.id ? ' on' : ''}`}>
              <button
                type="button"
                role="tab"
                aria-selected={v.id === activeView?.id}
                title={v.command ? v.command.join(' ') : undefined}
                onClick={() => s.focusView(current, v)}
              >
                {t(v.title)}
                {i < 9 ? <span className="k">{i + 1}</span> : null}
              </button>
              <button
                type="button"
                className="x"
                aria-label={t('Cerrar la pestaña {title}', { title: t(v.title) })}
                onClick={() => s.closeView(current, v)}
              >
                ✕
              </button>
            </span>
          ))}
          {current ? (
            <button
              type="button"
              className="tab-new"
              title={t('Nueva terminal ({keys})', { keys: SHORTCUT_KEYS.newTerminal })}
              onClick={newTerminal}
            >
              ＋
            </button>
          ) : null}
          <button
            type="button"
            className="tab-pal"
            title={t('Paleta de comandos')}
            onClick={() => setPalette(true)}
            disabled={!client}
          >
            {SHORTCUT_KEYS.palette}
          </button>
          <Hud agents={sessionAgents} />
        </nav>
        <section className="view">
          {link.state === 'ready' &&
            s.sessions
              .filter((x) => shown.current.has(x.id))
              .map((x) => (
                <div key={x.id} className="pane" hidden={x.id !== current?.id}>
                  <ViewHost
                    client={link.client}
                    session={x}
                    visible={x.id === current?.id}
                    theme={theme}
                    splash={ticket}
                    onInfo={setPty}
                    agents={agents}
                    limits={limits}
                    onLimits={setLimits}
                    onNewTerminal={newTerminal}
                  />
                </div>
              ))}
          {link.state === 'ready' && !current && <div className="notice">{t('Sin sesiones abiertas.')}</div>}
          {link.state === 'connecting' && <div className="notice">{t('Conectando con radomed…')}</div>}
          {link.state === 'down' && (
            <div className="notice">
              <p>
                <i className="mk fail" /> <b>{t('radomed no responde.')}</b> {link.reason}
              </p>
              <p className="mut">
                {t('Arráncalo con {cmd} (cualquier comando rad lo arranca) y vuelve a intentarlo.', {
                  cmd: 'rad daemon start',
                })}
              </p>
              <p className="mut">{t('Reintentando sola cada {s} s.', { s: (retryIn ?? 0) / 1000 })}</p>
              <button className="btn pri" type="button" onClick={() => connect()}>
                {t('Reintentar')}
              </button>
            </div>
          )}
          {splash && <Splash onDone={() => setSplash(false)} />}
        </section>
        <footer className="status">
          <b>{clock}</b>
          <span>MESH {link.state === 'ready' ? '1/1' : '0/1'}</span>
          <span>SES {current ? current.name.toUpperCase() : '—'}</span>
          {link.state === 'ready' && <span>RADOMED {link.version}</span>}
          {pty && activeView?.kind === 'terminal' && (
            <span>
              PTY {pty.shell} · {pty.cols}×{pty.rows}
              {pty.exited !== undefined ? ` · ${t('FIN')} ${pty.exited}` : ''}
            </span>
          )}
          {theme === 'radome-eink-hc' ? <span className="rm">{t('ALTO CONTRASTE')}</span> : null}
        </footer>
      </main>
      {palette && <Palette items={items} onRun={(i) => i.run()} onClose={() => setPalette(false)} />}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((l) => l.filter((x) => x.id !== id))} />
    </div>
  );
}

function SessionItem({
  session,
  index,
  on,
  agents,
  branch,
  onFocus,
  onClose,
}: {
  session: Session;
  index: number;
  on: boolean;
  branch?: { branch: string; dirty: number } | undefined;
  agents: readonly { state: Parameters<typeof isWorking>[0] }[];
  onFocus: () => void;
  onClose: () => void;
}) {
  const working = agents.filter((a) => isWorking(a.state)).length;
  const attention = agents.filter((a) => needsAttention(a.state)).length;
  const folder = session.cwd.split(/[\\/]/).filter(Boolean).pop() ?? session.cwd;
  return (
    <li>
      <button
        className={on ? 'on' : ''}
        type="button"
        onClick={onFocus}
        title={`${session.cwd}${index < 9 ? ` · Ctrl+${index + 1}` : ''}`}
      >
        <span className="nm">{session.name}</span>
        {branch || session.task ? (
          <span
            className="br"
            title={session.task ? `${session.task.id} · ${session.task.title}` : undefined}
          >
            {session.task ? `${/^L/.test(session.task.id) ? session.task.id : `#${session.task.id}`} · ` : ''}
            ⎇ {branch?.branch ?? session.task?.branch ?? '—'}
            {branch?.dirty ? ` ±${branch.dirty}` : ''}
          </span>
        ) : null}
        <span className="st">
          {attention ? <b className="att">▲ {t('ATENCIÓN')} · </b> : null}
          {working ? `${working} AGT` : t('SIN AGENTES')} · {folder}
        </span>
        <span
          className={`ct${attention ? ' att' : ''}`}
          aria-label={t('{n} agentes trabajando', { n: working })}
        >
          {working}
        </span>
      </button>
      <button
        className="x"
        type="button"
        aria-label={t('Cerrar la sesión {name}', { name: session.name })}
        title={t('Cerrar la sesión (termina sus terminales)')}
        onClick={onClose}
      >
        ✕
      </button>
    </li>
  );
}

const ignore = () => undefined;

/**
 * The session's tabs. A tab stays mounted (hidden) once shown, so switching tabs is instant:
 * terminals keep their screen and the other views their data, which they refresh themselves.
 */
function ViewHost({
  client,
  session,
  visible,
  theme,
  splash,
  onInfo,
  agents,
  limits,
  onLimits,
  onNewTerminal,
}: {
  client: DaemonClient;
  session: Session;
  /** This session is the one on screen. */
  visible: boolean;
  theme: ReturnType<typeof useTheme>['theme'];
  splash: SplashTicket;
  onInfo: (i: PtyInfo) => void;
  agents: Parameters<typeof AgentsView>[0]['agents'];
  limits: Parameters<typeof AgentsView>[0]['limits'];
  onLimits: Parameters<typeof AgentsView>[0]['onLimits'];
  onNewTerminal: () => void;
}) {
  const active = session.views.find((v) => v.id === session.activeView);
  const shown = useRef(new Set<string>());
  if (active) shown.current.add(active.id);
  if (!session.views.length)
    return (
      <div className="notice">
        <p>{t('Esta sesión no tiene pestañas abiertas.')}</p>
        <button className="btn pri" type="button" onClick={onNewTerminal}>
          {t('Nueva terminal')}
        </button>
      </div>
    );
  return (
    <>
      {session.views.map((v) => {
        const on = visible && v.id === active?.id;
        if (v.kind === 'terminal')
          return (
            <Terminal
              key={v.id}
              client={client}
              sessionId={session.id}
              view={v}
              visible={on}
              theme={theme}
              splash={splash}
              onInfo={on ? onInfo : ignore}
            />
          );
        if (!shown.current.has(v.id)) return null;
        return (
          <div key={v.id} className="pane" hidden={v.id !== active?.id}>
            {v.kind === 'agents' && (
              <AgentsView
                client={client}
                sessionId={session.id}
                agents={agents}
                limits={limits}
                onLimits={onLimits}
              />
            )}
            {v.kind === 'memory' && <MemoryView client={client} sessionId={session.id} />}
            {v.kind === 'tasks' && <TasksView client={client} sessionId={session.id} />}
            {v.kind === 'git' && <GitView client={client} sessionId={session.id} visible={on} />}
            {v.kind === 'mr' && <MrView client={client} sessionId={session.id} />}
            {v.kind === 'docs' && <DocsView client={client} sessionId={session.id} theme={theme} />}
          </div>
        );
      })}
    </>
  );
}
