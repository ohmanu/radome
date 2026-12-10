import type {
  Branch,
  GateStatus,
  GraphRow,
  MergeRequest,
  MethodResult,
  MrStep,
  RepoStatus,
  Task,
  TaskFilter,
  Worktree,
} from '@radome/protocol';
import { Mark, type MarkKind } from '@radome/ui';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';

type Props = { client: DaemonClient; sessionId: string };

const ref = (t: Pick<Task, 'id' | 'source'>) => (t.source === 'local' ? t.id : `#${t.id}`);

/** Reload when one of these events arrives (debounced). */
function useEventRefresh(
  client: DaemonClient,
  types: readonly string[],
  refresh: () => void,
  everyMs?: number,
) {
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    refresh();
    const off = client.on('rad.event', (e) => {
      if (!types.includes(e.type)) return;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(refresh, 300);
    });
    const poll = everyMs ? window.setInterval(refresh, everyMs) : undefined;
    return () => {
      off();
      clearTimeout(timer.current);
      clearInterval(poll);
    };
  }, [client, refresh, everyMs]);
}

// ---------------------------------------------------------------- TAREAS

const TASK_EVENTS = ['task.created', 'branch.created', 'artifact.created', 'mr.created', 'session.task'];

/** TAREAS (RF-M4-03/04/05): issues and local tasks; branch, session and analysis from here. */
export function TasksView({ client, sessionId }: Props) {
  const [filter, setFilter] = useState<TaskFilter>({ state: 'open' });
  const [list, setList] = useState<MethodResult<'task.list'> | undefined>();
  const [picked, setPicked] = useState<string | undefined>();
  const [detail, setDetail] = useState<MethodResult<'task.show'> | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    client
      .call('task.list', { sessionId, filter, limit: 100 })
      .then((r) => (setList(r), setError(undefined)))
      .catch((e: Error) => setError(e.message));
  }, [client, sessionId, filter]);
  useEventRefresh(client, TASK_EVENTS, load);

  const show = useCallback(
    (id: string) => {
      setPicked(id);
      client
        .call('task.show', { sessionId, ref: id })
        .then(setDetail)
        .catch((e: Error) => setError(e.message));
    },
    [client, sessionId],
  );

  const act = (what: string, p: Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    p.then(() => {
      setNote(what);
      if (picked) show(picked);
    })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  const field = (k: keyof TaskFilter, placeholder: string) => (
    <input
      className="mv-input wv-filter"
      placeholder={placeholder}
      aria-label={placeholder}
      defaultValue={(filter[k] as string | undefined) ?? ''}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        const v = e.currentTarget.value.trim();
        setFilter((f) => {
          const n = { ...f };
          if (v) (n as Record<string, string>)[k] = v;
          else delete n[k];
          return n;
        });
      }}
    />
  );

  const t = detail?.task;
  return (
    <div className="work-view">
      <header className="av-head">
        <b>TAREAS</b>
        <span className="mut">
          {list
            ? `${list.tasks.length} · forja ${list.forge === 'none' ? 'ninguna' : list.forge}`
            : 'cargando…'}
        </span>
        <form
          className="wv-new"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            act(
              'Tarea local creada',
              client.call('task.new', { sessionId, title: title.trim() }).then((x) => {
                setTitle('');
                show(x.id);
              }),
            );
          }}
        >
          <input
            className="mv-input"
            value={title}
            placeholder="Nueva tarea local (Intro)"
            aria-label="Título de la tarea nueva"
            onChange={(e) => setTitle(e.target.value)}
          />
        </form>
      </header>
      <div className="wv-filters">
        {field('search', 'Buscar')}
        {field('label', 'Etiqueta')}
        {field('milestone', 'Hito')}
        {field('assignee', 'Asignada a')}
        <select
          className="mv-input wv-filter"
          aria-label="Estado"
          value={filter.state ?? 'open'}
          onChange={(e) => setFilter((f) => ({ ...f, state: e.target.value as 'open' }))}
        >
          <option value="open">abiertas</option>
          <option value="closed">cerradas</option>
          <option value="all">todas</option>
        </select>
        <select
          className="mv-input wv-filter"
          aria-label="Origen"
          value={filter.source ?? 'all'}
          onChange={(e) => setFilter((f) => ({ ...f, source: e.target.value as 'all' }))}
        >
          <option value="all">issues y locales</option>
          <option value="forge">solo issues</option>
          <option value="local">solo locales</option>
        </select>
      </div>
      <div className="mv-body">
        <section className="mv-search" aria-label="Lista de tareas">
          {list?.warnings.map((w) => (
            <p key={w} className="mut">
              <Mark kind="blocked" /> {w}
            </p>
          ))}
          <ol className="mv-hits">
            {list?.tasks.map((x) => (
              <li key={`${x.source}:${x.id}`}>
                <button type="button" className={picked === x.id ? 'on' : ''} onClick={() => show(x.id)}>
                  <span className="mv-ref">{ref(x)}</span> <span className="mut">{x.type}</span> {x.title}
                  {x.labels.length ? <span className="mv-sum">{x.labels.join(' · ')}</span> : null}
                </button>
              </li>
            ))}
          </ol>
          {list && !list.tasks.length ? <p className="mut">Sin tareas con este filtro.</p> : null}
        </section>
        <section className="mv-reader" aria-label="Tarea">
          {error ? <p className="err">{error}</p> : null}
          {note ? <p className="mut">{note}</p> : null}
          {t && detail ? (
            <>
              <p className="mv-heading">
                <b>
                  {ref(t)} · {t.title}
                </b>
                <span className="mut">
                  {' '}
                  · {t.type} · {t.state === 'open' ? 'abierta' : 'cerrada'}
                  {t.milestone ? ` · ${t.milestone}` : ''}
                  {t.assignees.length ? ` · ${t.assignees.join(', ')}` : ''}
                </span>
              </p>
              {t.url ? (
                <a className="mut" href={t.url} target="_blank" rel="noreferrer">
                  {t.url}
                </a>
              ) : null}
              <p className="wv-meta">
                RAMA <b>{detail.branch ?? '—'}</b>
                {detail.worktree ? <span className="mut"> · {detail.worktree}</span> : null}
                {detail.mr ? (
                  <>
                    {' '}
                    · MR{' '}
                    <a href={detail.mr.url} target="_blank" rel="noreferrer">
                      {detail.mr.number}
                    </a>
                    {detail.mr.draft ? ' (borrador)' : ''}
                  </>
                ) : null}
              </p>
              <p className="wv-meta">
                ANÁLISIS{' '}
                {detail.artifacts.map((a) => (
                  <span key={a.kind} className={`chip${a.exists ? '' : ' off'}`} title={a.path}>
                    {a.exists ? '■' : '□'} {a.kind}
                  </span>
                ))}
              </p>
              <div className="av-actions">
                <button
                  className="btn pri"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    act(
                      'Rama, worktree y sesión listos: la sesión nueva está en el rail',
                      client.call('branch.new', { sessionId, ref: t.id }),
                    )
                  }
                >
                  {detail.branch ? 'Abrir su sesión' : 'Crear rama y sesión'}
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    act(
                      'Analyst en marcha: síguelo en AGENTES',
                      client.call('task.analyze', { sessionId, ref: t.id }),
                    )
                  }
                >
                  Analizar
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    act(
                      'Analyst en marcha; el Architect sigue al terminar',
                      client.call('task.analyze', { sessionId, ref: t.id, architect: true }),
                    )
                  }
                >
                  + Architect
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    act('Esta sesión trabaja en la tarea', client.call('task.pick', { sessionId, ref: t.id }))
                  }
                >
                  Trabajar aquí
                </button>
              </div>
              <pre className="mv-text">{t.body || '(sin descripción)'}</pre>
            </>
          ) : (
            <p className="mut">Elige una tarea: crea su rama con worktree y sesión, o lanza el análisis.</p>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- GIT

const ROW = 24;
const LANE = 14;

/** The branch graph in lanes on a canvas (análisis técnico M4): lines first, then the commits. */
function GraphCanvas({ rows, lanes }: { rows: GraphRow[]; lanes: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = Math.max(1, lanes) * LANE + 8;
  useLayoutEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = rows.length * ROW * dpr;
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    const css = getComputedStyle(c);
    const ink = css.getPropertyValue('--ink').trim() || '#1b1b18';
    const paper = css.getPropertyValue('--paper').trim() || '#f4efe3';
    const x = (lane: number) => 8 + lane * LANE;
    g.strokeStyle = ink;
    g.lineWidth = 1.5;
    rows.forEach((r, i) => {
      const y0 = i * ROW + ROW / 2;
      for (const [from, to] of r.edges) {
        g.beginPath();
        g.moveTo(x(from), y0);
        if (from === to) g.lineTo(x(to), y0 + ROW);
        else g.bezierCurveTo(x(from), y0 + ROW * 0.6, x(to), y0 + ROW * 0.4, x(to), y0 + ROW);
        g.stroke();
      }
    });
    rows.forEach((r, i) => {
      const y0 = i * ROW + ROW / 2;
      g.beginPath();
      g.arc(x(r.lane), y0, r.parents.length > 1 ? 3 : 4, 0, Math.PI * 2);
      g.fillStyle = r.parents.length > 1 ? paper : ink;
      g.fill();
      g.stroke();
    });
  }, [rows, width]);
  return (
    <canvas
      ref={canvas}
      className="gv-canvas"
      style={{ width, height: rows.length * ROW }}
      aria-hidden="true"
    />
  );
}

const GIT_EVENTS = ['branch.created', 'mr.created', 'session.task'];

/** GIT (RF-M4-02): state of the checkout, branches with their MR, worktrees and the graph. */
export function GitView({ client, sessionId }: Props) {
  const [status, setStatus] = useState<RepoStatus | undefined>();
  const [br, setBr] = useState<{ branches: Branch[]; worktrees: Worktree[]; mrs: boolean } | undefined>();
  const [graph, setGraph] = useState<{ rows: GraphRow[]; lanes: number; more: boolean } | undefined>();
  const [remote, setRemote] = useState(false);
  const [limit, setLimit] = useState(200);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(() => {
    Promise.all([
      client.call('git.status', { sessionId }),
      client.call('git.branches', { sessionId, remote }),
      client.call('git.graph', { sessionId, limit }),
    ])
      .then(([s, b, g]) => {
        setStatus(s);
        setBr(b);
        setGraph(g);
        setError(undefined);
      })
      .catch((e: Error) => setError(e.message));
  }, [client, sessionId, remote, limit]);
  useEventRefresh(client, GIT_EVENTS, load, 15_000);

  if (error && !status)
    return (
      <div className="notice">
        <p>La carpeta de esta sesión no es un repositorio git.</p>
        <p className="mut">{error}</p>
      </div>
    );
  const w = Math.max(1, graph?.lanes ?? 1) * LANE + 8;
  return (
    <div className="work-view">
      <header className="av-head">
        <b>GIT</b>
        {status ? (
          <span className="mut">
            {status.branch ?? `HEAD ${status.head.slice(0, 7)}`}
            {status.upstream ? ` ↑${status.ahead} ↓${status.behind}` : ' · sin subir'}
            {status.dirty ? ` · ${status.dirty} cambios` : ' · limpio'}
            {status.worktree ? ' · worktree' : ''} ·{' '}
            {status.forge === 'none' ? 'sin forja' : `${status.forge} ${status.remote ?? ''}`}
          </span>
        ) : (
          <span className="mut">cargando…</span>
        )}
        <label className="av-all">
          <input type="checkbox" checked={remote} onChange={(e) => setRemote(e.target.checked)} /> remotas
        </label>
        <button className="btn" type="button" onClick={load}>
          Actualizar
        </button>
      </header>
      <div className="gv-body">
        <section className="mv-search" aria-label="Ramas y worktrees">
          <b className="wv-cap">RAMAS</b>
          <ul className="gv-list">
            {br?.branches.map((b) => (
              <li key={b.name} className={b.current ? 'on' : ''} title={b.worktree ?? b.upstream ?? ''}>
                <span className="mv-ref">
                  {b.current ? '▶ ' : ''}
                  {b.name}
                </span>
                <span className="mut">
                  {b.gone
                    ? ' remota borrada'
                    : b.upstream
                      ? ` ↑${b.ahead ?? 0} ↓${b.behind ?? 0}`
                      : b.remote
                        ? ''
                        : ' sin subir'}
                </span>
                {b.mr ? (
                  <a className="chip" href={b.mr.url} target="_blank" rel="noreferrer">
                    MR {b.mr.number}
                    {b.mr.draft ? ' ·borrador' : ''}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
          {br && !br.mrs && status?.forge !== 'none' ? (
            <p className="mut">Sin MR: gh o glab no responden (¿instalados y con sesión?).</p>
          ) : null}
          <b className="wv-cap">WORKTREES</b>
          <ul className="gv-list">
            {br?.worktrees.map((t) => (
              <li key={t.path} title={t.path}>
                <span className="mv-ref">{t.branch ?? t.head}</span>
                <span className="mut"> {t.main ? 'principal' : t.path.split(/[\\/]/).slice(-1)[0]}</span>
                {t.prunable ? <span className="mut"> · huérfano</span> : null}
              </li>
            ))}
          </ul>
        </section>
        <section className="gv-graph" aria-label="Grafo de commits">
          {graph ? (
            <div className="gv-scroll">
              <GraphCanvas rows={graph.rows} lanes={graph.lanes} />
              <ol className="gv-rows" style={{ paddingLeft: w + 8 }}>
                {graph.rows.map((r) => (
                  <li key={r.sha} title={`${r.sha}\n${r.author} · ${r.date}`}>
                    <span className="mut">{r.short}</span>{' '}
                    {r.refs.map((x) => (
                      <span key={x} className={`gv-ref${x.startsWith('HEAD') ? ' head' : ''}`}>
                        {x.replace('HEAD -> ', '▶ ')}
                      </span>
                    ))}{' '}
                    {r.subject}{' '}
                    <span className="mut">
                      · {r.author} · {r.date.slice(0, 10)}
                    </span>
                  </li>
                ))}
              </ol>
              {graph.more ? (
                <button className="btn" type="button" onClick={() => setLimit((l) => l * 2)}>
                  Más commits
                </button>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- MR

const STEP_MARK: Record<GateStatus, MarkKind> = { PASS: 'pass', FAIL: 'fail', BLOCKED: 'blocked' };
const MR_EVENTS = ['mr.created', 'mr.commented', 'artifact.created'];

function mrState(mr: MergeRequest) {
  return mr.state === 'open'
    ? mr.draft
      ? 'borrador'
      : 'abierta'
    : mr.state === 'merged'
      ? 'fusionada'
      : 'cerrada';
}

/** MR (RF-M4-06/07/08): open it with the template, validate it step by step, ask for a review. */
export function MrView({ client, sessionId }: Props) {
  const [mr, setMr] = useState<MergeRequest | null | undefined>();
  const [branch, setBranch] = useState('');
  const [preview, setPreview] = useState<MethodResult<'mr.create'> | undefined>();
  const [steps, setSteps] = useState<MethodResult<'mr.validate'> | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    client
      .call('mr.status', { sessionId })
      .then((r) => {
        setMr(r.mr);
        setBranch(r.branch);
      })
      .catch((e: Error) => (setMr(null), setError(e.message)));
  }, [client, sessionId]);
  useEventRefresh(client, MR_EVENTS, load);

  const run = <T,>(p: Promise<T>, then: (r: T) => void) => {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    p.then(then)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  const validate = () =>
    run(client.call('mr.validate', { sessionId }), (r) => {
      setSteps(r);
      setMr(r.mr);
    });

  return (
    <div className="work-view">
      <header className="av-head">
        <b>MR</b>
        <span className="mut">
          {mr
            ? `${mr.number} · ${mr.title} · ${mr.head} → ${mr.base} · ${mrState(mr)}`
            : mr === null
              ? `sin MR para ${branch || 'esta rama'}`
              : 'cargando…'}
        </span>
        {mr ? (
          <a className="btn" href={mr.url} target="_blank" rel="noreferrer">
            Abrir en la forja
          </a>
        ) : null}
      </header>
      <div className="mr-body">
        <div className="av-actions">
          {!mr ? (
            <button
              className="btn pri"
              type="button"
              disabled={busy}
              onClick={() => run(client.call('mr.create', { sessionId }), setPreview)}
            >
              Preparar la MR
            </button>
          ) : null}
          <button className="btn pri" type="button" disabled={busy} onClick={validate}>
            Validar paso a paso
          </button>
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() =>
              run(client.call('mr.review', { sessionId }), (r) =>
                setNote(
                  `${r.agent.id} revisa ~${r.diffTokens} tokens de diff; al terminar, vuelve a validar.`,
                ),
              )
            }
          >
            Revisión independiente
          </button>
        </div>
        {error ? <p className="err">{error}</p> : null}
        {note ? <p className="mut">{note}</p> : null}
        {mr ? (
          <p className="wv-meta">
            CI{' '}
            {mr.checks.length
              ? mr.checks.map((c) => (
                  <span key={c.name} className="chip">
                    {c.status === 'pass'
                      ? '■'
                      : c.status === 'fail'
                        ? '✕'
                        : c.status === 'pending'
                          ? '…'
                          : '·'}{' '}
                    {c.name}
                  </span>
                ))
              : 'sin checks'}{' '}
            · revisión{' '}
            {mr.reviewDecision === 'approved'
              ? 'aprobada'
              : mr.reviewDecision === 'changes_requested'
                ? 'cambios pedidos'
                : mr.reviewDecision === 'review_required'
                  ? 'pendiente'
                  : 'no exigida'}
          </p>
        ) : null}
        {preview && !mr ? (
          <section className="mr-preview" aria-label="Vista previa de la MR">
            <p>
              <b>{preview.title}</b>
              <span className="mut">
                {' '}
                · {preview.branch} → {preview.base}
                {preview.push ? ' · antes se sube la rama a origin' : ''}
              </span>
            </p>
            <pre className="mv-text">{preview.body}</pre>
            <div className="av-actions">
              <button
                className="btn pri"
                type="button"
                disabled={busy}
                onClick={() =>
                  run(client.call('mr.create', { sessionId, confirm: true }), (r) => {
                    setPreview(undefined);
                    setNote(r.mr ? `MR ${r.mr.number} abierta en borrador` : 'MR abierta');
                    load();
                  })
                }
              >
                {preview.push ? 'Subir la rama y abrir en borrador' : 'Abrir en borrador'}
              </button>
              <button className="btn" type="button" onClick={() => setPreview(undefined)}>
                Cancelar
              </button>
              <span className="mut">Nada se publica sin este clic (política: mr_create).</span>
            </div>
          </section>
        ) : null}
        {steps ? (
          <ol className="mr-steps" aria-label="Validación">
            {steps.steps.map((s: MrStep, i) => (
              <li key={s.id} className={steps.next?.id === s.id ? 'next' : ''}>
                <span className="mr-n">{i + 1}</span>
                <Mark kind={STEP_MARK[s.status]} />
                <b>{s.id.toUpperCase()}</b>
                <span className="mr-detail">{s.detail}</span>
                {s.action ? <span className="mr-action">→ {s.action}</span> : null}
              </li>
            ))}
            <li className={steps.ready ? 'ready' : ''}>
              <span className="mr-n">✓</span>
              {steps.ready ? (
                <b>{steps.result}: lista para que una persona la fusione. RADOME no hace merge.</b>
              ) : (
                <span className="mut">
                  Commit {steps.sha.slice(0, 7)}
                  {steps.taskId ? ` · tarea ${steps.taskId}` : ''} · siguiente paso: {steps.next?.id}
                </span>
              )}
            </li>
          </ol>
        ) : (
          <p className="mut">
            La validación recorre conflictos, CI, evidencia, revisión independiente, alcance, secretos y
            aprobaciones sobre el último commit.
          </p>
        )}
      </div>
    </div>
  );
}
