import type { AgentContext, AgentRun, EngineLimit, StoredEvent } from '@radome/protocol';

/** 13 → 13 · 13 400 → 13.4k · 1 200 000 → 1.2M */
export function fmtTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** E-ink context bar: `▕████░░░░░░▏ 41%`, with «~» when the engine did not report it. */
export function contextBar(c: AgentContext | undefined, width = 10): string {
  if (!c) return `▕${'·'.repeat(width)}▏  —`;
  const ratio = Math.min(1, c.usedTokens / c.windowTokens);
  const full = Math.round(ratio * width);
  const pct = `${c.estimated ? '~' : ''}${Math.round(ratio * 100)}%`;
  return `▕${'█'.repeat(full)}${'░'.repeat(width - full)}▏ ${pct.padStart(4)}`;
}

export const STATE_LABEL: Record<AgentRun['state'], string> = {
  starting: 'ARRANCANDO',
  thinking: 'PENSANDO',
  tool: 'HERRAMIENTA',
  waiting: 'ESPERANDO',
  blocked: 'BLOQUEADO',
  paused: 'EN PAUSA',
  compacting: 'COMPACTANDO',
  done: 'HECHO',
  failed: 'FALLIDO',
  stopped: 'DETENIDO',
};

export const engineModel = (a: Pick<AgentRun, 'engine' | 'model'>): string =>
  a.model ? `${a.engine} · ${a.model}` : a.engine;

export function usageLine(a: AgentRun): string {
  const parts: string[] = [];
  if (a.context)
    parts.push(
      `contexto ${a.context.estimated ? '~' : ''}${fmtTokens(a.context.usedTokens)} de ${fmtTokens(a.context.windowTokens)}`,
    );
  if (a.usage) {
    parts.push(
      `${fmtTokens(a.usage.input)} entrada · ${fmtTokens(a.usage.output)} salida${a.usage.cacheRead + a.usage.cacheWrite ? ` · ${fmtTokens(a.usage.cacheRead + a.usage.cacheWrite)} de caché` : ''}`,
    );
    if (a.usage.premiumRequests)
      parts.push(`${a.usage.premiumRequests} premium request${a.usage.premiumRequests === 1 ? '' : 's'}`);
  }
  return parts.join(' · ');
}

export function limitLine(l: EngineLimit): string {
  const reset = l.resetsAt ? ` (se renueva ${l.resetsAt.slice(11, 16)}Z)` : '';
  return `${l.engine} ${l.window} ${Math.round(l.utilization * 100)}%${reset}`;
}

/** One line of the live log in `rad agents`. Undefined for events it does not show. */
export function eventLine(e: StoredEvent): string | undefined {
  const t = e.ts.slice(11, 19);
  switch (e.type) {
    case 'agent.started':
      return `${t} ${e.agentRunId} arranca en ${engineModel(e)}: ${e.prompt.replace(/\s+/g, ' ').slice(0, 60)}`;
    case 'agent.tool':
      return `${t} ${e.agentRunId} · ${e.tool}${e.target ? ` ${e.target}` : ''}`;
    case 'agent.state':
      return ['done', 'failed', 'stopped', 'paused'].includes(e.state)
        ? `${t} ${e.agentRunId} ${STATE_LABEL[e.state]}${e.error ? `: ${e.error}` : ''}`
        : undefined;
    case 'agent.message':
      return `${t} ${e.agentRunId} » ${e.text.replace(/\s+/g, ' ').slice(0, 70)}`;
    case 'agent.reassigned':
      return `${t} ${e.agentRunId} reasignado a ${engineModel(e)}`;
    case 'engine.limits':
      return `${t} ${limitLine(e)}`;
    default:
      return undefined;
  }
}
