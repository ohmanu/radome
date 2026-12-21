import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { FakeEngine } from './fake.ts';
import { ADAPTERS, detectEngines, launchCommand, locate, which, type FsLike } from './launch.ts';
import { processLauncher } from './runner.ts';
import { shellCommand } from './codex.ts';
import { shortTarget, type RunRequest, type Signal } from './types.ts';

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const req = (o: Partial<RunRequest> = {}): RunRequest => ({
  prompt: 'Lee package.json',
  cwd: 'C:\\work\\demo',
  write: false,
  usageFile: 'U:/usage.json',
  ...o,
});

/** Feed a whole JSONL fixture through an adapter's parser. */
function parse(
  engine: 'claude' | 'codex' | 'copilot',
  jsonl: string,
  o: { code?: number; files?: Record<string, string> } = {},
) {
  const r = req();
  const p = ADAPTERS[engine].parser(r);
  const out: Signal[] = [];
  for (const l of jsonl.split('\n').filter((x) => x.trim())) out.push(...p.line(JSON.parse(l)));
  out.push(...p.end(o.code ?? 0, 'boom\n', (f) => o.files?.[f]));
  return out;
}

describe('contract: Claude Code 2.1.330', () => {
  const s = parse('claude', fixture('claude-2.1.330.jsonl'));

  it('reports session, model, tool, answer, limits, usage and the real window', () => {
    expect(s[0]).toEqual({
      kind: 'session',
      id: 'cc3b1719-4b9e-4ceb-a2bd-765fdf8d8635',
      model: 'claude-haiku-5-5',
    });
    expect(s).toContainEqual({ kind: 'tool', tool: 'Read', target: 'package.json' });
    expect(s).toContainEqual({ kind: 'text', text: 'demo-fixture' });
    expect(s.filter((x) => x.kind === 'limit')).toEqual([
      { kind: 'limit', window: '5h', utilization: 0.39, resetsAt: '2026-12-09T13:20:00.000Z' },
      { kind: 'limit', window: '7d', utilization: 0.49, resetsAt: expect.any(String) },
    ]);
    expect(s).toContainEqual({
      kind: 'usage',
      usage: { input: 4, output: 97, cacheRead: 67726, cacheWrite: 12111 },
    });
    const ctx = s.filter((x) => x.kind === 'context');
    expect(ctx.at(0)).toMatchObject({ estimated: true });
    expect(ctx.at(-1)).toEqual({ kind: 'context', used: 40001, window: 1_000_000, estimated: false });
    expect(s.at(-1)).toEqual({ kind: 'done' });
  });

  it('builds read-only or editing arguments, with model and resume', () => {
    expect(ADAPTERS.claude.args(req())).toEqual(
      expect.arrayContaining(['-p', '--permission-mode', 'default']),
    );
    expect(ADAPTERS.claude.args(req())).not.toContain('Lee package.json'); // it goes on stdin
    const a = ADAPTERS.claude.args(req({ write: true, model: 'opus', resume: 'cs-1' }));
    expect(a.join(' ')).toContain('--permission-mode acceptEdits --model opus --resume cs-1');
  });

  it('reports errors from the result, the exit code or stderr', () => {
    expect(parse('claude', '{"type":"result","subtype":"error_max_turns","is_error":true}').at(-1)).toEqual({
      kind: 'error',
      message: 'error_max_turns',
    });
    expect(parse('claude', '', { code: 1 })).toEqual([{ kind: 'error', message: 'boom' }]);
    expect(parse('claude', '{"type":"system","subtype":"hook"}\n{"type":"other"}')).toEqual([
      { kind: 'done' },
    ]);
  });

  it('reads the auth status', () => {
    const p = ADAPTERS.claude.auth!;
    expect(p.parse('{"loggedIn":true,"authMethod":"claude.ai"}', 0)).toEqual({
      auth: 'ok',
      authDetail: 'claude.ai',
    });
    expect(p.parse('{"loggedIn":false}', 1)).toEqual({ auth: 'none', authDetail: 'sin sesión' });
    expect(p.parse('weird', 1).auth).toBe('unknown');
  });
});

describe('contract: Copilot CLI 1.0.105', () => {
  const files = { 'U:/usage.json': fixture('copilot-1.0.105.usage.json') };

  it('reports tool, answer, session, usage with premium requests and an estimated window', () => {
    const s = parse('copilot', fixture('copilot-1.0.105.jsonl'), { files });
    expect(s).toContainEqual({ kind: 'tool', tool: 'view', target: 'package.json' });
    expect(s).toContainEqual({ kind: 'text', text: 'demo-fixture' });
    expect(s).toContainEqual({
      kind: 'session',
      id: '1398b0dd-17f6-489d-a1ab-b9a95ad10245',
      model: 'gpt-6-luna',
    });
    expect(s).toContainEqual({
      kind: 'usage',
      usage: { input: 3, output: 5, cacheRead: 8671, cacheWrite: 4597, premiumRequests: 1 },
    });
    expect(s).toContainEqual({ kind: 'context', used: 13276, window: 200_000, estimated: true });
    expect(s.at(-1)).toEqual({ kind: 'done' });
  });

  it('fails on error events, a bad exit or a missing usage file', () => {
    expect(parse('copilot', '{"type":"session.error","data":{"message":"quota"}}').at(-1)).toEqual({
      kind: 'error',
      message: 'quota',
    });
    expect(parse('copilot', '', { code: 2, files: { 'U:/usage.json': '{bad' } })).toEqual([
      { kind: 'error', message: 'boom' },
    ]);
    expect(parse('copilot', '{"type":"assistant.message","data":{"content":""}}')).toEqual([
      { kind: 'done' },
    ]);
  });

  it('denies shell always and write unless allowed', () => {
    const ro = ADAPTERS.copilot.args(req()).join(' ');
    expect(ro).toContain('--deny-tool shell --deny-tool write');
    expect(ro).toContain('--usage-output-file U:/usage.json');
    expect(ADAPTERS.copilot.args(req({ write: true, model: 'm', resume: 'r' })).join(' ')).toContain(
      '--allow-tool write --model m --resume r',
    );
  });
});

describe('contract: Codex CLI 0.175.0', () => {
  it('reports thread, command, answer and usage', () => {
    const s = parse('codex', fixture('codex-0.175.0.jsonl'));
    expect(s[0]).toEqual({ kind: 'session', id: '01a25a63-7f3a-7873-919a-4273e8b6089f' });
    expect(s).toContainEqual({
      kind: 'tool',
      tool: 'shell',
      target: '(Get-Content -Raw -LiteralPath package.json | ConvertFrom-Json).name',
    });
    expect(s).toContainEqual({ kind: 'text', text: 'demo-fixture' });
    expect(s).toContainEqual({
      kind: 'usage',
      usage: { input: 7133, output: 58, cacheRead: 24576, cacheWrite: 0 },
    });
    expect(s).toContainEqual({ kind: 'context', used: 31767, window: 272_000, estimated: true });
    expect(s.at(-1)).toEqual({ kind: 'done' });
  });

  it('a turn that adds up past the window reports its usage, not a context', () => {
    // A long turn: its input adds up every model call, 1.2 M against a 272k window.
    const big = JSON.stringify({
      type: 'turn.completed',
      usage: { input_tokens: 1_200_000, cached_input_tokens: 1_000_000, output_tokens: 14_000 },
    });
    const s = parse('codex', big);
    expect(s).toContainEqual({
      kind: 'usage',
      usage: { input: 200_000, output: 14_000, cacheRead: 1_000_000, cacheWrite: 0 },
    });
    expect(s.some((x) => x.kind === 'context')).toBe(false);
  });

  it('shows the command inside the PowerShell wrapper', () => {
    expect(shellCommand(`"C:\\WINDOWS\\powershell.exe" -Command 'git status'`)).toBe('git status');
    expect(shellCommand('pwsh -Command "ls"')).toBe('ls');
    expect(shellCommand('git log')).toBe('git log');
    expect(shellCommand(undefined)).toBeUndefined();
  });

  it('maps other items and failures', () => {
    const items = [
      '{"type":"item.started","item":{"type":"file_change","changes":[{"path":"C:\\\\work\\\\demo\\\\src\\\\a.ts"}]}}',
      '{"type":"item.started","item":{"type":"mcp_tool_call","server":"radome","tool":"search"}}',
      '{"type":"item.started","item":{"type":"web_search","query":"zod"}}',
      '{"type":"item.started","item":{"type":"reasoning"}}',
      '{"type":"item.completed","item":{"type":"file_change"}}',
      '{"type":"item.completed","item":{"type":"todo_list"}}',
      '{"type":"turn.failed","error":{"message":"usage limit"}}',
    ].join('\n');
    expect(parse('codex', items)).toEqual([
      { kind: 'tool', tool: 'edit', target: 'src\\a.ts' },
      { kind: 'tool', tool: 'radome.search' },
      { kind: 'tool', tool: 'web_search', target: 'zod' },
      { kind: 'thinking' },
      { kind: 'error', message: 'usage limit' },
    ]);
    expect(parse('codex', '{"type":"error","message":"x"}')).toEqual([{ kind: 'error', message: 'x' }]);
    expect(parse('codex', '', { code: 3 })).toEqual([{ kind: 'error', message: 'boom' }]);
    expect(ADAPTERS.codex.args(req({ write: true, model: 'gpt', resume: 't-1' }))).toEqual([
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--sandbox',
      'workspace-write',
      '-m',
      'gpt',
      'resume',
      't-1',
      '-',
    ]);
    expect(ADAPTERS.codex.auth!.parse('Logged in using ChatGPT\n', 0)).toEqual({
      auth: 'ok',
      authDetail: 'Logged in using ChatGPT',
    });
    expect(ADAPTERS.codex.auth!.parse('', 1).auth).toBe('none');
  });
});

describe('radome-memory (MCP)', () => {
  const mcp = {
    name: 'radome-memory',
    command: 'C:\\Program Files\\nodejs\\node.exe',
    args: ['C:\\radome\\mcp\\main.ts', '--agent', 'a-1'],
    tools: ['search', 'read_section'],
  };

  it('Claude gets only that server and only the role tools', () => {
    const a = ADAPTERS.claude.args(req({ mcp }));
    const cfg = JSON.parse(a[a.indexOf('--mcp-config') + 1]!);
    expect(cfg).toEqual({
      mcpServers: { 'radome-memory': { type: 'stdio', command: mcp.command, args: mcp.args } },
    });
    expect(a[a.indexOf('--allowedTools') + 1]).toBe(
      'mcp__radome-memory__search,mcp__radome-memory__read_section',
    );
    // A variadic option must be followed by another option, not by the prompt.
    expect(a[a.indexOf('--allowedTools') + 2]).toBe('--strict-mcp-config');
  });

  it('Copilot adds it to its built-in-free config and allows it', () => {
    const a = ADAPTERS.copilot.args(req({ mcp }));
    const cfg = JSON.parse(a[a.indexOf('--additional-mcp-config') + 1]!);
    expect(cfg.mcpServers['radome-memory']).toEqual({
      type: 'local',
      command: mcp.command,
      args: mcp.args,
      tools: mcp.tools,
    });
    expect(a.join(' ')).toContain('--allow-tool radome-memory');
  });

  it('Codex gets it as config overrides, before resume', () => {
    const a = ADAPTERS.codex.args(req({ mcp, resume: 't-1' }));
    // A JSON string is a valid TOML basic string: backslashes escaped.
    expect(a).toContain('mcp_servers.radome-memory.command="C:\\\\Program Files\\\\nodejs\\\\node.exe"');
    expect(a).toContain('mcp_servers.radome-memory.enabled_tools=["search","read_section"]');
    expect(a).toContain('mcp_servers.radome-memory.default_tools_approval_mode="approve"');
    expect(a.indexOf('-c')).toBeLessThan(a.indexOf('resume'));
  });

  it('nothing changes without it', () => {
    expect(ADAPTERS.claude.args(req())).not.toContain('--mcp-config');
    expect(ADAPTERS.codex.args(req())).not.toContain('-c');
  });
});

describe('detection and launch', () => {
  const fs = (files: Record<string, string>): FsLike => ({
    exists: (p) => p in files,
    read: (p) => files[p],
  });

  it('finds commands on PATH with PATHEXT, then in install folders', () => {
    const env = {
      PATH: 'C:\\a;C:\\b',
      PATHEXT: '.EXE;.CMD',
      USERPROFILE: 'C:\\Users\\u',
      LOCALAPPDATA: 'C:\\L',
    };
    const f = fs({ 'C:\\b\\codex.cmd': '', 'C:\\Users\\u\\.local\\bin\\claude.exe': '' });
    expect(which('codex', env, f)).toBe('C:\\b\\codex.cmd');
    expect(which('copilot', env, f)).toBeUndefined();
    expect(locate(ADAPTERS.claude, env, f)).toBe('C:\\Users\\u\\.local\\bin\\claude.exe');
    expect(locate(ADAPTERS.copilot, env, f)).toBeUndefined();
    expect(which('x', {}, f)).toBeUndefined();
  });

  it('runs .exe directly and unwraps npm shims, never through cmd.exe', () => {
    expect(launchCommand('C:\\x\\claude.exe')).toEqual(['C:\\x\\claude.exe', []]);
    const shim = '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n';
    expect(launchCommand('C:\\npm\\codex.cmd', fs({ 'C:\\npm\\codex.cmd': shim }), 'node.exe')).toEqual([
      'node.exe',
      ['C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'],
    ]);
    expect(() => launchCommand('C:\\npm\\odd.bat', fs({}))).toThrow('cmd.exe');
  });

  it('detects version and session without touching credentials', async () => {
    const env = { PATH: 'C:\\bin', PATHEXT: '.EXE' };
    const f = fs({ 'C:\\bin\\claude.exe': '', 'C:\\bin\\copilot.exe': '' });
    const exec = vi.fn(async (_file: string, args: string[]) =>
      args[0] === '--version'
        ? { code: 0, out: '\n2.1.330 (Claude Code)\n' }
        : { code: 0, out: '{"loggedIn":true}' },
    );
    const engines = await detectEngines(env, exec, f);
    expect(engines.find((e) => e.id === 'claude')).toMatchObject({
      installed: true,
      version: '2.1.330 (Claude Code)',
      auth: 'ok',
      login: ['claude', 'auth', 'login'],
    });
    expect(engines.find((e) => e.id === 'copilot')).toMatchObject({ installed: true, auth: 'unknown' });
    expect(engines.find((e) => e.id === 'codex')).toMatchObject({
      installed: false,
      install: 'npm install -g @openai/codex',
    });
    expect(exec.mock.calls.map((c) => c[1].join(' '))).not.toContain('login status');
  });

  it('shortens tool targets', () => {
    expect(shortTarget('C:\\Work\\Demo\\a.ts', 'C:\\work\\demo\\')).toBe('a.ts');
    expect(shortTarget('C:\\work\\demo', 'C:\\work\\demo')).toBe('.');
    expect(shortTarget('x'.repeat(100), '/')).toHaveLength(78);
    expect(shortTarget(undefined, '/')).toBeUndefined();
  });
});

class FakeChild extends EventEmitter {
  pid: number | undefined = 99;
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  kill = vi.fn();
}

describe('process launcher', () => {
  function launch(engine: 'claude' | 'copilot' = 'claude', pid: number | null = 99) {
    const child = new FakeChild();
    child.pid = pid ?? undefined;
    const spawn = vi.fn((_c: string, _a: string[], _o: unknown) => child as unknown as ChildProcess);
    const kill = vi.fn();
    const signals: Signal[] = [];
    const p = processLauncher({ spawn, kill, fs: { exists: () => false, read: () => undefined } })({
      engine,
      path: 'C:\\bin\\claude.exe',
      request: req(),
      env: { A: '1' },
      onSignal: (s) => signals.push(s),
    });
    return { child, spawn, kill, signals, p };
  }

  it('streams split JSONL lines into signals and ends once', async () => {
    const { child, spawn, signals, p } = launch();
    expect(spawn.mock.calls[0]![0]).toBe('C:\\bin\\claude.exe');
    expect(spawn.mock.calls[0]![2]).toEqual({ cwd: 'C:\\work\\demo', env: { A: '1' }, stdin: true });
    // The prompt goes on stdin, whatever its size: a command line has a limit, stdin has none.
    expect(child.stdin.read()?.toString()).toBe('Lee package.json');
    expect(child.stdin.writableEnded).toBe(true);
    child.stdout.write('banner\n{"type":"system","subtype":"init","session_id":"s","mod');
    child.stdout.write('el":"m"}\n{"type":"result","subtype":"success","usage":{}}');
    child.stderr.write('warn');
    await new Promise((r) => setImmediate(r));
    child.emit('close', 0);
    await p.finished;
    expect(signals.map((s) => s.kind)).toEqual(['session', 'thinking', 'usage', 'done']);
    p.stop();
  });

  it('reports spawn errors once and stops without a final signal', async () => {
    const a = launch();
    a.child.emit('error', new Error('ENOENT'));
    a.child.emit('close', 1);
    await a.p.finished;
    expect(a.signals).toEqual([{ kind: 'error', message: 'ENOENT' }]);

    const b = launch();
    b.p.stop();
    b.p.stop();
    expect(b.kill).toHaveBeenCalledWith(99);
    b.child.emit('close', 1);
    await b.p.finished;
    expect(b.signals).toEqual([]);

    const c = launch('copilot', null);
    c.p.stop();
    expect(c.child.kill).toHaveBeenCalled();
  });

  it('fake engine plays scripted signals', async () => {
    const f = new FakeEngine();
    expect(() => f.last).toThrow();
    const seen: Signal[] = [];
    const run = f.launcher({
      engine: 'claude',
      path: 'x',
      request: req(),
      env: {},
      onSignal: (s) => seen.push(s),
    });
    f.last.play({ kind: 'thinking' }, { kind: 'done' }, { kind: 'thinking' });
    await run.finished;
    expect(seen).toEqual([{ kind: 'thinking' }, { kind: 'done' }]);
    const r2 = f.launcher({
      engine: 'claude',
      path: 'x',
      request: req(),
      env: {},
      onSignal: (s) => seen.push(s),
    });
    r2.stop();
    f.last.play({ kind: 'done' });
    expect(seen).toHaveLength(2);
  });
});
