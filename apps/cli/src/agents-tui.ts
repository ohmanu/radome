import type { AgentRun, EngineLimit, StoredEvent } from '@radome/protocol';
import { Box, Text, render, useApp, useInput } from 'ink';
import { createElement as h, useCallback, useEffect, useRef, useState } from 'react';
import { STATE_LABEL, contextBar, engineModel, eventLine, limitLine } from './agents-view.ts';
import type { RadClient } from './client.ts';

const INK = { ok: '#4E5531', fail: '#A3271C', info: '#1F2E4A' } as const;
const RECENT_FINISHED = 6;
const LOG_LINES = 10;

const pad = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));

/** Which agents the table shows: every live one, then the latest finished ones. */
export function visibleAgents(all: AgentRun[]): AgentRun[] {
  const live = all.filter((a) => !['done', 'failed', 'stopped'].includes(a.state));
  const finished = all
    .filter((a) => ['done', 'failed', 'stopped'].includes(a.state))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, RECENT_FINISHED);
  return [...live, ...finished];
}

function stateColor(a: AgentRun): { color?: string } {
  if (a.state === 'done') return { color: INK.ok };
  if (a.state === 'failed') return { color: INK.fail };
  if (['starting', 'thinking', 'tool'].includes(a.state)) return { color: INK.info };
  return {};
}

export function AgentsApp({ client }: { client: RadClient }) {
  const { exit } = useApp();
  const [agents, setAgents] = useState<AgentRun[]>([]);
  const [limits, setLimits] = useState<EngineLimit[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [sel, setSel] = useState(0);
  const [msg, setMsg] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const refresh = useCallback(() => {
    void client
      .call('agent.list', { all: true })
      .then((r) => setAgents(visibleAgents(r.agents)))
      .catch((e: Error) => setMsg(e.message));
  }, [client]);

  useEffect(() => {
    refresh();
    void client
      .call('engine.list', {})
      .then((r) => setLimits(r.limits))
      .catch(() => undefined);
    const off = client.on('rad.event', (raw) => {
      const e = raw as StoredEvent;
      const line = eventLine(e);
      if (line) setLog((l) => [...l, line].slice(-LOG_LINES));
      if (e.type === 'engine.limits')
        setLimits((ls) => [...ls.filter((l) => !(l.engine === e.engine && l.window === e.window)), e]);
      if (e.type.startsWith('agent.')) {
        timer.current ??= setTimeout(() => {
          timer.current = undefined;
          refresh();
        }, 150);
      }
    });
    return () => {
      off();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [client, refresh]);

  useInput((input, key) => {
    if (input === 'q' || key.escape || (key.ctrl && input === 'c')) return exit();
    if (key.upArrow) return setSel((s) => Math.max(0, s - 1));
    if (key.downArrow) return setSel((s) => Math.min(agents.length - 1, s + 1));
    const a = agents[sel];
    const action = { p: 'agent.pause', r: 'agent.resume', s: 'agent.stop' }[input] as
      'agent.pause' | 'agent.resume' | 'agent.stop' | undefined;
    if (!a || !action) return;
    void client
      .call(action, { id: a.id })
      .then((r) => setMsg(`${r.id}: ${STATE_LABEL[r.state]}`))
      .catch((e: Error) => setMsg(e.message));
  });

  const live = agents.filter((a) => !['done', 'failed', 'stopped'].includes(a.state)).length;
  return h(
    Box,
    { flexDirection: 'column' },
    h(
      Box,
      { justifyContent: 'space-between' },
      h(Text, { bold: true }, `RADOME · AGENTES  ${live} activo${live === 1 ? '' : 's'}`),
      h(Text, { dimColor: true }, limits.map(limitLine).join('  ·  ') || 'sin datos de uso'),
    ),
    h(
      Text,
      { dimColor: true },
      `  ${pad('ID', 16)} ${pad('MOTOR', 24)} ${pad('ESTADO', 12)} ${pad('CONTEXTO', 18)} ÚLTIMO`,
    ),
    agents.length
      ? agents.map((a, i) =>
          h(
            Text,
            { key: a.id, inverse: i === sel },
            h(Text, stateColor(a), i === sel ? '▶ ' : '■ '),
            `${pad(a.id, 16)} ${pad(engineModel(a), 24)} `,
            h(Text, stateColor(a), pad(STATE_LABEL[a.state], 12)),
            ` ${pad(contextBar(a.context), 18)} ${(a.error ?? a.lastTool ?? '').slice(0, 50)}`,
          ),
        )
      : h(
          Text,
          { dimColor: true },
          '  Nadie trabaja. Lanza un agente con: rad ask [--role rol] "<instrucción>"',
        ),
    h(Text, null, ''),
    h(Text, { bold: true }, 'REGISTRO'),
    ...(log.length ? log : ['  (esperando eventos)']).map((l, i) =>
      h(Text, { key: `l${i}`, dimColor: true }, l),
    ),
    h(Text, null, ''),
    h(
      Text,
      { dimColor: true },
      `↑↓ elegir · p pausa · r reanuda · s detiene · q sale${msg ? `   ${msg}` : ''}`,
    ),
  );
}

/** `rad agents`: live table of agents, context bars and event log. Ends with q. */
export async function agentsTui(client: RadClient): Promise<void> {
  const app = render(h(AgentsApp, { client }));
  await app.waitUntilExit();
}
