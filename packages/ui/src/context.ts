import { FINISHED_STATES, type AgentRun, type AgentState } from '@radome/protocol';
import { t } from './i18n.ts';

/** HUD thresholds (RF-M0-05): solid under 60 %, hatched 60–85 %, signal above 85 %. */
export type ContextLevel = 'ok' | 'warn' | 'crit';
export const contextLevel = (pct: number): ContextLevel => (pct > 85 ? 'crit' : pct >= 60 ? 'warn' : 'ok');

export function contextPct(a: Pick<AgentRun, 'context'>): number | undefined {
  const c = a.context;
  if (!c || c.windowTokens <= 0) return undefined;
  return Math.min(100, Math.round((c.usedTokens / c.windowTokens) * 100));
}

/** Filled cells of a bar of `n`: never empty above 0 %, never full below 100 %. */
export function barCells(pct: number, n = 10): number {
  if (pct <= 0) return 0;
  if (pct >= 100) return n;
  return Math.min(n - 1, Math.max(1, Math.round((pct / 100) * n)));
}

/** Working: started and not paused or finished. */
export const isWorking = (s: AgentState): boolean => s !== 'paused' && !FINISHED_STATES.includes(s);
/** Needs a human: blocked, or waiting for an approval. */
export const needsAttention = (s: AgentState): boolean => s === 'blocked' || s === 'waiting';

export interface SessionContext {
  /** Highest context use among working agents (análisis técnico §5, M0), if any reports it. */
  pct: number | undefined;
  level: ContextLevel;
  estimated: boolean;
  /** The agent with that context. */
  top: AgentRun | undefined;
  working: AgentRun[];
  attention: AgentRun[];
}

export function sessionContext(agents: readonly AgentRun[]): SessionContext {
  const working = agents.filter((a) => isWorking(a.state));
  let top: AgentRun | undefined;
  let pct: number | undefined;
  for (const a of working) {
    const p = contextPct(a);
    if (p !== undefined && (pct === undefined || p > pct)) [top, pct] = [a, p];
  }
  return {
    pct,
    level: contextLevel(pct ?? 0),
    estimated: top?.context?.estimated ?? false,
    top,
    working,
    attention: agents.filter((a) => needsAttention(a.state)),
  };
}

/** State → mark (§3): shape first, colour only as a second cue. */
export type MarkKind = 'pass' | 'fail' | 'blocked' | 'running' | 'waiting' | 'active' | 'idle';
export function agentMark(s: AgentState): MarkKind {
  switch (s) {
    case 'done':
      return 'pass';
    case 'failed':
      return 'fail';
    case 'blocked':
      return 'blocked';
    case 'waiting':
      return 'waiting';
    case 'paused':
    case 'stopped':
      return 'idle';
    default:
      return 'running';
  }
}

export const STATE_LABEL: Record<AgentState, string> = {
  starting: t('ARRANCANDO'),
  thinking: t('PENSANDO'),
  tool: t('HERRAMIENTA'),
  waiting: t('ESPERA APROBACIÓN'),
  blocked: t('BLOQUEADO'),
  paused: t('EN PAUSA'),
  compacting: t('COMPACTANDO'),
  done: t('HECHO'),
  failed: t('FALLÓ'),
  stopped: t('DETENIDO'),
};

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}
