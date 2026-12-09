import type { AgentRun, Engine } from '@radome/protocol';
import {
  ContextBar,
  EngineBadge,
  Mark,
  agentMark,
  contextPct,
  sessionContext,
  STATE_LABEL,
} from '@radome/ui';

/**
 * HUD (RF-M0-04/05), top right: context of the session (the highest among its working
 * agents), how many agents work and on which engines. Hover or focus shows each agent.
 */
export function Hud({ agents }: { agents: readonly AgentRun[] }) {
  const c = sessionContext(agents);
  const engines = [...new Set(c.working.map((a) => a.engine))] as Engine[];
  return (
    <div className="hud" tabIndex={0} aria-label="Contexto y agentes de la sesión">
      <span className={`hud-ctx ${c.level}`}>
        CTX {c.pct === undefined ? '—' : `${c.estimated ? '~' : ''}${c.pct}%`}
        <ContextBar pct={c.pct ?? 0} label="contexto de la sesión" />
      </span>
      <span>
        AGT {c.working.length}
        {c.attention.length ? <b className="hud-att"> ▲{c.attention.length}</b> : null}
      </span>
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
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p>Ningún agente trabajando en esta sesión. Encarga uno con rad ask.</p>
        )}
        {c.level === 'crit' ? (
          <p className="hud-warn">Contexto por encima del 85 %: conviene pausar y reanudar con un resumen.</p>
        ) : null}
      </div>
    </div>
  );
}
