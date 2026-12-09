import type { Session } from '@radome/protocol';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { DaemonClient, findDaemon } from './daemon-client.ts';
import { Terminal, type PtyInfo } from './Terminal.tsx';

type Link =
  | { state: 'connecting' }
  | { state: 'ready'; client: DaemonClient; version: string }
  | { state: 'down'; reason: string };

const VIEWS = ['TERMINAL', 'AGENTES', 'GIT', 'MR', 'DOCS', 'MEMORIA', 'CONFIG'] as const;
const READY_VIEWS = new Set(['TERMINAL']);

export function dtg(d = new Date()): string {
  const M = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}Z ${M[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
}

/** E-ink full refresh: ink, paper, ink, paper (≤ 400 ms). Skipped with prefers-reduced-motion. */
function useFullRefresh(): [boolean | string, () => void] {
  const [frame, setFrame] = useState<boolean | string>(false);
  const run = useCallback(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const seq = ['#1B1B18', '#F4EFE3', '#1B1B18', '#F4EFE3'];
    seq.forEach((c, i) => setTimeout(() => setFrame(c), i * 80));
    setTimeout(() => setFrame(false), seq.length * 80);
  }, []);
  return [frame, run];
}

export function App() {
  const [link, setLink] = useState<Link>({ state: 'connecting' });
  const [pty, setPty] = useState<PtyInfo | undefined>();
  const [clock, setClock] = useState(dtg());
  const [view, setView] = useState<(typeof VIEWS)[number]>('TERMINAL');
  const [flash, refresh] = useFullRefresh();

  const connect = useCallback(() => {
    setLink({ state: 'connecting' });
    const client = new DaemonClient();
    findDaemon()
      .then((ep) => client.connect(ep))
      .then((hello) => {
        client.onClose = (reason) => setLink({ state: 'down', reason: `conexión cerrada: ${reason}` });
        setLink({ state: 'ready', client, version: hello.version });
        refresh();
      })
      .catch((e: Error) => setLink({ state: 'down', reason: e.message }));
    return client;
  }, [refresh]);

  useEffect(() => {
    const c = connect();
    return () => c.close();
  }, [connect]);

  useEffect(() => {
    const t = setInterval(() => setClock(dtg()), 15_000);
    return () => clearInterval(t);
  }, []);

  const onInfo = useCallback((i: PtyInfo) => setPty(i), []);
  const client = link.state === 'ready' ? link.client : undefined;
  const { sessions, active, error, create, focus, close } = useSessions(client);
  const [naming, setNaming] = useState(false);
  const current = sessions.find((s) => s.id === active);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    setNaming(false);
    void create(name || undefined);
  };

  return (
    <div className="shell">
      <aside className="rail">
        <div className="rail-head">
          <img src="/radome-logo-ink.png" alt="" />
          <b>RADOME</b>
        </div>
        <ul className="sessions" aria-label="Sesiones">
          {sessions.map((x) => (
            <li key={x.id}>
              <button
                className={x.id === active ? 'on' : ''}
                type="button"
                onClick={() => focus(x.id)}
                title={x.cwd}
              >
                <span className="nm">{x.name}</span>
                <span className="st">SIN TAREA · {x.id}</span>
              </button>
              <button
                className="x"
                type="button"
                aria-label={`Cerrar la sesión ${x.name}`}
                title="Cerrar la sesión (termina su terminal)"
                onClick={() => close(x.id)}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="rail-err">{error}</p>}
        <div className="rail-foot">
          {naming ? (
            <form onSubmit={submit}>
              <input
                name="name"
                autoFocus
                maxLength={64}
                placeholder="Nombre (Intro)"
                onBlur={() => setNaming(false)}
                onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
              />
            </form>
          ) : (
            <button className="btn" type="button" disabled={!client} onClick={() => setNaming(true)}>
              ＋ Nueva sesión
            </button>
          )}
        </div>
      </aside>
      <main className="main">
        <nav className="tabs" role="tablist">
          {VIEWS.map((v, i) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={v === view}
              className={v === view ? 'on' : ''}
              disabled={!READY_VIEWS.has(v)}
              title={READY_VIEWS.has(v) ? undefined : 'Llega en una fase posterior'}
              onClick={() => setView(v)}
            >
              {v}
              <span className="k">{i + 1}</span>
            </button>
          ))}
          <div className="hud">
            <span className="mark-wrap">
              <i
                className={`mk ${link.state === 'ready' ? 'pass' : link.state === 'down' ? 'fail' : 'wait'}`}
              />
              RADOMED {link.state === 'ready' ? link.version : link.state === 'down' ? 'CAÍDO' : '…'}
            </span>
            <span>CTX —</span>
            <span>AGT 0</span>
          </div>
        </nav>
        <section className="view">
          {link.state === 'ready' && current && (
            <Terminal key={current.id} client={link.client} sessionId={current.id} onInfo={onInfo} />
          )}
          {link.state === 'ready' && !current && <div className="notice">Sin sesiones abiertas.</div>}
          {link.state === 'connecting' && <div className="notice">Conectando con radomed…</div>}
          {link.state === 'down' && (
            <div className="notice">
              <p>
                <i className="mk fail" /> <b>radomed no responde.</b> {link.reason}
              </p>
              <p className="mut">
                Arráncalo con <code>rad daemon start</code> (cualquier comando <code>rad</code> lo arranca) y
                vuelve a intentarlo.
              </p>
              <button className="btn pri" type="button" onClick={connect}>
                Reintentar
              </button>
            </div>
          )}
        </section>
        <footer className="status">
          <b>{clock}</b>
          <span>MESH {link.state === 'ready' ? '1/1' : '0/1'}</span>
          <span>SES {current ? current.name.toUpperCase() : '—'}</span>
          <span>KIT F1</span>
          {pty && (
            <span>
              PTY {pty.shell} · {pty.cols}×{pty.rows}
              {pty.exited !== undefined ? ` · FIN ${pty.exited}` : ''}
            </span>
          )}
          <span className="rm">{flash ? 'REFRESCO COMPLETO' : 'REFRESCO PARCIAL'}</span>
        </footer>
      </main>
      {flash && <div className="refresh" style={{ background: String(flash) }} />}
    </div>
  );
}

/**
 * Sessions are the daemon's: the rail mirrors `session.list` and follows `rad.event`, so
 * `rad session new|switch|close` in any terminal shows up here at once.
 */
function useSessions(client: DaemonClient | undefined) {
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
      if (e.type.startsWith('session.')) load().catch(fail);
    });
  }, [client, load]);

  const guard = (p: Promise<unknown>) => {
    setError(undefined);
    p.catch((e: Error) => setError(e.message));
  };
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
      setActive(id);
      guard(client!.call('session.focus', { id }));
    },
    close: (id: string) => guard(client!.call('session.close', { id })),
  };
}
