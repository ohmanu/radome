import type { MemoryHit } from '@radome/protocol';
import { describe, expect, it, vi } from 'vitest';
import { callTool, handle, parseArgs, type Backend, type ServerContext } from './server.ts';

const hit: MemoryHit = {
  ref: 'docs/auth.md#token',
  path: 'docs/auth.md',
  anchor: 'token',
  title: 'Token',
  heading: 'docs/auth.md › Autenticación › Token',
  kind: 'doc',
  summary: 'El cliente envía el token en daemon.hello.',
  tokens: 1234,
  score: 0.03,
};

function ctx(
  answers: Record<string, unknown>,
  tools: ServerContext['tools'] = ['search', 'read_section', 'related', 'recall'],
) {
  const calls: [string, unknown][] = [];
  const backend = vi.fn(async (method: string, params: unknown) => {
    calls.push([method, params]);
    const a = answers[method];
    if (a instanceof Error) throw a;
    return a;
  }) as unknown as Backend;
  return {
    c: { backend, tools, agentRunId: 'analyst-1', sessionId: 's-1', dir: 'C:/p' } satisfies ServerContext,
    calls,
  };
}

const call = (c: ServerContext, name: string, args: object, id = 1) =>
  handle(c, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) as Promise<{
    result: { content: { text: string }[]; isError?: boolean };
  }>;

describe('MCP handshake', () => {
  it('negotiates the version, lists only the role tools and ignores notifications', async () => {
    const { c } = ctx({});
    const init = (await handle(c, {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    })) as {
      result: { protocolVersion: string; serverInfo: { name: string }; capabilities: object };
    };
    expect(init.result).toMatchObject({
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'radome-memory' },
      capabilities: { tools: {} },
    });
    const odd = (await handle(c, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '1999-01-01' },
    })) as {
      result: { protocolVersion: string };
    };
    expect(odd.result.protocolVersion).toBe('2025-11-25');
    const list = (await handle(c, { jsonrpc: '2.0', id: 2, method: 'tools/list' })) as {
      result: { tools: { name: string }[] };
    };
    expect(list.result.tools.map((t) => t.name)).toEqual(['search', 'read_section', 'related', 'recall']);
    expect(await handle(c, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined();
    expect(await handle(c, { jsonrpc: '2.0', id: 3, method: 'ping' })).toEqual({
      jsonrpc: '2.0',
      id: 3,
      result: {},
    });
    expect(await handle(c, { jsonrpc: '2.0', id: 4, method: 'sampling/create' })).toMatchObject({
      error: { code: -32601 },
    });
  });
});

describe('tools', () => {
  it('search: compact hits with their cost, scoped to the agent', async () => {
    const { c, calls } = ctx({
      'memory.search': { hits: [hit], mode: 'hybrid', tokens: 40, cut: 2, budgetLeft: 18_000, ms: 3 },
    });
    const r = await call(c, 'search', { query: 'token', kind: 'doc', k: 3 });
    expect(r.result.content[0]!.text).toBe(
      [
        '1 secciones · ~40 t · búsqueda híbrida · presupuesto de memoria restante ~18.000 t',
        '1. docs/auth.md#token (~1.234 t)',
        '   Autenticación › Token: El cliente envía el token en daemon.hello.',
        '(2 resultados más no caben en el presupuesto)',
        'Lee la que necesites con read_section.',
      ].join('\n'),
    );
    expect(calls[0]).toEqual([
      'memory.search',
      {
        dir: 'C:/p',
        sessionId: 's-1',
        agentRunId: 'analyst-1',
        tools: c.tools,
        query: 'token',
        k: 3,
        kind: 'doc',
      },
    ]);
  });

  it('search: says when there is nothing, or when the budget is spent', async () => {
    const empty = ctx({ 'memory.search': { hits: [], mode: 'lexical', tokens: 0, cut: 0, ms: 1 } });
    expect((await call(empty.c, 'search', { query: 'k8s' })).result.content[0]!.text).toContain(
      'Sin resultados para «k8s»',
    );
    const spent = ctx({
      'memory.search': { hits: [], mode: 'lexical', tokens: 0, cut: 0, budgetLeft: 0, ms: 1 },
    });
    expect((await call(spent.c, 'search', { query: 'x' })).result.content[0]!.text).toContain(
      'agotado tu presupuesto',
    );
  });

  it('read_section, related and recall', async () => {
    const { c } = ctx({
      'memory.read': {
        section: { ...hit, body: '## Token\n\ntexto', startLine: 5, endLine: 9, truncated: false },
        budgetLeft: 100,
      },
      'memory.related': { hits: [hit], tokens: 20 },
      'memory.recall': {
        facts: [
          {
            id: 'f-1',
            scope: 'project',
            text: 'Puerto 47400',
            evidence: 'ws-server.ts',
            agentRunId: 'analyst-1',
            sha: 'abc',
            createdAt: '2026-12-09T10:00:00Z',
          },
        ],
        tokens: 10,
      },
    });
    expect((await call(c, 'read_section', { ref: 'docs/auth.md#token' })).result.content[0]!.text).toBe(
      'docs/auth.md#token · líneas 5-9 · ~1.234 t · presupuesto de memoria restante ~100 t\ndocs/auth.md › Autenticación › Token\n\n## Token\n\ntexto',
    );
    expect((await call(c, 'related', { ref: 'docs/auth.md' })).result.content[0]!.text).toContain(
      'Relacionadas con docs/auth.md:',
    );
    expect((await call(c, 'recall', {})).result.content[0]!.text).toBe(
      '- [f-1] Puerto 47400 (evidencia: ws-server.ts) — proyecto · analyst-1 · abc · 2026-12-09',
    );
  });

  it('remember only for roles that may, and errors come back as tool errors', async () => {
    const { c } = ctx({
      'memory.remember': {
        id: 'f-3',
        scope: 'session',
        text: 'x',
        createdAt: '2026-12-09T00:00:00Z',
        expiresAt: '2027-01-08T00:00:00Z',
      },
    });
    const denied = await call(c, 'remember', { fact: 'x' });
    expect(denied.result).toMatchObject({
      isError: true,
      content: [{ text: 'la herramienta remember no está permitida para este rol' }],
    });
    const allowed = { ...c, tools: [...c.tools, 'remember' as const] };
    expect((await call(allowed, 'remember', { fact: 'x' })).result.content[0]!.text).toBe(
      'Guardado f-3 en la memoria de la sesión hasta el 2027-01-08.',
    );
    const broken = ctx({ 'memory.read': new Error('no existe la sección a#b') });
    expect((await call(broken.c, 'read_section', { ref: 'a#b' })).result).toMatchObject({
      isError: true,
      content: [{ text: 'no existe la sección a#b' }],
    });
    await expect(callTool(c, 'search', {})).rejects.toThrow('falta query');
  });
});

describe('arguments', () => {
  it('reads the launch arguments and keeps only known tools', () => {
    expect(parseArgs(['--home', 'h', '--agent', 'a-1', '--tools', 'search,nope,recall'])).toEqual({
      home: 'h',
      agent: 'a-1',
      tools: ['search', 'recall'],
    });
    expect(parseArgs([]).tools).toHaveLength(5);
    expect(parseArgs(['--agent', 'a-1', '--credential', 'c']).credential).toBe('c');
  });
});
