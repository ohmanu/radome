import { describe, expect, it } from 'vitest';
import { redactText, scrubEvent } from './diagnostics.ts';

describe('diagnostic export (RNF-10)', () => {
  it('keeps what happened and drops what was said', () => {
    const dropped = new Set<string>();
    const e = scrubEvent(
      {
        seq: 7,
        ts: '2026-12-19T10:00:00.000Z',
        type: 'agent.started',
        agentRunId: 'analyst-11',
        role: 'analyst',
        engine: 'claude',
        prompt: 'arregla el login de la cuenta de Ana',
        cwd: 'C:\\Users\\ana\\proyecto',
        usage: { input: 3 },
      },
      dropped,
    );
    expect(e).toEqual({
      seq: 7,
      ts: '2026-12-19T10:00:00.000Z',
      type: 'agent.started',
      agentRunId: 'analyst-11',
      role: 'analyst',
      engine: 'claude',
    });
    expect([...dropped].sort()).toEqual(['cwd', 'prompt', 'usage']);
  });

  it('gives each session a stable alias, since session ids come from their names', () => {
    const sessions = new Map<string, string>();
    const ids = ['7-feat-login-de-ana', 'radome-4', '7-feat-login-de-ana'].map(
      (sessionId) => scrubEvent({ type: 'session.focused', sessionId }, undefined, sessions)['sessionId'],
    );
    expect(ids).toEqual(['sesión-1', 'sesión-2', 'sesión-1']);
  });

  it('never keeps a tool target, a query, a reason or a name', () => {
    const e = scrubEvent({
      type: 'agent.tool',
      tool: 'Bash',
      target: 'cat .env',
      query: 'contraseña',
      reason: 'x',
      name: '#7 secreto',
    });
    expect(Object.keys(e).sort()).toEqual(['tool', 'type']);
  });

  it('hides tokens, keys and credentials in free text', () => {
    const daemonToken = 'q3Vx9LmT2bKp7RzN4wYs8DcF6hJa1Ue5';
    const text = [
      `token=${daemonToken}`,
      'GH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'remote: https://oauth2:glpat-AbCdEf1234567890_xyz@gitlab.com',
      'Authorization: Bearer abc.def.ghi',
      '{"apiKey":"sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV"}',
      `credencial ${daemonToken}`,
      'escribe a dev@example.com',
    ].join('\n');
    const out = redactText(text);
    expect(out).not.toContain(daemonToken);
    expect(out).not.toMatch(/ghp_|glpat-|sk-ant|abc\.def|dev@example/);
    expect(out).toContain('token=[redactado]');
    expect(out).toContain('[correo]');
  });

  it('keeps git SHAs, versions and ordinary words', () => {
    const text =
      'commit 5c37b4a0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4 · node v26.13.0 · agent-graph-layout-module';
    expect(redactText(text)).toBe(text);
  });

  it('shows the home folder as ~ in any slash style or case', () => {
    const home = 'C:\\Users\\casas';
    const text = 'C:\\Users\\casas\\.radome\\daemon.log · c:/users/casas/x · "C:\\\\Users\\\\casas\\\\y"';
    expect(redactText(text, { home })).toBe('~\\.radome\\daemon.log · ~/x · "~\\\\y"');
  });
});
