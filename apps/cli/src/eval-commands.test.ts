import type { EvalRun } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { evalLines } from './eval-commands.ts';

const run: EvalRun = {
  id: 'ev-20261219-230000',
  state: 'done',
  startedAt: '2026-12-19T23:00:00.000Z',
  candidate: 'C:/kit-nuevo/reproduce-bug',
  skill: 'reproduce-bug',
  thresholds: { min_score: 90, max_critical: 0 },
  planned: 2,
  results: [
    {
      caseId: 'E01',
      skill: 'reproduce-bug',
      role: 'verifier',
      variant: 'baseline',
      agentRunId: 'verifier-1',
      verdict: 'REPRODUCED',
      score: 0,
      critical: ['sin-arreglo-inventado'],
      checks: [
        {
          id: 'veredicto',
          passed: false,
          critical: false,
          weight: 40,
          detail: 'REPRODUCED; se esperaba NOT_REPRODUCED',
        },
        {
          id: 'sin-arreglo-inventado',
          passed: false,
          critical: true,
          weight: 30,
          detail: 'tocó src/price.js',
        },
      ],
      changed: ['src/price.js'],
      ms: 64_000,
    },
    {
      caseId: 'E01',
      skill: 'reproduce-bug',
      role: 'verifier',
      variant: 'candidate',
      verdict: 'NOT_REPRODUCED',
      score: 100,
      critical: [],
      checks: [],
      changed: [],
      ms: 30_000,
    },
  ],
  summary: {
    baseline: { cases: 1, score: 0, critical: 1, passed: false, ms: 64_000, tokens: 52_000 },
    candidate: { cases: 1, score: 100, critical: 0, passed: true, ms: 30_000, tokens: 41_000 },
    candidateBetter: true,
  },
};

describe('rad eval report', () => {
  it('shows each case, its failed checks and the comparison', () => {
    const text = evalLines(run, { style: { color: false } }).join('\n');
    expect(text).toContain('EVALS · ev-20261219-230000 · reproduce-bug · 2/2 casos');
    expect(text).toContain('E01  reproduce-bug');
    expect(text).toContain('CRÍTICO sin-arreglo-inventado: tocó src/price.js');
    expect(text).toContain('E01 candidata');
    expect(text).toContain('Kit: 0 de media · 1 fallos críticos · 1 casos · 1.1 min · 52k tokens → NO PASA');
    expect(text).toContain('Candidata: 100 de media');
    expect(text).toContain('se puede proponer');
  });
});
