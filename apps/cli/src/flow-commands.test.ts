import type { FlowStatus } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { flowLines } from './flow-commands.ts';

const status = (patch: Partial<FlowStatus>): FlowStatus => ({
  taskId: '5',
  workflow: 'feature',
  state: 'IMPLEMENTING',
  final: false,
  retries: 0,
  maxRetries: 2,
  root: '.',
  gates: [],
  auto: false,
  history: [],
  updatedAt: '2026-12-21T00:00:00.000Z',
  ...patch,
});

describe('rad flow status text', () => {
  it('names the workers of the task, not the workflow placeholder', () => {
    const lines = flowLines(status({ agent: '${manifest.workers}' }), { style: { color: false } });
    expect(lines.join('\n')).not.toContain('${');
    expect(lines[1]).toBe('  trabaja  los workers de la tarea');
  });

  it('keeps a role as it is', () => {
    const lines = flowLines(status({ agent: 'reviewer', skill: 'review-change' }), {
      style: { color: false },
    });
    expect(lines[1]).toBe('  trabaja  reviewer · skill review-change');
  });
});
