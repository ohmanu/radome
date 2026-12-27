import {
  FINISHED_STATES,
  type AgentRun,
  type AgentState,
  type Engine,
  type EngineLimit,
  type RadomeConfig,
  type Role,
  type StoredEvent,
} from '@radome/protocol';

/**
 * Agents are event-sourced like sessions: `agent.*` events are the record, this is the view.
 * Pure: the daemon owns the processes and turns what the engines say into events.
 */
export interface AgentsState {
  readonly agents: ReadonlyMap<string, AgentRun>;
  /** Latest subscription usage per `engine/window` (Claude's 5 h and 7 day windows). */
  readonly limits: ReadonlyMap<string, EngineLimit>;
}

export const emptyAgents = (): AgentsState => ({ agents: new Map(), limits: new Map() });

export type AgentErrorKind = 'not_found' | 'invalid_state';

export class AgentError extends Error {
  readonly kind: AgentErrorKind;
  constructor(kind: AgentErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Longest answer kept in the view; the full text lives in the event log. */
export const TEXT_LIMIT = 4000;

export const isFinished = (s: AgentState): boolean => FINISHED_STATES.includes(s);
/** States with an engine process behind them. */
export const isRunning = (s: AgentState): boolean => !isFinished(s) && s !== 'paused';

function update(
  state: AgentsState,
  id: string,
  ts: string,
  f: (a: AgentRun) => Partial<AgentRun>,
): AgentsState {
  const a = state.agents.get(id);
  if (!a) return state;
  const agents = new Map(state.agents);
  agents.set(id, { ...a, ...f(a), updatedAt: ts });
  return { ...state, agents };
}

export function applyAgentEvent(state: AgentsState, e: StoredEvent): AgentsState {
  switch (e.type) {
    case 'agent.started': {
      const agents = new Map(state.agents);
      agents.set(e.agentRunId, {
        id: e.agentRunId,
        sessionId: e.sessionId,
        role: e.role,
        engine: e.engine,
        model: e.model,
        prompt: e.prompt,
        cwd: e.cwd,
        write: e.write ?? false,
        state: 'starting',
        startedAt: e.ts,
        updatedAt: e.ts,
        text: '',
        previousEngines: [],
        ...(e.briefTokens !== undefined ? { briefTokens: e.briefTokens } : {}),
      });
      return { ...state, agents };
    }
    case 'agent.state':
      return update(state, e.agentRunId, e.ts, (a) => ({
        state: e.state,
        ...(e.error ? { error: e.error } : {}),
        ...(e.state === 'thinking' ? { lastTool: undefined } : {}),
        ...(e.state === 'starting' && isFinished(a.state) ? { error: undefined } : {}),
      }));
    case 'agent.session':
      return update(state, e.agentRunId, e.ts, (a) => ({
        engineSessionId: e.engineSessionId,
        model: e.model ?? a.model,
      }));
    case 'agent.tool':
      return update(state, e.agentRunId, e.ts, () => ({
        state: 'tool',
        lastTool: e.target ? `${e.tool} ${e.target}` : e.tool,
      }));
    case 'agent.context':
      return update(state, e.agentRunId, e.ts, () => ({
        context: { usedTokens: e.usedTokens, windowTokens: e.windowTokens, estimated: e.estimated ?? false },
      }));
    case 'agent.message':
      return update(state, e.agentRunId, e.ts, () => ({ text: e.text.slice(0, TEXT_LIMIT) }));
    case 'agent.usage':
      return update(state, e.agentRunId, e.ts, () => ({ usage: e.usage }));
    case 'memory.query':
      return e.agentRunId
        ? update(state, e.agentRunId, e.ts, (a) => ({
            memoryTokens: (a.memoryTokens ?? 0) + e.tokensServed,
          }))
        : state;
    case 'agent.compacted':
      return update(state, e.agentRunId, e.ts, (a) => ({
        engineSessionId: undefined,
        context: undefined,
        compactions: (a.compactions ?? 0) + 1,
      }));
    case 'agent.reassigned':
      return update(state, e.agentRunId, e.ts, (a) => ({
        previousEngines: [...a.previousEngines, a.engine],
        engine: e.engine,
        model: e.model,
        engineSessionId: undefined,
        context: undefined,
      }));
    case 'engine.limits': {
      const limits = new Map(state.limits);
      limits.set(`${e.engine}/${e.window}`, {
        engine: e.engine,
        window: e.window,
        utilization: e.utilization,
        ...(e.resetsAt ? { resetsAt: e.resetsAt } : {}),
      });
      return { ...state, limits };
    }
    default:
      return state;
  }
}

export const replayAgents = (events: Iterable<StoredEvent>): AgentsState => {
  let s = emptyAgents();
  for (const e of events) s = applyAgentEvent(s, e);
  return s;
};

/** `backend-1`, `backend-2`…: short, typeable, never reused. */
export function nextAgentId(state: AgentsState, role: Role): string {
  let n = 0;
  for (const id of state.agents.keys()) {
    const m = new RegExp(`^${role}-(\\d+)$`).exec(id);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `${role}-${n + 1}`;
}

/** By id, or by a unique prefix (`rad agent stop back`). */
export function findAgent(state: AgentsState, ref: string): AgentRun {
  const exact = state.agents.get(ref);
  if (exact) return exact;
  const matches = [...state.agents.values()].filter((a) => a.id.startsWith(ref));
  if (matches.length === 1) return matches[0]!;
  throw new AgentError(
    'not_found',
    matches.length
      ? `«${ref}» es ambiguo: ${matches.map((a) => a.id).join(', ')}`
      : `no existe el agente «${ref}»`,
  );
}

export function listAgents(
  state: AgentsState,
  o: { sessionId?: string; all?: boolean; ids?: readonly string[] } = {},
): AgentRun[] {
  const from = o.ids ? o.ids.flatMap((id) => state.agents.get(id) ?? []) : [...state.agents.values()];
  return from
    .filter((a) => (o.all || o.ids || !isFinished(a.state)) && (!o.sessionId || a.sessionId === o.sessionId))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
}

const need = (a: AgentRun, ok: boolean, what: string) => {
  if (!ok) throw new AgentError('invalid_state', `no se puede ${what} ${a.id}: está ${a.state}`);
};

export function planPause(a: AgentRun): void {
  need(a, isRunning(a.state), 'pausar');
}
export function planResume(a: AgentRun): void {
  need(a, a.state === 'paused' || a.state === 'failed' || a.state === 'stopped', 'reanudar');
}
export function planStop(a: AgentRun): void {
  need(a, !isFinished(a.state), 'detener');
}
export function planCompact(a: AgentRun): void {
  need(a, a.state !== 'done' && a.state !== 'stopped' && a.state !== 'compacting', 'compactar');
}
export function planReassign(a: AgentRun, engine: Engine): void {
  need(a, a.state !== 'done', 'reasignar');
  if (a.engine === engine) throw new AgentError('invalid_state', `${a.id} ya usa ${engine}`);
}

/** Engine and model for a role: explicit choice, then the role in radome.yaml, then the default. */
export function resolveAssignment(
  config: Pick<RadomeConfig, 'engines'> | undefined,
  role: Role,
  override: { engine?: Engine | undefined; model?: string | undefined } = {},
): { engine: Engine; model: string } {
  const byRole = config?.engines?.roles?.[role];
  const engine = override.engine ?? byRole?.engine ?? config?.engines?.default ?? 'claude';
  const model = override.model ?? (byRole && byRole.engine === engine ? byRole.model : undefined) ?? '';
  return { engine, model };
}

/** Resuming after a pause or a reassignment: what the next engine is told. */
export function continuationPrompt(a: AgentRun, extra?: string): string {
  if (extra) return extra;
  if (a.engineSessionId) return 'Continúa la tarea donde la dejaste.';
  const before = a.text ? `\n\nOtro agente empezó esta tarea. Su última respuesta fue:\n${a.text}` : '';
  return `${a.prompt}${before}`;
}

/** What a full agent is asked before its context is cleared (rad compact, RF-M0-05). */
export const COMPACT_PROMPT = [
  'Tu contexto está casi lleno: vas a seguir con un contexto limpio y solo te llevarás lo que escribas ahora.',
  'Escribe un resumen para ti mismo, sin trabajar más ni tocar ficheros:',
  '1. Objetivo y criterios que sigues.',
  '2. Lo hecho: ficheros cambiados y decisiones, con el porqué.',
  '3. Lo que falta, en orden, y el siguiente paso exacto.',
  '4. Lo que ya descartaste y por qué, para no repetirlo.',
  'Sé concreto: rutas, nombres y comandos. Nada más.',
].join('\n');

/** The prompt of the clean restart: the original task and where it was. */
export function compactedPrompt(a: Pick<AgentRun, 'prompt'>, summary: string): string {
  return [
    a.prompt,
    '',
    'Ya habías empezado esta tarea; tu contexto se compactó. Tu resumen de dónde estabas:',
    '<<<',
    summary.trim(),
    '>>>',
    'Sigue desde ahí: no repitas lo hecho y comprueba el estado del repositorio antes de cambiar nada.',
  ].join('\n');
}

/** RADOME's summary when the agent cannot write one: what the events say. */
export function fallbackSummary(a: Pick<AgentRun, 'text' | 'lastTool' | 'error'>): string {
  return [
    'RADOME no pudo pedirte el resumen; esto es lo último que se sabe:',
    a.text ? `Tu última respuesta: ${a.text}` : 'No llegaste a responder.',
    ...(a.lastTool ? [`Tu última herramienta: ${a.lastTool}`] : []),
    ...(a.error ? [`Último error: ${a.error}`] : []),
  ].join('\n');
}

/**
 * Estimated tokens: ~4 characters per token for this mix of Spanish prose and code (what the
 * F0 spike measured). Shown with «~» wherever it appears.
 */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export interface BriefInput {
  role: string;
  goal?: string | undefined;
  /** The project's knowledge map (INDEX.md), when the project has memory. */
  map?: string | undefined;
  tools?: readonly string[] | undefined;
  skills?: readonly { name: string; path: string }[] | undefined;
  task: string;
}

/**
 * What an agent receives when it starts (contexto limpio): its role, installed role skills, the
 * knowledge map and the task. Everything else it asks the memory for, so this stays within budget.
 */
export function composeBrief(b: BriefInput): string {
  const parts: string[] = [];
  if (b.goal) parts.push(`Actúas con el rol «${b.role}» de RADOME. Objetivo del rol: ${b.goal}`);
  if (b.map && b.tools?.length)
    parts.push(
      `Memoria del proyecto: tienes el servidor MCP «radome-memory» con las herramientas ${b.tools.join(', ')}. ` +
        'Consúltala antes de abrir ficheros enteros: busca, lee solo la sección que necesites y cita sus refs. ' +
        `Este es el mapa del proyecto:\n\n${b.map.trim()}`,
    );
  if (b.skills?.length)
    parts.push(
      `Skills de tu rol (léelas cuando la tarea lo pida):\n${b.skills
        .map((s) => `- ${s.name}: ${s.path}`)
        .join('\n')}`,
    );
  if (!parts.length) return b.task;
  parts.push(`Tarea:\n${b.task}`);
  return parts.join('\n\n');
}
