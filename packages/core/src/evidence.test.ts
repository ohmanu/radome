import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evidenceVerdict, validateEvidence } from './evidence.ts';

const load = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../../kit/examples/${name}`, import.meta.url), 'utf8')) as Record<
    string,
    unknown
  > & {
    criteria: Record<string, unknown>[];
  };
const check = { sha: 'example-sha', required: ['AC1', 'AC2'] };

describe('validateEvidence (parity with kit/tests/test_evidence.py)', () => {
  it('passes the pass example', () => {
    expect(validateEvidence(load('evidence.pass.json'), check)).toEqual([]);
    expect(evidenceVerdict(load('evidence.pass.json'), check).status).toBe('PASS');
  });

  it('blocks the blocked example', () => {
    expect(validateEvidence(load('evidence.blocked.json'), check)).toEqual([
      'overall must be PASS',
      'AC2: not PASS',
      'AC2: missing artifact reference',
    ]);
  });

  it('blocks a stale SHA', () => {
    expect(validateEvidence(load('evidence.pass.json'), { ...check, sha: 'new-sha' })).toEqual([
      'SHA mismatch',
    ]);
  });

  it('blocks a missing required criterion', () => {
    expect(validateEvidence(load('evidence.pass.json'), { sha: 'example-sha', required: ['AC3'] })).toEqual([
      'missing criterion AC3',
    ]);
  });

  it('blocks duplicate criterion ids', () => {
    const x = load('evidence.pass.json');
    x.criteria.push(x.criteria[0] as Record<string, unknown>);
    expect(validateEvidence(x, check)).toEqual(['missing or duplicate criterion id']);
  });

  it('blocks a missing artifact', () => {
    const x = load('evidence.pass.json');
    delete x.criteria[0]?.['artifact'];
    expect(validateEvidence(x, { sha: 'example-sha', required: ['AC1'] })).toEqual([
      'AC1: missing artifact reference',
    ]);
  });
});

describe('validateEvidence edge cases', () => {
  it('rejects non-objects', () => {
    expect(validateEvidence(null, check)).toEqual(['report must be an object']);
    expect(validateEvidence([1], check)).toEqual(['report must be an object']);
  });

  it('reports every structural problem at once', () => {
    expect(
      validateEvidence({ commit: 'x', environment: 'prod', overall: 'FAIL', criteria: [] }, check),
    ).toEqual([
      'missing task_id',
      'SHA mismatch',
      'invalid environment',
      'overall must be PASS',
      'missing criteria',
    ]);
  });

  it('flags invalid criterion rows and honours a custom environment', () => {
    const x = {
      task_id: 'T',
      commit: 's',
      environment: 'ci',
      overall: 'PASS',
      criteria: ['nope', { id: '', status: 'PASS' }],
    };
    expect(validateEvidence(x, { sha: 's', required: [], environment: 'ci' })).toEqual([
      'invalid criterion',
      'missing or duplicate criterion id',
    ]);
  });
});
