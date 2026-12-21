import { EventEmitter } from 'node:events';
import type { AgentRun, StoredEvent } from '@radome/protocol';
import { render } from 'ink';
import { createElement as h } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AgentsApp, visibleAgents } from './agents-tui.ts';
import { contextBar, eventLine, fmtTokens, usageLine } from './agents-view.ts';
import type { RadClient } from './client.ts';

const agent = (o: Partial<AgentRun>): AgentRun => ({
  id: 'backend-1',
  sessionId: 's',
  role: 'backend',
  engine: 'claude',
  model: 'claude-haiku-5-5',
  prompt: 'p',
  cwd: '/r',
  write: false,
  state: 'thinking',
  startedAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  text: '',
  previousEngines: [],
  ...o,
});

class FakeStream extends EventEmitter {
  isTTY = true;
  columns = 120;
  rows = 30;
  frames: string[] = [];
  write = (s: string) => {
    this.frames.push(s);
    return true;
  };
  // stdin side
  setRawMode = vi.fn();
  setEncoding = vi.fn();
  ref = vi.fn();
  unref = vi.fn();
  resume = vi.fn();
  pause = vi.fn();
  private queue: string[] = [];
  read = () => this.queue.shift() ?? null;
  /** Type a key: Ink reads stdin on 'readable'. */
  press(k: string) {
    this.queue.push(k);
    this.emit('readable');
  }
}

const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, ''); // eslint-disable-line no-control-regex

describe('rad agents (Ink)', () => {
  it('shows agents, context bars, limits and the live log; keys act on the selected agent', async () => {
    let listener: ((e: unknown) => void) | undefined;
    let agents = [
      agent({
        context: { usedTokens: 40_000, windowTokens: 200_000, estimated: true },
        lastTool: 'Read src/a.ts',
      }),
      agent({
        id: 'verifier-1',
        engine: 'copilot',
        model: '',
        state: 'done',
        updatedAt: '2026-12-09T10:01:00.000Z',
      }),
    ];
    const call = vi.fn(async (method: string, params?: { id?: string }) => {
      if (method === 'agent.list') return { agents };
      if (method === 'engine.list')
        return { limits: [{ engine: 'claude', window: '5h', utilization: 0.51 }] };
      if (method === 'agent.pause') return agent({ id: params!.id!, state: 'paused' });
      throw new Error('nope');
    });
    const client = {
      call,
      on: (_m: string, cb: (e: unknown) => void) => {
        listener = cb;
        return () => (listener = undefined);
      },
    } as unknown as RadClient;
    const stdout = new FakeStream();
    const stdin = new FakeStream();
    const app = render(h(AgentsApp, { client }), {
      stdout: stdout as never,
      stdin: stdin as never,
      exitOnCtrlC: false,
      // CI=true would make Ink paint only the final frame
      interactive: true,
      patchConsole: false,
    });
    await tick();
    let screen = plain(stdout.frames.join(''));
    expect(screen).toContain('RADOME · AGENTES  1 activo');
    expect(screen).toContain('claude 5h 51%');
    expect(screen).toContain('backend-1');
    expect(screen).toContain('▕██░░░░░░░░▏ ~20%');
    expect(screen).toContain('Read src/a.ts');
    expect(screen).toContain('HECHO');

    agents = [agent({ state: 'tool', lastTool: 'Bash pnpm test' })];
    listener!({
      type: 'agent.tool',
      agentRunId: 'backend-1',
      tool: 'Bash',
      target: 'pnpm test',
      seq: 9,
      ts: '2026-12-09T10:02:03.000Z',
    });
    listener!({
      type: 'engine.limits',
      engine: 'claude',
      window: '5h',
      utilization: 0.6,
      seq: 10,
      ts: '2026-12-09T10:02:04.000Z',
    });
    await tick(250);
    screen = plain(stdout.frames.slice(-3).join(''));
    expect(screen).toContain('10:02:03 backend-1 · Bash pnpm test');
    expect(screen).toContain('claude 5h 60%');

    stdin.press('p');
    await tick();
    expect(call).toHaveBeenCalledWith('agent.pause', { id: 'backend-1' });
    expect(plain(stdout.frames.slice(-4).join(''))).toContain('backend-1: EN PAUSA');
    stdin.press('x');
    await tick(50);
    stdin.press('q');
    await tick(50);
    // q unmounts the view (and its subscription) at once
    expect(listener).toBeUndefined();
    app.unmount();
  });
});

describe('agents view helpers', () => {
  it('formats tokens, bars, usage and log lines', () => {
    expect([fmtTokens(950), fmtTokens(1234), fmtTokens(40_001), fmtTokens(1_000_000)]).toEqual([
      '950',
      '1.2k',
      '40k',
      '1.0M',
    ]);
    expect(contextBar(undefined)).toBe('▕··········▏  —');
    expect(contextBar({ usedTokens: 2, windowTokens: 1, estimated: false }, 4)).toBe('▕████▏ 100%');
    expect(
      usageLine(agent({ usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, premiumRequests: 2 } })),
    ).toBe('1 entrada · 2 salida · 7 de caché · 2 premium requests');
    expect(usageLine(agent({}))).toBe('');
    const ev = (e: object) => ({ seq: 1, ts: '2026-12-09T10:00:00.000Z', ...e }) as StoredEvent;
    expect(
      eventLine(
        ev({
          type: 'agent.started',
          agentRunId: 'a',
          sessionId: 's',
          role: 'backend',
          engine: 'codex',
          model: '',
          prompt: 'hola\n mundo',
          cwd: '/',
        }),
      ),
    ).toBe('10:00:00 a arranca en codex: hola mundo');
    expect(eventLine(ev({ type: 'agent.state', agentRunId: 'a', state: 'failed', error: 'x' }))).toBe(
      '10:00:00 a FALLIDO: x',
    );
    expect(eventLine(ev({ type: 'agent.state', agentRunId: 'a', state: 'thinking' }))).toBeUndefined();
    expect(eventLine(ev({ type: 'agent.message', agentRunId: 'a', text: 'ok' }))).toBe('10:00:00 a » ok');
    expect(eventLine(ev({ type: 'agent.reassigned', agentRunId: 'a', engine: 'copilot', model: 'm' }))).toBe(
      '10:00:00 a reasignado a copilot · m',
    );
    expect(eventLine(ev({ type: 'session.focused', sessionId: 's' }))).toBeUndefined();
    const many = Array.from({ length: 9 }, (_, i) =>
      agent({ id: `d-${i}`, state: 'done', updatedAt: `2026-12-09T10:0${i}:00.000Z` }),
    );
    expect(visibleAgents([...many, agent({ id: 'live' })]).map((a) => a.id)).toEqual([
      'live',
      'd-8',
      'd-7',
      'd-6',
      'd-5',
      'd-4',
      'd-3',
    ]);
  });
});
