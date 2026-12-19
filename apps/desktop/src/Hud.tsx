import type { AgentRun, Engine } from '@radome/protocol';
import {
  ContextBar,
  EngineBadge,
  Mark,
  agentMark,
  contextPct,
  fmtTokens,
  sessionContext,
  STATE_LABEL,
  t,
} from '@radome/ui';

/**
 * HUD (RF-M0-04/05), top right: context of the session (the highest among its working
 * agents), how many agents work and on which engines. Hover or focus shows each agent.
 */
export function Hud({ agents }: { agents: readonly AgentRun[] }) {
  const c = sessionContext(agents);
  const engines = [...new Set(c.working.map((a) => a.engine))] as Engine[];
  // Memory served to the session's agents (radome-memory): what they read instead of whole files.
  const mem = agents.reduce((n, a) => n + (a.memoryTokens ?? 0), 0);
  return (
    <div className="hud" tabIndex={0} aria-label={t('Contexto y agentes de la sesión')}>
      <span className={`hud-ctx ${c.level}`}>
        CTX {c.pct === undefined ? '—' : `${c.estimated ? '~' : ''}${c.pct}%`}
        <ContextBar pct={c.pct ?? 0} label={t('contexto de la sesión')} />
      </span>
      <span>
        AGT {c.working.length}
        {c.attention.length ? <b className="hud-att"> ▲{c.attention.length}</b> : null}
      </span>
      {mem ? (
        <span title={t('Tokens que la memoria compartida ha servido a los agentes de la sesión')}>
          MEM ~{fmtTokens(mem)}
        </span>
      ) : null}
      {engines.map((e) => (
        <EngineBadge key={e} engine={e} />
      ))}
      <div className="hud-pop" role="tooltip">
        {c.working.length || c.attention.length ? (
          <table>
            <tbody>
              {[...new Set([...c.working, ...c.attention])].map((a) => {
                const pct = contextPct(a);
                return (
                  <tr key={a.id}>
                    <td>
                      <Mark kind={agentMark(a.state)} />
                    </td>
                    <td>
                      <b>{a.id}</b>
                    </td>
                    <td>
                      <EngineBadge engine={a.engine} model={a.model || undefined} />
                    </td>
                    <td>{STATE_LABEL[a.state]}</td>
                    <td className="num">
                      {pct === undefined ? '—' : `${a.context?.estimated ? '~' : ''}${pct}%`}
                    </td>
                    <td className="num">{a.memoryTokens ? `MEM ~${fmtTokens(a.memoryTokens)}` : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p>{t('Ningún agente trabajando en esta sesión. Encarga uno con rad ask.')}</p>
        )}
        {c.level === 'crit' ? (
          <p className="hud-warn">
            {t('Contexto por encima del 85 %: rad compact lo resume a memoria y reinicia el agente limpio.')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
