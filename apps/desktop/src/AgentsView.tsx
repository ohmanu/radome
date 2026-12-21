import type { AgentRun, EngineLimit } from '@radome/protocol';
import {
  ContextBar,
  EngineBadge,
  Mark,
  STATE_LABEL,
  agentMark,
  contextPct,
  fmtTokens,
  isWorking,
  t,
} from '@radome/ui';
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';
import { OfficeView, SkinsGallery } from './OfficeView.tsx';

// React Flow and ELK (~1.5 MB) load the first time a graph is shown.
const AgentGraphView = lazy(() =>
  import('./AgentGraphView.tsx').then((m) => ({ default: m.AgentGraphView })),
);

const MODES = ['table', 'graph', 'office', 'skins'] as const;
type Mode = (typeof MODES)[number];
const MODE_LABEL: Record<Mode, string> = {
  table: t('TABLA'),
  graph: t('GRAFO'),
  office: t('OFICINA'),
  skins: 'SKINS',
};
const isMode = (m: string | null): m is Mode => MODES.includes(m as Mode);
const modeKey = (sessionId: string) => `radome.agents.mode.${sessionId}`;
const readMode = (sessionId: string): Mode => {
  const m = localStorage.getItem(modeKey(sessionId));
  return isMode(m) ? m : 'table';
};

/**
 * `rad agents --graphic` opens AGENTES as a graph, `--cute` as the office and `--skins` as the
 * gallery (`view.mode`). Recorded here, for the whole
 * app, so a view that is not mounted yet opens in that mode.
 */
export function trackAgentModes(client: DaemonClient): () => void {
  return client.on('rad.event', (e) => {
    if (e.type === 'view.mode' && e.viewId === 'agents' && isMode(e.mode))
      localStorage.setItem(modeKey(e.sessionId), e.mode);
  });
}

/**
 * AGENTES view: the session's agents (or all), their context and what they are doing, with
 * pause, resume and stop. The same data as `rad agents`, as a tab.
 */
export function AgentsView({
  client,
  sessionId,
  agents,
  limits,
  onLimits,
}: {
  client: DaemonClient;
  sessionId: string;
  agents: readonly AgentRun[];
  limits: readonly EngineLimit[];
  onLimits: (l: EngineLimit[]) => void;
}) {
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [mode, setModeState] = useState<Mode>(() => readMode(sessionId));
  const setMode = (m: Mode) => {
    localStorage.setItem(modeKey(sessionId), m);
    setModeState(m);
  };
  const [docs, setDocs] = useState<Map<string, string[]>>(new Map());
  const onDocs = useCallback((d: Map<string, string[]>) => setDocs(d), []);

  useEffect(
    () =>
      client.on('rad.event', (e) => {
        if (e.type === 'view.mode' && e.sessionId === sessionId && e.viewId === 'agents')
          setModeState(isMode(e.mode) ? e.mode : 'table');
      }),
    [client, sessionId],
  );
  const shown = agents
    .filter((a) => all || a.sessionId === sessionId)
    .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
  const current = shown.find((a) => a.id === selected) ?? shown[0];

  useEffect(() => {
    client
      .call('engine.list', {})
      .then((r) => onLimits(r.limits))
      .catch(() => undefined);
  }, [client, onLimits]);

  const act = (method: 'agent.pause' | 'agent.resume' | 'agent.stop', id: string) => {
    setError(undefined);
    client.call(method, { id }).catch((e: Error) => setError(e.message));
  };

  return (
    <div className="agents-view">
      <header className="av-head">
        <b>{t('AGENTES')}</b>
        <span className="dv-modes" role="group" aria-label={t('Cómo se muestran')}>
          {MODES.map((m) => (
            <button key={m} type="button" className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
              {MODE_LABEL[m]}
            </button>
          ))}
        </span>
        <span className="mut">
          {t('{working} trabajando · {total} en total', {
            working: shown.filter((a) => isWorking(a.state)).length,
            total: shown.length,
          })}
        </span>
        <label className="av-all">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />{' '}
          {t('todas las sesiones')}
        </label>
      </header>
      {mode === 'skins' ? (
        <div className="av-body skins">
          <SkinsGallery />
        </div>
      ) : shown.length ? (
        <div className={`av-body${mode === 'table' ? '' : ` ${mode}`}`}>
          {mode === 'office' ? (
            <OfficeView agents={shown} selected={current?.id} onSelect={setSelected} />
          ) : mode === 'graph' ? (
            <Suspense fallback={<p className="mut tb-pad">{t('cargando el grafo…')}</p>}>
              <AgentGraphView
                client={client}
                sessionId={sessionId}
                all={all}
                selected={current?.id}
                onSelect={setSelected}
                onDocs={onDocs}
              />
            </Suspense>
          ) : (
            <table className="av-table">
              <thead>
                <tr>
                  <th />
                  <th>{t('AGENTE')}</th>
                  <th>{t('MOTOR')}</th>
                  <th>{t('ESTADO')}</th>
                  <th>{t('CONTEXTO')}</th>
                  <th>{t('ACCIÓN')}</th>
                  <th className="num" title={t('Tokens servidos por la memoria compartida')}>
                    MEM
                  </th>
                  <th className="num">TOKENS</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((a) => {
                  const pct = contextPct(a);
                  const u = a.usage;
                  return (
                    <tr
                      key={a.id}
                      className={a.id === current?.id ? 'on' : ''}
                      onClick={() => setSelected(a.id)}
                      aria-selected={a.id === current?.id}
                    >
                      <td>
                        <Mark kind={agentMark(a.state)} />
                      </td>
                      <td>
                        <b>{a.id}</b>
                        {all ? <span className="mut"> · {a.sessionId}</span> : null}
                      </td>
                      <td>
                        <EngineBadge engine={a.engine} model={a.model || undefined} />
                      </td>
                      <td>{STATE_LABEL[a.state]}</td>
                      <td className="av-ctx">
                        {pct === undefined ? (
                          '—'
                        ) : (
                          <>
                            <ContextBar pct={pct} /> {a.context?.estimated ? '~' : ''}
                            {pct}%
                          </>
                        )}
                      </td>
                      <td className="av-tool">{a.lastTool && isWorking(a.state) ? a.lastTool : ''}</td>
                      <td className="num">{a.memoryTokens ? `~${fmtTokens(a.memoryTokens)}` : '—'}</td>
                      <td
                        className="num"
                        title={
                          u
                            ? t('{fresh} sin caché · {cache} de caché', {
                                fresh: fmtTokens(u.input + u.output),
                                cache: fmtTokens(u.cacheRead + u.cacheWrite),
                              })
                            : undefined
                        }
                      >
                        {u ? fmtTokens(u.input + u.output) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {current ? (
            <section className="av-detail" aria-label={t('Detalle de {id}', { id: current.id })}>
              <div className="av-actions">
                <b>{current.id}</b>
                <span className="mut">
                  {current.role} · {current.write ? t('escritura') : t('solo lectura')}
                  {current.briefTokens
                    ? ` · ${t('arranque')} ~${fmtTokens(current.briefTokens)} t`
                    : ''} · {current.cwd}
                </span>
                <span className="grow" />
                {isWorking(current.state) ? (
                  <button className="btn" type="button" onClick={() => act('agent.pause', current.id)}>
                    {t('Pausar')}
                  </button>
                ) : null}
                {['paused', 'failed', 'stopped'].includes(current.state) ? (
                  <button className="btn" type="button" onClick={() => act('agent.resume', current.id)}>
                    {t('Reanudar')}
                  </button>
                ) : null}
                {isWorking(current.state) || current.state === 'paused' ? (
                  <button className="btn" type="button" onClick={() => act('agent.stop', current.id)}>
                    {t('Detener')}
                  </button>
                ) : null}
              </div>
              {error ? <p className="err">{error}</p> : null}
              {current.error ? (
                <p className="err">
                  <Mark kind="fail" /> {current.error}
                </p>
              ) : null}
              <p className="av-prompt">› {current.prompt}</p>
              {docs.get(current.id)?.length ? (
                <p className="av-docs mut">
                  {t('Consultó')}: {docs.get(current.id)!.join(' · ')}
                </p>
              ) : null}
              <pre className="av-text">{current.text || '…'}</pre>
            </section>
          ) : null}
        </div>
      ) : (
        <div className="notice">
          <p>{t('No hay agentes en esta sesión.')}</p>
          <p className="mut">
            {t('Encarga uno desde la terminal:')} <code>rad ask --role analyst "…"</code>
          </p>
        </div>
      )}
      {limits.length ? (
        <footer className="av-limits">
          {limits.map((l) => (
            <span key={`${l.engine}-${l.window}`}>
              <EngineBadge engine={l.engine} /> {l.window.toUpperCase()} {Math.round(l.utilization * 100)}%
              {l.resetsAt ? (
                <span className="mut">
                  {' '}
                  · {t('hasta')} {new Date(l.resetsAt).toLocaleTimeString()}
                </span>
              ) : null}
            </span>
          ))}
        </footer>
      ) : null}
    </div>
  );
}
