import type { AgentRun, AgentState, Role } from '@radome/protocol';

/**
 * Where an agent is and what it shows, from its state and its last tool (RF-M5-05). The
 * furniture means something: the filing cabinet is the shared memory, the bookshelf the docs,
 * the whiteboard the plan, and the test room the verification.
 */
export type Spot = 'desk' | 'memory' | 'docs' | 'plan' | 'tests';
export type Mark = 'think' | 'wait' | 'block' | 'pause' | 'compact' | 'done' | 'fail';

export interface Activity {
  spot: Spot;
  /** Seated at its desk, typing; otherwise it stands (at the desk or at the furniture). */
  typing: boolean;
  mark?: Mark;
  /** Stopped agents leave their desk empty. */
  present: boolean;
  /** In words, for the textual legend and screen readers. */
  label: string;
}

export const SPOT_LABEL: Record<Spot, string> = {
  desk: 'su mesa',
  memory: 'el archivador (memoria)',
  docs: 'la estantería (documentación)',
  plan: 'la pizarra (plan)',
  tests: 'la sala de pruebas (verificación)',
};

const SHELL = /shell|bash|powershell|exec|command|terminal/i;
const WRITES = /write|edit|patch|apply|create/i;
const CHECKS =
  /\b(test|tests|vitest|jest|pytest|mocha|playwright|cargo test|go test|check|verify|lint|tsc|typecheck)\b/i;
const PLAN_FILE = /(\.radome[\\/]tasks[\\/]|(^|[\\/])(plan|brief|manifest)[^\\/]*\.(md|ya?ml)$)/i;

/** The furniture a tool sends an agent to (`desk` when it is work at its own computer). */
export function spotFor(tool: string, target = '', role?: Role): Spot {
  if (/memory/i.test(tool)) return 'memory';
  if (/todo|plan/i.test(tool)) return 'plan';
  if (WRITES.test(tool) && PLAN_FILE.test(target)) return 'plan';
  if (SHELL.test(tool) && (CHECKS.test(target) || role === 'verifier')) return 'tests';
  if (!WRITES.test(tool) && /\.mdx?\b/i.test(target)) return 'docs';
  return 'desk';
}

/** `lastTool` is `"<tool> <target>"` (core/agents.ts). */
export function splitTool(lastTool: string): { tool: string; target: string } {
  const i = lastTool.indexOf(' ');
  return i < 0
    ? { tool: lastTool, target: '' }
    : { tool: lastTool.slice(0, i), target: lastTool.slice(i + 1) };
}

const AT_DESK: Partial<Record<AgentState, [Mark | undefined, string]>> = {
  starting: [undefined, 'llega a su mesa'],
  thinking: ['think', 'piensa en su mesa'],
  waiting: ['wait', 'espera en su mesa'],
  blocked: ['block', 'bloqueado: necesita a una persona'],
  paused: ['pause', 'en pausa'],
  compacting: ['compact', 'resume su trabajo para seguir con el contexto limpio'],
  done: ['done', 'terminó'],
  failed: ['fail', 'falló'],
};

export function activityOf(a: Pick<AgentRun, 'state' | 'lastTool' | 'role'>): Activity {
  if (a.state === 'stopped')
    return { spot: 'desk', typing: false, present: false, label: 'detenido: dejó su mesa' };
  if (a.state === 'tool') {
    const { tool, target } = splitTool(a.lastTool ?? '');
    const spot = spotFor(tool, target, a.role);
    const what = a.lastTool ? ` · ${a.lastTool}` : '';
    return spot === 'desk'
      ? { spot, typing: true, present: true, label: `trabaja en su mesa${what}` }
      : { spot, typing: false, present: true, label: `en ${SPOT_LABEL[spot]}${what}` };
  }
  const [mark, label] = AT_DESK[a.state] ?? [undefined, a.state];
  return { spot: 'desk', typing: false, present: true, label, ...(mark ? { mark } : {}) };
}
