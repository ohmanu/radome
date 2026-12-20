import { Methods, type MethodName } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { AGENT_METHODS, mayCall } from './caller.ts';

describe('who may call what (RNF-07)', () => {
  const agent = { kind: 'agent', agentRunId: 'backend-1' } as const;

  it('lets an agent read, use the memory and check its task, and nothing a person decides', () => {
    for (const m of ['memory.search', 'memory.remember', 'docs.read', 'run.verify', 'mr.validate'] as const)
      expect(mayCall(agent, m)).toBe(true);
    for (const m of [
      'flow.approve',
      'flow.advance',
      'flow.run',
      'mr.create',
      'mr.comment',
      'memory.forget',
      'memory.promote',
      'memory.edit',
      'pty.write',
      'project.configSet',
      'agent.ask',
      'agent.stop',
      'skills.add',
      'daemon.shutdown',
    ] as const)
      expect(mayCall(agent, m)).toBe(false);
  });

  it('lets a person call everything, and names only real methods', () => {
    for (const m of Object.keys(Methods) as MethodName[]) expect(mayCall({ kind: 'person' }, m)).toBe(true);
    for (const m of AGENT_METHODS) expect(m in Methods).toBe(true);
  });
});
