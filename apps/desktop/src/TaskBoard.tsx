import type { BoardCard, MethodResult } from '@radome/protocol';
import { Mark, type ThemeId, t } from '@radome/ui';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';
import { DocReader, drawDiagrams, type DocTarget } from './DocReader.tsx';

/**
 * The TAREAS mode of DOCS (RF-M7-02, RF-M7-03): the board of the repository's tasks by state
 * and, for one task, its workflow drawn with the path taken, its artifacts rendered (brief,
 * plan, manifest, evidence, review) and its timeline. It follows the daemon's events.
 */
type Board = MethodResult<'task.board'>;
type Timeline = MethodResult<'task.timeline'>;

const LIVE =
  /^(workflow\.|approval\.|gate\.result|artifact\.created|task\.created|mr\.|agent\.(started|state))/;
const LAST = ['BLOCKED', 'FAILED'];

/** Columns: the states of the workflows that have tasks, in order; BLOCKED and FAILED last. */
export function boardColumns(board: Board): string[] {
  const used = new Set(board.cards.map((c) => c.workflow));
  const states: string[] = [];
  for (const w of board.workflows)
    if (used.has(w.name)) for (const s of w.states) if (!states.includes(s)) states.push(s);
  for (const c of board.cards) if (!states.includes(c.state)) states.push(c.state);
  return [...states.filter((s) => !LAST.includes(s)), ...states.filter((s) => LAST.includes(s))];
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
const ref = (id: string) => (/^L\d/i.test(id) ? id : `#${id}`);

export function TaskBoard({
  client,
  sessionId,
  theme,
}: {
  client: DaemonClient;
  sessionId: string;
  theme: ThemeId;
}) {
  const [board, setBoard] = useState<Board | undefined>();
  const [picked, setPicked] = useState<string | undefined>();
  const [tl, setTl] = useState<Timeline | undefined>();
  const [doc, setDoc] = useState<DocTarget | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [tick, setTick] = useState(0);
  /** The workflow drawn big in the right pane instead of an artifact. */
  const [big, setBig] = useState(false);
  const article = useRef<HTMLElement>(null);

  useEffect(() => {
    let live = true;
    client
      .call('task.board', { sessionId })
      .then((b) => {
        if (!live) return;
        setBoard(b);
        setError(undefined);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [client, sessionId, tick]);

  useEffect(() => {
    if (!picked) return setTl(undefined);
    let live = true;
    client
      .call('task.timeline', { sessionId, ref: picked })
      .then((t) => {
        if (!live) return;
        setTl(t);
        // Start on the first artifact (the brief, usually), once per task.
        setDoc((cur) =>
          cur?.dir === t.card.root || !t.artifacts[0]
            ? cur
            : { path: t.artifacts[0], anchor: '', dir: t.card.root },
        );
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [client, sessionId, picked, tick]);

  // Follow the daemon: a moving task refreshes the board and its timeline (debounced).
  const timer = useRef<number | undefined>(undefined);
  useEffect(
    () =>
      client.on('rad.event', (e) => {
        if (!LIVE.test(e.type)) return;
        clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setTick((n) => n + 1), 400);
      }),
    [client],
  );
  useEffect(() => () => clearTimeout(timer.current), []);

  const open = useCallback((id: string) => {
    setDoc(undefined);
    setBig(false);
    setPicked(id);
  }, []);
  const show = (path: string, dir: string) => {
    setBig(false);
    setDoc({ path, anchor: '', dir });
  };

  const columns = useMemo(() => (board ? boardColumns(board) : []), [board]);

  if (error && !board) return <p className="rail-err tb-pad">{error}</p>;
  if (!board) return <p className="mut tb-pad">{t('cargando…')}</p>;

  if (!picked || !tl)
    return (
      <div className="tb-board">
        {!board.cards.length ? (
          <div className="notice">
            <p>{t('Ninguna tarea de este repositorio está en un workflow.')}</p>
            <p className="mut">
              {t('Empieza una con {start} o deja que la mueva el scheduler con {run}.', {
                start: 'rad flow start <tarea>',
                run: 'rad flow run <tarea>',
              })}
            </p>
          </div>
        ) : (
          columns.map((state) => {
            const cards = board.cards.filter((c) => c.state === state);
            return (
              <section key={state} className={`tb-col${cards.length ? '' : ' empty'}`}>
                <h4>
                  {state} <span className="mut">{cards.length || ''}</span>
                </h4>
                {cards.map((c) => (
                  <Card key={`${c.workflow}/${c.taskId}`} card={c} onOpen={open} />
                ))}
              </section>
            );
          })
        )}
      </div>
    );

  const c = tl.card;
  return (
    <div className="tb-task">
      <aside className="tb-side">
        <button type="button" className="btn" onClick={() => setPicked(undefined)}>
          ← {t('Tablero')}
        </button>
        <h3 title={c.title}>
          {ref(c.taskId)} · {c.title}
        </h3>
        <p className="mut">
          {c.workflow} · <b>{c.state}</b>
          {c.auto ? ` · ${t('el scheduler la mueve')}` : ''}
          {c.branch ? ` · ⎇ ${c.branch}` : ''}
        </p>
        {c.pending ? (
          <p className="tb-pending">
            <Mark kind="blocked" /> {c.pending}
          </p>
        ) : null}
        {tl.diagram ? (
          <button
            type="button"
            className="tb-diagram"
            title={t('Ver el workflow en grande')}
            onClick={() => setBig(true)}
          >
            <Diagram source={tl.diagram} theme={theme} />
          </button>
        ) : null}
        <h4>{t('ARTEFACTOS')}</h4>
        {tl.diagram ? (
          <ul className="tb-arts">
            <li>
              <button type="button" className={big ? 'on' : ''} onClick={() => setBig(true)}>
                workflow
              </button>
            </li>
          </ul>
        ) : null}
        {tl.artifacts.length ? (
          <ul className="tb-arts">
            {tl.artifacts.map((p) => (
              <li key={p}>
                <button
                  type="button"
                  className={!big && doc?.path === p ? 'on' : ''}
                  onClick={() => show(p, c.root)}
                >
                  {p.split('/').pop()}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mut">{t('Aún ninguno: el Analyst escribe el brief al empezar.')}</p>
        )}
        <h4>{t('LÍNEA TEMPORAL')}</h4>
        <ol className="tb-time">
          {[...tl.items].reverse().map((i) => (
            <li key={i.seq} className={`m-${i.mark}`}>
              <span className="tb-when">{when(i.ts)}</span>
              <span className="tb-what">
                {i.path ? (
                  <button type="button" className="tb-link" onClick={() => show(i.path!, c.root)}>
                    {i.title}
                  </button>
                ) : i.url ? (
                  <a href={i.url}>{i.title}</a>
                ) : (
                  i.title
                )}
                {i.detail ? <span className="mut"> · {i.detail}</span> : null}
              </span>
            </li>
          ))}
        </ol>
      </aside>
      {big && tl.diagram ? (
        <article className="dv-doc">
          <Diagram source={tl.diagram} theme={theme} />
        </article>
      ) : doc ? (
        <DocReader
          client={client}
          sessionId={sessionId}
          theme={theme}
          target={doc}
          reload={tick}
          articleRef={article}
          onGo={setDoc}
        />
      ) : (
        <article className="dv-doc mut">{t('Elige un artefacto.')}</article>
      )}
    </div>
  );
}

function Card({ card: c, onOpen }: { card: BoardCard; onOpen: (id: string) => void }) {
  return (
    <button type="button" className={`tb-card${c.pending ? ' att' : ''}`} onClick={() => onOpen(c.taskId)}>
      <span className="tb-id">
        {ref(c.taskId)} · {c.workflow}
        {c.auto ? ' · auto' : ''}
      </span>
      <span className="tb-title">{c.title}</span>
      {c.pending ? <span className="tb-why">▲ {c.pending}</span> : null}
      <span className="mut tb-up">{when(c.updatedAt)}</span>
    </button>
  );
}

/** A Mermaid diagram that draws itself, again only when its source or the theme change. */
function Diagram({ source, theme }: { source: string; theme: ThemeId }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    el.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'mermaid', textContent: source }),
    );
    let live = true;
    void drawDiagrams(el, () => live);
    return () => {
      live = false;
    };
  }, [source, theme]);
  return <div className="md tb-chart" ref={host} />;
}
