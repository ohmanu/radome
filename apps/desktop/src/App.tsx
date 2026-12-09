import { useCallback, useEffect, useState } from 'react';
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

  return (
    <div className="shell">
      <aside className="rail">
        <div className="rail-head">
          <img src="/radome-logo-ink.png" alt="" />
          <b>RADOME</b>
        </div>
        <ul className="sessions" aria-label="Sesiones">
          <li>
            <button className="on" type="button">
              <span className="nm">main</span>
              <span className="st">SIN TAREA · F0</span>
              <span className="ct">1</span>
            </button>
          </li>
        </ul>
        <div className="rail-foot">
          <button className="btn" type="button" disabled title="Llega en F1: rad session new">
            ＋ Nueva sesión
          </button>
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
          {link.state === 'ready' && <Terminal client={link.client} sessionId="main" onInfo={onInfo} />}
          {link.state === 'connecting' && <div className="notice">Conectando con radomed…</div>}
          {link.state === 'down' && (
            <div className="notice">
              <p>
                <i className="mk fail" /> <b>radomed no responde.</b> {link.reason}
              </p>
              <p className="mut">
                Arráncalo con <code>pnpm dev</code> (o <code>node packages/daemon/src/main.ts</code>) y vuelve
                a intentarlo.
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
          <span>KIT F0</span>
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
