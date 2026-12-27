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
import { Mark, type MarkKind, t } from '@radome/ui';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';
import { pollWhileSeen } from './poll.ts';

type Props = { client: DaemonClient; sessionId: string };

const ref = (t: Pick<Task, 'id' | 'source'>) => (t.source === 'local' ? t.id : `#${t.id}`);

/**
 * Reload when one of these events arrives (debounced). With `poll`, also every so often, and only
 * while the view is on screen: hidden it asks nothing, and it reloads when it comes back.
 */
function useEventRefresh(
  client: DaemonClient,
  types: readonly string[],
  refresh: () => unknown,
  poll?: { everyMs: number; visible: boolean },
) {
  const timer = useRef<number | undefined>(undefined);
  const everyMs = poll?.everyMs;
  const idle = poll?.visible === false;
  useEffect(() => {
    if (idle) return;
    let stop: (() => void) | undefined;
    if (everyMs) stop = pollWhileSeen(async () => refresh(), everyMs);
    else refresh();
    const off = client.on('rad.event', (e) => {
      if (!types.includes(e.type)) return;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(refresh, 300);
    });
    return () => {
      off();
      clearTimeout(timer.current);
      stop?.();
    };
  }, [client, refresh, everyMs, idle]);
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

  const task = detail?.task;
  return (
    <div className="work-view">
      <header className="av-head">
        <b>{t('TAREAS')}</b>
        <span className="mut">
          {list
            ? `${list.tasks.length} · ${t('forja')} ${list.forge === 'none' ? t('ninguna') : list.forge}`
            : t('cargando…')}
        </span>
        <form
          className="wv-new"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            act(
              t('Tarea local creada'),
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
            placeholder={t('Nueva tarea local (Intro)')}
            aria-label={t('Título de la tarea nueva')}
            onChange={(e) => setTitle(e.target.value)}
          />
        </form>
      </header>
      <div className="wv-filters">
        {field('search', t('Buscar'))}
        {field('label', t('Etiqueta'))}
        {field('milestone', t('Hito'))}
        {field('assignee', t('Asignada a'))}
        <select
          className="mv-input wv-filter"
          aria-label={t('Estado')}
          value={filter.state ?? 'open'}
          onChange={(e) => setFilter((f) => ({ ...f, state: e.target.value as 'open' }))}
        >
          <option value="open">{t('abiertas')}</option>
          <option value="closed">{t('cerradas')}</option>
          <option value="all">{t('todas')}</option>
        </select>
        <select
          className="mv-input wv-filter"
          aria-label={t('Origen')}
          value={filter.source ?? 'all'}
          onChange={(e) => setFilter((f) => ({ ...f, source: e.target.value as 'all' }))}
        >
          <option value="all">{t('issues y locales')}</option>
          <option value="forge">{t('solo issues')}</option>
          <option value="local">{t('solo locales')}</option>
        </select>
      </div>
      <div className="mv-body">
        <section className="mv-search" aria-label={t('Lista de tareas')}>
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
          {list && !list.tasks.length ? <p className="mut">{t('Sin tareas con este filtro.')}</p> : null}
        </section>
        <section className="mv-reader" aria-label={t('Tarea')}>
          {error ? <p className="err">{error}</p> : null}
          {note ? <p className="mut">{note}</p> : null}
          {task && detail ? (
            <>
              <p className="mv-heading">
                <b>
                  {ref(task)} · {task.title}
                </b>
                <span className="mut">
                  {' '}
                  · {task.type} · {task.state === 'open' ? t('abierta') : t('cerrada')}
                  {task.milestone ? ` · ${task.milestone}` : ''}
                  {task.assignees.length ? ` · ${task.assignees.join(', ')}` : ''}
                </span>
              </p>
              {task.url ? (
                <a className="mut" href={task.url} target="_blank" rel="noreferrer">
                  {task.url}
                </a>
              ) : null}
              <p className="wv-meta">
                {t('RAMA')} <b>{detail.branch ?? '—'}</b>
                {detail.worktree ? <span className="mut"> · {detail.worktree}</span> : null}
                {detail.mr ? (
                  <>
                    {' '}
                    · MR{' '}
                    <a href={detail.mr.url} target="_blank" rel="noreferrer">
                      {detail.mr.number}
                    </a>
                    {detail.mr.draft ? ` (${t('borrador')})` : ''}
                  </>
                ) : null}
              </p>
              <p className="wv-meta">
                {t('ANÁLISIS')}{' '}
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
                      t('Rama, worktree y sesión listos: la sesión nueva está en el rail'),
                      client.call('branch.new', { sessionId, ref: task.id }),
                    )
                  }
                >
                  {detail.branch ? t('Abrir su sesión') : t('Crear rama y sesión')}
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    act(
                      t('Analyst en marcha: síguelo en AGENTES'),
                      client.call('task.analyze', { sessionId, ref: task.id }),
                    )
                  }
                >
                  {t('Analizar')}
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    act(
                      t('Analyst en marcha; el Architect sigue al terminar'),
                      client.call('task.analyze', { sessionId, ref: task.id, architect: true }),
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
                    act(
                      t('Esta sesión trabaja en la tarea'),
                      client.call('task.pick', { sessionId, ref: task.id }),
                    )
                  }
                >
                  {t('Trabajar aquí')}
                </button>
              </div>
              <pre className="mv-text">{task.body || t('(sin descripción)')}</pre>
            </>
          ) : (
            <p className="mut">
              {t('Elige una tarea: crea su rama con worktree y sesión, o lanza el análisis.')}
            </p>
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
export function GitView({ client, sessionId, visible }: Props & { visible: boolean }) {
  const [status, setStatus] = useState<RepoStatus | undefined>();
  const [br, setBr] = useState<{ branches: Branch[]; worktrees: Worktree[]; mrs: boolean } | undefined>();
  const [graph, setGraph] = useState<{ rows: GraphRow[]; lanes: number; more: boolean } | undefined>();
  const [remote, setRemote] = useState(false);
  const [limit, setLimit] = useState(200);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(() => {
    return Promise.all([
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
  useEventRefresh(client, GIT_EVENTS, load, { everyMs: 15_000, visible });

  if (error && !status)
    return (
      <div className="notice">
        <p>{t('La carpeta de esta sesión no es un repositorio git.')}</p>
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
            {status.upstream ? ` ↑${status.ahead} ↓${status.behind}` : ` · ${t('sin subir')}`}
            {status.dirty ? ` · ${t('{n} cambios', { n: status.dirty })}` : ` · ${t('limpio')}`}
            {status.worktree ? ' · worktree' : ''} ·{' '}
            {status.forge === 'none' ? t('sin forja') : `${status.forge} ${status.remote ?? ''}`}
          </span>
        ) : (
          <span className="mut">{t('cargando…')}</span>
        )}
        <label className="av-all">
          <input type="checkbox" checked={remote} onChange={(e) => setRemote(e.target.checked)} />{' '}
          {t('remotas')}
        </label>
        <button className="btn" type="button" onClick={() => void load()}>
          {t('Actualizar')}
        </button>
      </header>
      <div className="gv-body">
        <section className="mv-search" aria-label={t('Ramas y worktrees')}>
          <b className="wv-cap">{t('RAMAS')}</b>
          <ul className="gv-list">
            {br?.branches.map((b) => (
              <li key={b.name} className={b.current ? 'on' : ''} title={b.worktree ?? b.upstream ?? ''}>
                <span className="mv-ref">
                  {b.current ? '▶ ' : ''}
                  {b.name}
                </span>
                <span className="mut">
                  {b.gone
                    ? ` ${t('remota borrada')}`
                    : b.upstream
                      ? ` ↑${b.ahead ?? 0} ↓${b.behind ?? 0}`
                      : b.remote
                        ? ''
                        : ` ${t('sin subir')}`}
                </span>
                {b.mr ? (
                  <a className="chip" href={b.mr.url} target="_blank" rel="noreferrer">
                    MR {b.mr.number}
                    {b.mr.draft ? ` ·${t('borrador')}` : ''}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
          {br && !br.mrs && status?.forge !== 'none' ? (
            <p className="mut">{t('Sin MR: gh o glab no responden (¿instalados y con sesión?).')}</p>
          ) : null}
          <b className="wv-cap">WORKTREES</b>
          <ul className="gv-list">
            {br?.worktrees.map((wt) => (
              <li key={wt.path} title={wt.path}>
                <span className="mv-ref">{wt.branch ?? wt.head}</span>
                <span className="mut"> {wt.main ? t('principal') : wt.path.split(/[\\/]/).slice(-1)[0]}</span>
                {wt.prunable ? <span className="mut"> · {t('huérfano')}</span> : null}
              </li>
            ))}
          </ul>
        </section>
        <section className="gv-graph" aria-label={t('Grafo de commits')}>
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
                  {t('Más commits')}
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
      ? t('borrador')
      : t('abierta')
    : mr.state === 'merged'
      ? t('fusionada')
      : t('cerrada');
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
              ? t('sin MR para {branch}', { branch: branch || t('esta rama') })
              : t('cargando…')}
        </span>
        {mr ? (
          <a className="btn" href={mr.url} target="_blank" rel="noreferrer">
            {t('Abrir en la forja')}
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
              {t('Preparar la MR')}
            </button>
          ) : null}
          <button className="btn pri" type="button" disabled={busy} onClick={validate}>
            {t('Validar paso a paso')}
          </button>
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() =>
              run(client.call('mr.review', { sessionId }), (r) =>
                setNote(
                  t('{agent} revisa ~{tokens} tokens de diff; al terminar, vuelve a validar.', {
                    agent: r.agent.id,
                    tokens: r.diffTokens,
                  }),
                ),
              )
            }
          >
            {t('Revisión independiente')}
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
              : t('sin checks')}{' '}
            · {t('revisión')}{' '}
            {mr.reviewDecision === 'approved'
              ? t('aprobada')
              : mr.reviewDecision === 'changes_requested'
                ? t('cambios pedidos')
                : mr.reviewDecision === 'review_required'
                  ? t('pendiente')
                  : t('no exigida')}
          </p>
        ) : null}
        {preview && !mr ? (
          <section className="mr-preview" aria-label={t('Vista previa de la MR')}>
            <p>
              <b>{preview.title}</b>
              <span className="mut">
                {' '}
                · {preview.branch} → {preview.base}
                {preview.push ? ` · ${t('antes se sube la rama a origin')}` : ''}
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
                    setNote(r.mr ? t('MR {n} abierta en borrador', { n: r.mr.number }) : t('MR abierta'));
                    load();
                  })
                }
              >
                {preview.push ? t('Subir la rama y abrir en borrador') : t('Abrir en borrador')}
              </button>
              <button className="btn" type="button" onClick={() => setPreview(undefined)}>
                {t('Cancelar')}
              </button>
              <span className="mut">{t('Nada se publica sin este clic (política: mr_create).')}</span>
            </div>
          </section>
        ) : null}
        {steps ? (
          <ol className="mr-steps" aria-label={t('Validación')}>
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
                <b>
                  {t('{result}: lista para que una persona la fusione. RADOME no hace merge.', {
                    result: steps.result ?? '',
                  })}
                </b>
              ) : (
                <span className="mut">
                  Commit {steps.sha.slice(0, 7)}
                  {steps.taskId ? ` · ${t('tarea')} ${steps.taskId}` : ''} · {t('siguiente paso')}:{' '}
                  {steps.next?.id}
                </span>
              )}
            </li>
          </ol>
        ) : (
          <p className="mut">
            {t(
              'La validación recorre conflictos, CI, evidencia, revisión independiente, alcance, secretos y aprobaciones sobre el último commit.',
            )}
          </p>
        )}
      </div>
    </div>
  );
}
