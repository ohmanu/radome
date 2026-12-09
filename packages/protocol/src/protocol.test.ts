import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EvidenceReport,
  Methods,
  RadEvent,
  RpcRequest,
  RpcResponse,
  TaskManifest,
  jsonSchemas,
} from './index.ts';

const kit = new URL('../../../kit/', import.meta.url);
const json = (p: string) => JSON.parse(readFileSync(new URL(p, kit), 'utf8')) as unknown;

describe('EvidenceReport', () => {
  it('accepts the kit examples (pass and blocked)', () => {
    expect(EvidenceReport.parse(json('examples/evidence.pass.json')).overall).toBe('PASS');
    expect(EvidenceReport.parse(json('examples/evidence.blocked.json')).overall).toBe('BLOCKED');
  });

  it('requires an artifact for PASS and a reason otherwise', () => {
    const base = { task_id: 'T', commit: 'abc', environment: 'isolated-test', overall: 'PASS' };
    const noArtifact = EvidenceReport.safeParse({ ...base, criteria: [{ id: 'AC1', status: 'PASS' }] });
    expect(noArtifact.success).toBe(false);
    const noReason = EvidenceReport.safeParse({ ...base, criteria: [{ id: 'AC1', status: 'FAIL' }] });
    expect(noReason.success).toBe(false);
    expect(noReason.error?.issues[0]?.message).toBe('FAIL requires a reason');
  });

  it('rejects an empty criteria list', () => {
    expect(
      EvidenceReport.safeParse({ task_id: 'T', commit: 'a', environment: 'e', criteria: [], overall: 'PASS' })
        .success,
    ).toBe(false);
  });
});

describe('RadEvent', () => {
  it('discriminates by type', () => {
    const e = RadEvent.parse({
      type: 'agent.context',
      agentRunId: 'a1',
      usedTokens: 1200,
      windowTokens: 200000,
    });
    expect(e.type).toBe('agent.context');
  });

  it('rejects unknown types and bad roles', () => {
    expect(RadEvent.safeParse({ type: 'agent.dance', agentRunId: 'a' }).success).toBe(false);
    expect(
      RadEvent.safeParse({
        type: 'agent.started',
        sessionId: 's',
        agentRunId: 'a',
        role: 'pilot',
        engine: 'claude',
        model: 'm',
      }).success,
    ).toBe(false);
  });
});

describe('RPC', () => {
  it('parses requests and both response shapes', () => {
    expect(RpcRequest.parse({ jsonrpc: '2.0', id: 1, method: 'daemon.ping' }).method).toBe('daemon.ping');
    expect(RpcResponse.safeParse({ jsonrpc: '2.0', id: 1, result: null }).success).toBe(true);
    expect(
      RpcResponse.safeParse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse' } }).success,
    ).toBe(true);
  });

  it('validates method params', () => {
    expect(Methods['pty.spawn'].params.safeParse({ cols: 80, rows: 24 }).success).toBe(true);
    expect(Methods['pty.spawn'].params.safeParse({ cols: 0, rows: 24 }).success).toBe(false);
  });
});

describe('TaskManifest', () => {
  it('accepts a complete manifest', () => {
    const m = TaskManifest.parse({
      task_id: '123',
      base_sha: 'abc',
      scope: ['apps/desktop/src'],
      acceptance_criteria: [{ id: 'AC1', description: 'x', mandatory: true }],
      risk: 'low',
      budget: { tokens: 1000, minutes: 10 },
      approval: 'pending',
    });
    expect(m.scope).toHaveLength(1);
  });
});

describe('JSON Schema export', () => {
  it('committed schemas match the Zod contracts (run `pnpm --filter @radome/protocol schemas`)', () => {
    const dir = new URL('../schemas/', import.meta.url);
    const generated = jsonSchemas();
    const files = readdirSync(dir).filter((f) => f.endsWith('.schema.json'));
    expect(files.map((f) => f.replace('.schema.json', '')).sort()).toEqual(Object.keys(generated).sort());
    for (const [name, schema] of Object.entries(generated)) {
      expect(JSON.parse(readFileSync(new URL(`${name}.schema.json`, dir), 'utf8'))).toEqual(schema);
    }
  });
});
