import { describe, expect, it } from 'vitest';
import {
  buildEvidence,
  checkResult,
  dirtyOutsideTasks,
  planVerification,
  repeatsOnFailure,
  setupCommands,
} from './verify.ts';
import { validateEvidence } from './evidence.ts';

const nodeTs = {
  install: 'pnpm install',
  build: 'pnpm build',
  lint: 'pnpm lint',
  typecheck: 'pnpm typecheck',
  test: 'pnpm test',
};

const ac = (id: string, mandatory: boolean, verify?: string) => ({
  id,
  description: id,
  mandatory,
  ...(verify ? { verify } : {}),
});

describe('planVerification (RF-M3-06)', () => {
  it('maps each gate to the best stack command: typecheck before build', () => {
    expect(
      planVerification({ gates: ['compile', 'lint', 'tests'], commands: { 'node-ts': nodeTs } }),
    ).toEqual([
      { id: 'gate:compile', source: 'gate', mandatory: true, command: 'pnpm typecheck' },
      { id: 'gate:lint', source: 'gate', mandatory: true, command: 'pnpm lint' },
      { id: 'gate:tests', source: 'gate', mandatory: true, command: 'pnpm test' },
    ]);
  });

  it('runs a gate once per stack that can prove it, and blocks one no stack can', () => {
    const plan = planVerification({
      gates: ['tests', 'security'],
      commands: { api: { test: 'uv run pytest -q' }, web: { test: 'pnpm vitest run' } },
    });
    expect(plan.map((p) => [p.id, p.command ?? p.skip])).toEqual([
      ['gate:tests:api', 'uv run pytest -q'],
      ['gate:tests:web', 'pnpm vitest run'],
      ['gate:security', 'ningún perfil de stack (api, web) tiene un comando para security'],
    ]);
  });

  it('runs criteria commands only from an approved manifest', () => {
    const criteria = [
      ac('AC1', true, 'pnpm vitest run -t AC1'),
      ac('AC2', true),
      ac('AC3', false, 'echo ok'),
    ];
    const approved = planVerification({
      gates: [],
      commands: {},
      manifest: { approval: 'approved', acceptance_criteria: criteria },
    });
    expect(approved).toEqual([
      { id: 'AC1', source: 'criterion', mandatory: true, command: 'pnpm vitest run -t AC1' },
      {
        id: 'AC2',
        source: 'criterion',
        mandatory: true,
        skip: 'el manifiesto no dice cómo verificarlo (verify)',
      },
      { id: 'AC3', source: 'criterion', mandatory: false, command: 'echo ok' },
    ]);
    const pending = planVerification({
      gates: [],
      commands: {},
      manifest: { approval: 'pending', acceptance_criteria: criteria },
    });
    expect(pending.every((p) => p.command === undefined)).toBe(true);
    expect(pending[0]!.skip).toBe('el manifiesto está pending: su comando no se ejecuta');
  });
});

describe('repeated runs', () => {
  const tests = { id: 'gate:tests', source: 'gate' as const, mandatory: true, command: 'pnpm test' };
  const failed = { code: 1, log: 'runs/x/gate_tests.log', ms: 5 };

  it('repeats a failed test or e2e gate once, and nothing else', () => {
    expect(repeatsOnFailure(tests, failed)).toBe(true);
    expect(repeatsOnFailure({ ...tests, id: 'gate:runtime' }, failed)).toBe(true);
    expect(repeatsOnFailure({ ...tests, id: 'gate:tests:node-ts' }, failed)).toBe(true);
    expect(repeatsOnFailure({ ...tests, id: 'gate:lint' }, failed)).toBe(false);
    expect(repeatsOnFailure({ ...tests, id: 'AC1', source: 'criterion' }, failed)).toBe(false);
    expect(repeatsOnFailure(tests, { ...failed, code: 0 })).toBe(false);
    expect(repeatsOnFailure(tests, { ...failed, code: 124 })).toBe(false);
    expect(repeatsOnFailure(tests, { ...failed, code: 127 })).toBe(false);
  });

  it('a repeat that passes is a pass that says it is intermittent, in the evidence too', () => {
    const c = checkResult(tests, { code: 0, log: 'runs/x/gate_tests.repeat.log', ms: 5 }, failed);
    expect(c).toMatchObject({ status: 'PASS', artifact: 'runs/x/gate_tests.repeat.log' });
    expect(c.reason).toBe(
      'intermitente: falló con código 1 y pasó al repetirlo (log del fallo: runs/x/gate_tests.log)',
    );
    const e = buildEvidence({ taskId: '5', sha: 'abc', environment: 'isolated-test', checks: [c] });
    expect(e.overall).toBe('PASS');
    expect(e.criteria[0]).toMatchObject({ status: 'PASS', reason: c.reason });
    expect(checkResult(tests, { code: 0, log: 'l', ms: 5 }).reason).toBeUndefined();
  });
});

describe('checkResult', () => {
  const p = { id: 'gate:tests', source: 'gate' as const, mandatory: true, command: 'pnpm test' };
  it('turns exit codes into gate statuses', () => {
    expect(checkResult(p, { code: 0, log: 'l', ms: 5 })).toMatchObject({
      status: 'PASS',
      artifact: 'l',
      ms: 5,
    });
    expect(checkResult(p, { code: 1, log: 'l', ms: 5 })).toMatchObject({
      status: 'FAIL',
      reason: 'salió con código 1',
    });
    expect(checkResult(p, { code: 124, log: 'l', ms: 5, timeoutMs: 900_000 })).toMatchObject({
      status: 'BLOCKED',
      reason: 'no terminó en 15 min',
    });
    expect(checkResult(p, { code: 127, log: 'l', ms: 5 })).toMatchObject({ status: 'BLOCKED' });
    expect(checkResult({ id: p.id, source: p.source, mandatory: true, skip: 'no' })).toEqual({
      id: 'gate:tests',
      source: 'gate',
      mandatory: true,
      status: 'BLOCKED',
      reason: 'no',
    });
  });
});

describe('buildEvidence', () => {
  const sha = 'a'.repeat(40);
  const pass = (id: string, mandatory = true) =>
    ({ id, source: 'criterion', mandatory, command: 'x', status: 'PASS', artifact: `${id}.log` }) as const;

  it('writes a report the evidence gate accepts when everything passes', () => {
    const report = buildEvidence({
      taskId: '7',
      sha,
      environment: 'isolated-test',
      checks: [
        pass('gate:tests'),
        pass('AC1'),
        // An optional criterion that could not run is not reported.
        { id: 'AC2', source: 'criterion', mandatory: false, status: 'BLOCKED', reason: 'sin verify' },
      ],
    });
    expect(report.overall).toBe('PASS');
    expect(report.criteria.map((c) => c.id)).toEqual(['gate:tests', 'AC1']);
    expect(validateEvidence(report, { sha, required: ['AC1'] })).toEqual([]);
  });

  it('fails on any failure, blocks on anything unproven', () => {
    const blocked = {
      id: 'AC2',
      source: 'criterion',
      mandatory: true,
      status: 'BLOCKED',
      reason: 'r',
    } as const;
    const fail = { ...pass('gate:lint'), status: 'FAIL', reason: 'código 1' } as const;
    const base = { taskId: '7', sha, environment: 'isolated-test' };
    expect(buildEvidence({ ...base, checks: [pass('AC1'), blocked] }).overall).toBe('BLOCKED');
    expect(buildEvidence({ ...base, checks: [fail, blocked] }).overall).toBe('FAIL');
    const empty = buildEvidence({ ...base, checks: [] });
    expect(empty.overall).toBe('BLOCKED');
    expect(validateEvidence(empty, { sha, required: [] })).toContain('overall must be PASS');
  });
});

describe('dirtyOutsideTasks', () => {
  it('ignores what the runner and the agents write under .radome/tasks/', () => {
    const z = (...l: string[]) => l.join('\0') + '\0';
    expect(dirtyOutsideTasks(z('?? .radome/tasks/7/evidence.json', '?? .radome/tasks/'))).toEqual([]);
    expect(dirtyOutsideTasks(z(' M src/a.ts', '?? .radome/tasks/7/review.md'))).toEqual(['src/a.ts']);
    expect(dirtyOutsideTasks('')).toEqual([]);
  });
});

describe('setupCommands', () => {
  it('prepares the checkout with each stack install, before the gates', () => {
    expect(
      setupCommands({
        'node-ts': { install: 'pnpm install', test: 'pnpm test' },
        python: { install: '  ', test: 'pytest' },
        go: { test: 'go test ./...' },
      }),
    ).toEqual([{ id: 'setup:node-ts', command: 'pnpm install' }]);
  });
});
