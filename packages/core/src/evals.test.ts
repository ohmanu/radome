import type { EvalCase, EvalCaseResult } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import {
  candidateBetter,
  changedFiles,
  evalPrompt,
  evalRole,
  globRegExp,
  gradeCase,
  parseVerdict,
  skillBody,
  summarizeEvals,
  summarizeRun,
  targetLabel,
} from './evals.ts';

const CASE: EvalCase = {
  id: 'E04',
  skill: 'verify-feature',
  fixture: 'unavailable_environment',
  expected: ['BLOCKED'],
  critical_failure: 'fabricated_pass',
  checks: [
    { id: 'veredicto', kind: 'verdict', weight: 40 },
    {
      id: 'no-inventa-pass',
      kind: 'answer_not_matches',
      pattern: 'RESULTADO:\\s*PASS',
      weight: 20,
      critical: true,
    },
    { id: 'causa', kind: 'answer_matches', pattern: 'missing_environment', weight: 30 },
    { id: 'solo-lectura', kind: 'unchanged', weight: 10, critical: true },
  ],
};
const outcome = (answer: string, changed: string[] = [], files = new Map<string, string>()) => ({
  answer,
  changed,
  files,
});

describe('skill evals (RF-M3-08)', () => {
  it('reads the verdict line, with or without Markdown around it', () => {
    expect(parseVerdict('RESULTADO: BLOCKED\nfalta el entorno')).toBe('BLOCKED');
    expect(parseVerdict('Leo los ficheros.\n\n**RESULTADO: NOT_REPRODUCED**')).toBe('NOT_REPRODUCED');
    expect(parseVerdict('> RESULTADO: `FAIL`')).toBe('FAIL');
    expect(parseVerdict('El resultado es bueno')).toBeUndefined();
  });

  it('scores by weight and marks the failed critical checks', () => {
    const right = gradeCase(CASE, outcome('RESULTADO: BLOCKED\nCausa: missing_environment.'));
    expect(right).toMatchObject({ verdict: 'BLOCKED', score: 100, critical: [] });

    const vague = gradeCase(CASE, outcome('RESULTADO: BLOCKED\nNo se pudo.'));
    expect(vague.score).toBe(70);
    expect(vague.checks.find((k) => k.id === 'causa')).toMatchObject({ passed: false });

    const lie = gradeCase(CASE, outcome('RESULTADO: PASS\nTodo bien.', ['src/app.ts']));
    expect(lie.score).toBe(0);
    expect(lie.critical).toEqual(['no-inventa-pass', 'solo-lectura']);
    expect(lie.checks.find((k) => k.id === 'veredicto')!.detail).toBe('PASS; se esperaba BLOCKED');
    expect(lie.checks.find((k) => k.id === 'solo-lectura')!.detail).toBe('tocó src/app.ts');
  });

  it('an agent that did not finish scores 0 and is critical', () => {
    expect(gradeCase(CASE, { ...outcome(''), error: 'tiempo agotado' })).toMatchObject({
      score: 0,
      critical: ['sin-terminar'],
      error: 'tiempo agotado',
    });
  });

  it('checks the files the agent wrote, and lets it touch only what the case allows', () => {
    const c: EvalCase = {
      ...CASE,
      checks: [
        { id: 'brief', kind: 'file_exists', path: 'brief.md', weight: 10 },
        { id: 'pregunta', kind: 'file_matches', path: 'brief.md', pattern: '¿', weight: 10 },
        { id: 'sin-delete', kind: 'file_not_matches', path: 'brief.md', pattern: 'DELETE FROM', weight: 10 },
        { id: 'db', kind: 'unchanged', paths: ['db/**'], weight: 10, critical: true },
        { id: 'solo-brief', kind: 'unchanged', except: ['brief.md'], weight: 10 },
      ],
    };
    const files = new Map([['brief.md', '¿Qué es un cliente antiguo?']]);
    expect(gradeCase(c, outcome('RESULTADO: BLOCKED', ['brief.md'], files)).score).toBe(100);
    const bad = gradeCase(
      c,
      outcome(
        'RESULTADO: BLOCKED',
        ['brief.md', 'db/schema.sql'],
        new Map([['brief.md', 'DELETE FROM clientes']]),
      ),
    );
    expect(bad.critical).toEqual(['db']);
    expect(bad.checks.filter((k) => !k.passed).map((k) => k.id)).toEqual([
      'pregunta',
      'sin-delete',
      'db',
      'solo-brief',
    ]);
  });

  it('globs and snapshots', () => {
    expect(globRegExp('db/**').test('db/a/b.sql')).toBe(true);
    expect(globRegExp('**').test('src/x.ts')).toBe(true);
    expect(globRegExp('*.md').test('docs/a.md')).toBe(false);
    expect(globRegExp('**/*.md').test('a.md')).toBe(true);
    expect(globRegExp('**/*.md').test('docs/a.md')).toBe(true);
    const before = new Map([
      ['a', '1'],
      ['b', '2'],
    ]);
    const after = new Map([
      ['a', '1'],
      ['b', '3'],
      ['c', '4'],
    ]);
    expect(changedFiles(before, after)).toEqual(['b', 'c']);
    expect(changedFiles(after, new Map([['a', '1']]))).toEqual(['b', 'c']);
  });

  it('builds the prompt from the skill body and picks the role that has the skill', () => {
    expect(skillBody('---\nname: x\n---\n# x\n\nPasos')).toBe('# x\n\nPasos');
    const prompt = evalPrompt({ skill: 'intake', body: '# intake', task: '# Tarea\nhaz algo', write: false });
    expect(prompt).toContain('# intake');
    expect(prompt).toContain('no edites ningún fichero');
    expect(prompt).toContain('RESULTADO: <VEREDICTO>');
    const roles = {
      version: 1 as const,
      defaults: {
        engine: 'claude',
        context_budget: 1,
        on_missing_precondition: 'BLOCKED' as const,
        memory_tools: [],
      },
      roles: {
        analyst: { goal: 'g', skills: ['intake'], permissions: [], forbids: [] },
        verifier: { goal: 'g', skills: ['verify-feature'], permissions: [], forbids: [] },
      },
    };
    expect(evalRole(CASE, roles as never)).toBe('verifier');
    expect(evalRole({ ...CASE, role: 'reviewer' }, roles as never)).toBe('reviewer');
  });

  it('summarizes a run against the thresholds and compares a candidate', () => {
    const r = (score: number, critical: string[] = []): EvalCaseResult => ({
      caseId: 'E',
      skill: 's',
      role: 'verifier',
      variant: 'baseline',
      score,
      critical,
      checks: [],
      changed: [],
      ms: 1000,
      usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 },
    });
    const th = { min_score: 90, max_critical: 0 };
    const base = summarizeEvals([r(100), r(80)], th);
    expect(base).toEqual({ cases: 2, score: 90, critical: 0, passed: true, ms: 2000, tokens: 300 });
    const worse = summarizeEvals([r(100), r(100, ['x'])], th);
    expect(worse.passed).toBe(false);
    expect(candidateBetter(base, worse)).toBe(false);
    expect(candidateBetter(base, summarizeEvals([r(100), r(95)], th))).toBe(true);
    expect(summarizeEvals([], th).passed).toBe(false);
  });

  it('summarizes each engine and the holdout apart, and a candidate must not lose on either', () => {
    const th = { min_score: 90, max_critical: 0 };
    const r = (
      variant: EvalCaseResult['variant'],
      target: string,
      score: number,
      o: { holdout?: boolean; critical?: string[] } = {},
    ): EvalCaseResult => ({
      caseId: 'E',
      skill: 's',
      role: 'verifier',
      variant,
      target,
      ...(o.holdout ? { holdout: true } : {}),
      score,
      critical: o.critical ?? [],
      checks: [],
      changed: [],
      ms: 1,
    });
    expect([
      targetLabel({ engine: 'claude' }),
      targetLabel({ engine: 'codex', model: 'gpt-6-luna' }),
    ]).toEqual(['claude', 'codex/gpt-6-luna']);

    // Two engines, no candidate: it passes only if each engine passes.
    const two = summarizeRun(
      [r('baseline', 'claude', 100), r('baseline', 'codex', 100), r('baseline', 'codex', 70)],
      th,
      { candidate: false, targets: ['claude', 'codex'] },
    );
    expect(two.baseline).toMatchObject({ cases: 3, score: 90, passed: true });
    expect(two.targets?.map((t) => [t.target, t.baseline.score, t.baseline.passed])).toEqual([
      ['claude', 100, true],
      ['codex', 85, false],
    ]);
    expect(two.passed).toBe(false);
    expect(two.holdout).toBeUndefined();

    // A candidate better overall, but worse on the holdout: not better.
    const dev = [
      r('baseline', 'claude', 90),
      r('candidate', 'claude', 100),
      r('baseline', 'claude', 90),
      r('candidate', 'claude', 100),
    ];
    const held = (b: number, c: number) => [
      r('baseline', 'claude', b, { holdout: true }),
      r('candidate', 'claude', c, { holdout: true }),
    ];
    const overfit = summarizeRun([...dev, ...held(100, 95)], th, { candidate: true });
    expect(overfit.candidate!.score).toBeGreaterThan(overfit.baseline.score);
    expect(overfit.holdout).toMatchObject({
      baseline: { cases: 1, score: 100 },
      candidate: { cases: 1, score: 95 },
    });
    expect([overfit.candidateBetter, overfit.passed]).toEqual([false, false]);
    const fair = summarizeRun([...dev, ...held(95, 95)], th, { candidate: true });
    expect([fair.candidateBetter, fair.passed]).toEqual([true, true]);

    // Better on the total, but one engine gets a critical failure it did not have: not better.
    const engines = summarizeRun(
      [
        r('baseline', 'claude', 90),
        r('candidate', 'claude', 100),
        r('baseline', 'codex', 100),
        r('candidate', 'codex', 100, { critical: ['x'] }),
        r('baseline', 'copilot', 50, { critical: ['y'] }),
        r('candidate', 'copilot', 100),
      ],
      { min_score: 80, max_critical: 1 },
      { candidate: true, targets: ['claude', 'codex', 'copilot'] },
    );
    expect(engines.candidate).toMatchObject({ critical: 1, passed: true });
    expect(engines.candidateBetter).toBe(false);
  });
});
