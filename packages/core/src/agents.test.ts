import { readFileSync } from 'node:fs';
import type { RadEvent, Role, StoredEvent } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import {
  AgentError,
  applyAgentEvent,
  compactedPrompt,
  fallbackSummary,
  planCompact,
  composeBrief,
  estimateTokens,
  continuationPrompt,
  emptyAgents,
  findAgent,
  isRunning,
  listAgents,
  nextAgentId,
  planPause,
  planReassign,
  planResume,
  planStop,
  replayAgents,
  resolveAssignment,
} from './agents.ts';

let seq = 0;
const ev = (e: RadEvent): StoredEvent =>
  ({ ...e, seq: ++seq, ts: `2026-12-09T10:00:${String(seq).padStart(2, '0')}.000Z` }) as StoredEvent;
const started = (id: string, role: Role = 'backend', sessionId = 's') =>
  ev({
    type: 'agent.started',
    agentRunId: id,
    sessionId,
    role,
    engine: 'claude',
    model: '',
    prompt: 'p',
    cwd: '/r',
  });

describe('agents projection', () => {
  it('follows a run from start to finish', () => {
    const s = replayAgents([
      started('backend-1'),
      ev({ type: 'agent.state', agentRunId: 'backend-1', state: 'thinking' }),
      ev({ type: 'agent.session', agentRunId: 'backend-1', engineSessionId: 'cs-1', model: 'opus' }),
      ev({ type: 'agent.tool', agentRunId: 'backend-1', tool: 'Read', target: 'package.json' }),
      ev({ type: 'agent.context', agentRunId: 'backend-1', usedTokens: 900, windowTokens: 1000 }),
      ev({ type: 'agent.message', agentRunId: 'backend-1', text: 'x'.repeat(5000) }),
      ev({
        type: 'agent.usage',
        agentRunId: 'backend-1',
        usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
      }),
      ev({ type: 'engine.limits', engine: 'claude', window: '5h', utilization: 0.4, resetsAt: 'later' }),
      ev({ type: 'engine.limits', engine: 'claude', window: '7d', utilization: 0.5 }),
      ev({ type: 'agent.state', agentRunId: 'backend-1', state: 'done' }),
      ev({ type: 'agent.state', agentRunId: 'ghost', state: 'done' }),
      ev({ type: 'session.focused', sessionId: 's' }),
    ]);
    const a = s.agents.get('backend-1')!;
    expect(a).toMatchObject({
      state: 'done',
      model: 'opus',
      engineSessionId: 'cs-1',
      lastTool: 'Read package.json',
      context: { usedTokens: 900, windowTokens: 1000, estimated: false },
      usage: { cacheWrite: 4 },
      write: false,
    });
    expect(a.text).toHaveLength(4000);
    expect([...s.limits.keys()]).toEqual(['claude/5h', 'claude/7d']);
    expect(s.limits.get('claude/7d')).not.toHaveProperty('resetsAt');
  });

  it('records errors, clears them on restart, and reassigns', () => {
    let s = replayAgents([started('a-1')]);
    s = applyAgentEvent(s, ev({ type: 'agent.tool', agentRunId: 'a-1', tool: 'Bash' }));
    expect(s.agents.get('a-1')!.lastTool).toBe('Bash');
    s = applyAgentEvent(s, ev({ type: 'agent.state', agentRunId: 'a-1', state: 'thinking' }));
    expect(s.agents.get('a-1')!.lastTool).toBeUndefined();
    s = applyAgentEvent(
      s,
      ev({ type: 'agent.state', agentRunId: 'a-1', state: 'failed', error: 'sin cuota' }),
    );
    expect(s.agents.get('a-1')!.error).toBe('sin cuota');
    s = applyAgentEvent(s, ev({ type: 'agent.session', agentRunId: 'a-1', engineSessionId: 'x' }));
    s = applyAgentEvent(
      s,
      ev({ type: 'agent.reassigned', agentRunId: 'a-1', engine: 'copilot', model: 'm' }),
    );
    s = applyAgentEvent(s, ev({ type: 'agent.state', agentRunId: 'a-1', state: 'starting' }));
    expect(s.agents.get('a-1')).toMatchObject({
      engine: 'copilot',
      model: 'm',
      previousEngines: ['claude'],
      engineSessionId: undefined,
      error: undefined,
      state: 'starting',
    });
  });

  it('compaction: a clean context with the summary, and only when it makes sense', () => {
    let s = replayAgents([
      started('a-1'),
      ev({ type: 'agent.session', agentRunId: 'a-1', engineSessionId: 'x' }),
      ev({ type: 'agent.context', agentRunId: 'a-1', usedTokens: 180, windowTokens: 200 }),
    ]);
    for (let i = 0; i < 2; i++)
      s = applyAgentEvent(s, ev({ type: 'agent.compacted', agentRunId: 'a-1', summary: 'r', by: 'agent' }));
    expect(s.agents.get('a-1')).toMatchObject({
      compactions: 2,
      engineSessionId: undefined,
      context: undefined,
    });
    const a = s.agents.get('a-1')!;
    expect(() => planCompact(a)).not.toThrow();
    for (const state of ['done', 'stopped', 'compacting'] as const)
      expect(() => planCompact({ ...a, state })).toThrow(AgentError);
    expect(compactedPrompt({ prompt: 'haz X' }, '  hecho A  ')).toBe(
      'haz X\n\nYa habías empezado esta tarea; tu contexto se compactó. Tu resumen de dónde estabas:\n<<<\nhecho A\n>>>\nSigue desde ahí: no repitas lo hecho y comprueba el estado del repositorio antes de cambiar nada.',
    );
    expect(fallbackSummary({ text: 'mitad', lastTool: 'Edit a.ts', error: 'sin cuota' })).toBe(
      'RADOME no pudo pedirte el resumen; esto es lo último que se sabe:\nTu última respuesta: mitad\nTu última herramienta: Edit a.ts\nÚltimo error: sin cuota',
    );
    expect(fallbackSummary({ text: '' })).toContain('No llegaste a responder.');
  });

  it('ids, lookup and listing', () => {
    const s = replayAgents([
      started('backend-1'),
      started('backend-2', 'backend', 'other'),
      started('analyst-1', 'analyst'),
      ev({ type: 'agent.state', agentRunId: 'backend-1', state: 'stopped' }),
    ]);
    expect(nextAgentId(s, 'backend')).toBe('backend-3');
    expect(nextAgentId(emptyAgents(), 'verifier')).toBe('verifier-1');
    expect(findAgent(s, 'analyst').id).toBe('analyst-1');
    expect(findAgent(s, 'backend-2').id).toBe('backend-2');
    expect(() => findAgent(s, 'back')).toThrow('ambiguo');
    expect(() => findAgent(s, 'zz')).toThrow(AgentError);
    expect(listAgents(s).map((a) => a.id)).toEqual(['backend-2', 'analyst-1']);
    expect(listAgents(s, { all: true, sessionId: 's' }).map((a) => a.id)).toEqual(['backend-1', 'analyst-1']);
  });

  it('guards lifecycle transitions', () => {
    const s = replayAgents([started('b-1')]);
    const a = s.agents.get('b-1')!;
    expect(isRunning('starting')).toBe(true);
    expect(isRunning('paused')).toBe(false);
    expect(() => planPause(a)).not.toThrow();
    expect(() => planStop(a)).not.toThrow();
    expect(() => planResume(a)).toThrow('reanudar');
    expect(() => planReassign(a, 'claude')).toThrow('ya usa');
    expect(() => planReassign(a, 'codex')).not.toThrow();
    const done = { ...a, state: 'done' as const };
    expect(() => planPause(done)).toThrow('pausar');
    expect(() => planStop(done)).toThrow('detener');
    expect(() => planReassign(done, 'codex')).toThrow('reasignar');
    expect(() => planResume({ ...a, state: 'paused' })).not.toThrow();
  });

  it('resolves engine and model per role', () => {
    const cfg = {
      engines: {
        default: 'copilot' as const,
        roles: { verifier: { engine: 'codex' as const, model: 'gpt-x' } },
      },
    };
    expect(resolveAssignment(undefined, 'backend')).toEqual({ engine: 'claude', model: '' });
    expect(resolveAssignment(cfg, 'backend')).toEqual({ engine: 'copilot', model: '' });
    expect(resolveAssignment(cfg, 'verifier')).toEqual({ engine: 'codex', model: 'gpt-x' });
    expect(resolveAssignment(cfg, 'verifier', { engine: 'claude' })).toEqual({ engine: 'claude', model: '' });
    expect(resolveAssignment(cfg, 'verifier', { model: 'o' })).toEqual({ engine: 'codex', model: 'o' });
  });

  it('builds the continuation prompt', () => {
    const a = replayAgents([started('b-1')]).agents.get('b-1')!;
    expect(continuationPrompt(a)).toBe('p');
    expect(continuationPrompt({ ...a, text: 'mitad' })).toContain('Su última respuesta fue:\nmitad');
    expect(continuationPrompt({ ...a, engineSessionId: 'x' })).toBe('Continúa la tarea donde la dejaste.');
    expect(continuationPrompt(a, 'otra cosa')).toBe('otra cosa');
  });

  it('adds up the memory each agent is served and keeps the brief size', () => {
    let st = replayAgents([{ ...started('a-1'), briefTokens: 900 } as StoredEvent]);
    const q = (agentRunId: string | undefined, tokensServed: number) =>
      ev({
        type: 'memory.query',
        root: 'C:/p',
        tool: 'search',
        query: 'x',
        hits: [],
        tokensServed,
        ms: 1,
        ...(agentRunId ? { agentRunId } : {}),
      });
    st = applyAgentEvent(st, q('a-1', 120));
    st = applyAgentEvent(st, q('a-1', 30));
    st = applyAgentEvent(st, q(undefined, 500));
    st = applyAgentEvent(st, q('nobody', 500));
    expect(findAgent(st, 'a-1')).toMatchObject({ briefTokens: 900, memoryTokens: 150 });
  });

  it('composes the brief: role, knowledge map with the memory tools, then the task', () => {
    expect(composeBrief({ role: 'analyst', task: 'Haz X' })).toBe('Haz X');
    expect(composeBrief({ role: 'analyst', goal: 'Aclarar', task: 'Haz X' })).toBe(
      'Actúas con el rol «analyst» de RADOME. Objetivo del rol: Aclarar\n\nTarea:\nHaz X',
    );
    const b = composeBrief({ role: 'analyst', map: '# Mapa\n', tools: ['search', 'recall'], task: 'Haz X' });
    expect(b).toContain('«radome-memory» con las herramientas search, recall');
    expect(b).toContain('mapa del proyecto:\n\n# Mapa\n\nTarea:\nHaz X');
    expect(composeBrief({ role: 'analyst', map: '# Mapa', tools: [], task: 'Haz X' })).toBe('Haz X');
    expect(estimateTokens('a'.repeat(9))).toBe(3);
  });

  it('AC2: an empty skills list leaves the brief byte-for-byte unchanged', () => {
    const input = {
      role: 'backend',
      goal: 'Implementar dominio',
      map: '# Mapa',
      tools: ['search'],
      task: 'Haz X',
    };
    expect(composeBrief({ ...input, skills: [] })).toBe(composeBrief(input));
  });

  it('AC3: keeps the ten frontend skills within the role context budget', () => {
    const rolesYaml = readFileSync(new URL('../../../kit/roles.yaml', import.meta.url), 'utf8');
    const frontendBlock = rolesYaml.split(/^ {2}frontend:\r?$/m)[1]?.split(/^ {2}[a-z-]+:/m)[0];
    expect(frontendBlock).toBeDefined();
    const list = (source: string, key: string, indent = 4) => {
      const value = new RegExp(`^ {${indent}}${key}: \\[([^\\]]*)\\]`, 'm').exec(source)?.[1];
      expect(value).toBeDefined();
      return value!.split(',').map((item) => item.trim().replace(/^['"]|['"]$/g, ''));
    };
    const refs = [
      ...list(frontendBlock!, 'skills'),
      ...list(frontendBlock!, 'skills_if_stack_has_ui'),
    ];
    expect(refs).toHaveLength(10);
    const skills = refs.map((ref) => {
      const separator = ref.indexOf(':');
      const pack = separator < 0 ? 'radome' : ref.slice(0, separator);
      const name = separator < 0 ? ref : ref.slice(separator + 1);
      return { name, path: `.radome/skills/${pack}/${name}/SKILL.md` };
    });
    const defaultsBlock = rolesYaml.split(/^defaults:\r?$/m)[1]?.split(/^[a-z-]+:/m)[0];
    expect(defaultsBlock).toBeDefined();
    const budget = Number(/^ {2}context_budget: (\d+)$/m.exec(defaultsBlock!)?.[1]);
    const tools = list(defaultsBlock!, 'memory_tools', 2);
    const goal = /^ {4}goal: (.+)$/m.exec(frontendBlock!)?.[1];
    const brief = composeBrief({
      role: 'frontend',
      goal,
      map: 'm'.repeat(8_000),
      tools,
      skills,
      task: 't'.repeat(4_000),
    });
    const section = brief
      .split('Skills de tu rol (léelas cuando la tarea lo pida):\n')[1]!
      .split('\n\nTarea:')[0]!;
    expect(budget).toBe(6_000);
    expect(estimateTokens(brief)).toBeLessThan(budget);
    expect(estimateTokens(section)).toBeLessThanOrEqual(400);
  });
});
