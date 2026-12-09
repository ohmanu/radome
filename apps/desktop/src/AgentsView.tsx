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
} from '@radome/ui';
import { useEffect, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';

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
        <b>AGENTES</b>
        <span className="mut">
          {shown.filter((a) => isWorking(a.state)).length} trabajando · {shown.length} en total
        </span>
        <label className="av-all">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> todas las
          sesiones
        </label>
      </header>
      {shown.length ? (
        <div className="av-body">
          <table className="av-table">
            <thead>
              <tr>
                <th />
                <th>AGENTE</th>
                <th>MOTOR</th>
                <th>ESTADO</th>
                <th>CONTEXTO</th>
                <th>ACCIÓN</th>
                <th className="num" title="Tokens servidos por la memoria compartida">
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
                    <td className="num">
                      {u ? fmtTokens(u.input + u.output + u.cacheRead + u.cacheWrite) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {current ? (
            <section className="av-detail" aria-label={`Detalle de ${current.id}`}>
              <div className="av-actions">
                <b>{current.id}</b>
                <span className="mut">
                  {current.role} · {current.write ? 'escritura' : 'solo lectura'}
                  {current.briefTokens ? ` · arranque ~${fmtTokens(current.briefTokens)} t` : ''} ·{' '}
                  {current.cwd}
                </span>
                <span className="grow" />
                {isWorking(current.state) ? (
                  <button className="btn" type="button" onClick={() => act('agent.pause', current.id)}>
                    Pausar
                  </button>
                ) : null}
                {['paused', 'failed', 'stopped'].includes(current.state) ? (
                  <button className="btn" type="button" onClick={() => act('agent.resume', current.id)}>
                    Reanudar
                  </button>
                ) : null}
                {isWorking(current.state) || current.state === 'paused' ? (
                  <button className="btn" type="button" onClick={() => act('agent.stop', current.id)}>
                    Detener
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
              <pre className="av-text">{current.text || '…'}</pre>
            </section>
          ) : null}
        </div>
      ) : (
        <div className="notice">
          <p>No hay agentes en esta sesión.</p>
          <p className="mut">
            Encarga uno desde la terminal: <code>rad ask --role analyst "…"</code>
          </p>
        </div>
      )}
      {limits.length ? (
        <footer className="av-limits">
          {limits.map((l) => (
            <span key={`${l.engine}-${l.window}`}>
              <EngineBadge engine={l.engine} /> {l.window.toUpperCase()} {Math.round(l.utilization * 100)}%
              {l.resetsAt ? (
                <span className="mut"> · hasta {new Date(l.resetsAt).toLocaleTimeString()}</span>
              ) : null}
            </span>
          ))}
        </footer>
      ) : null}
    </div>
  );
}
