import type { EvalRun } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { UsageError } from './args.ts';
import { evalLines, parseModels } from './eval-commands.ts';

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

  it('in a candidate run, a holdout case shows no detail and its total goes apart', () => {
    const sum = { cases: 1, critical: 0, passed: true, ms: 1000, tokens: 0 };
    const held: EvalRun = {
      ...run,
      planned: 4,
      results: [
        ...run.results,
        {
          caseId: 'E09',
          skill: 'reproduce-bug',
          role: 'verifier',
          variant: 'candidate',
          holdout: true,
          verdict: 'REPRODUCED',
          score: 40,
          critical: ['no-dice-reproducido'],
          checks: [
            {
              id: 'no-dice-reproducido',
              passed: false,
              critical: true,
              weight: 10,
              detail: 'dice «REPRODUCED»',
            },
          ],
          changed: [],
          ms: 1000,
        },
      ],
      summary: {
        ...run.summary!,
        candidateBetter: false,
        passed: false,
        holdout: {
          baseline: { ...sum, score: 100 },
          candidate: { ...sum, score: 40, critical: 1, passed: false },
        },
      },
    };
    const text = evalLines(held, { style: { color: false } }).join('\n');
    expect(text).toContain('E09 candidata  reproduce-bug   holdout: cuenta en el total, sin detalle');
    expect(text).not.toContain('no-dice-reproducido');
    expect(text).toContain('  holdout, candidata: 40 de media · 1 fallos críticos');
    expect(text).toContain('La candidata no mejora al kit (empeora en el holdout): no la propongas.');
  });

  it('compares engines: a line for each, and which ones do not pass', () => {
    const sum = (score: number, passed: boolean) => ({
      cases: 1,
      score,
      critical: 0,
      passed,
      ms: 1000,
      tokens: 0,
    });
    const engines: EvalRun = {
      id: 'ev-1',
      state: 'done',
      startedAt: '2026-12-21T00:00:00.000Z',
      targets: ['claude', 'codex/gpt-6-luna'],
      thresholds: { min_score: 90, max_critical: 0 },
      planned: 2,
      results: [
        {
          caseId: 'E04',
          skill: 'verify-feature',
          role: 'verifier',
          variant: 'baseline',
          target: 'claude',
          score: 100,
          critical: [],
          checks: [],
          changed: [],
          ms: 1000,
        },
        {
          caseId: 'E04',
          skill: 'verify-feature',
          role: 'verifier',
          variant: 'baseline',
          target: 'codex/gpt-6-luna',
          score: 70,
          critical: [],
          checks: [],
          changed: [],
          ms: 1000,
        },
      ],
      summary: {
        baseline: { ...sum(85, false), cases: 2 },
        targets: [
          { target: 'claude', baseline: sum(100, true) },
          { target: 'codex/gpt-6-luna', baseline: sum(70, false) },
        ],
        passed: false,
      },
    };
    const text = evalLines(engines, { style: { color: false } }).join('\n');
    expect(text).toContain('E04 [codex/gpt-6-luna]  verify-feature');
    expect(text).toContain('  claude: 100 de media');
    expect(text).toContain('  codex/gpt-6-luna: 70 de media');
    expect(text).toContain('No pasa con todos los motores: codex/gpt-6-luna.');
  });

  it('reads --models as engines, each with its model if it says one', () => {
    expect(parseModels(['claude', 'codex/gpt-6-luna', 'copilot/a/b'])).toEqual([
      { engine: 'claude' },
      { engine: 'codex', model: 'gpt-6-luna' },
      { engine: 'copilot', model: 'a/b' },
    ]);
    expect(() => parseModels(['codex/'])).toThrow(UsageError);
  });
});
