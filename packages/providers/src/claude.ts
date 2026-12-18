import { join } from 'node:path';
import { obj, num, shortTarget, str, type EngineAdapter, type RunRequest, type Signal } from './types.ts';

/** Claude Code does not say the window until the end: this is the estimate until then. */
const DEFAULT_WINDOW = 1_000_000;

const WINDOWS: Record<string, string> = { five_hour: '5h', seven_day: '7d' };

function toolTarget(input: Record<string, unknown>): string | undefined {
  return (
    str(input['file_path']) ??
    str(input['path']) ??
    str(input['pattern']) ??
    str(input['command']) ??
    str(input['url'])
  );
}

/** Claude Code: `claude -p --output-format stream-json --verbose` (spike F0, version 2.1.330). */
export const claude: EngineAdapter = {
  id: 'claude',
  label: 'Claude Code',
  command: 'claude',
  alt: (env) => [join(env['USERPROFILE'] ?? '', '.local', 'bin', 'claude.exe')],
  install: 'https://code.claude.com/docs/en/setup',
  login: ['auth', 'login'],
  auth: {
    args: ['auth', 'status'],
    parse(out) {
      try {
        const s = obj(JSON.parse(out));
        if (s['loggedIn'] === true)
          return { auth: 'ok', authDetail: str(s['authMethod']) ?? 'sesión iniciada' };
        return { auth: 'none', authDetail: 'sin sesión' };
      } catch {
        return { auth: 'unknown', authDetail: out.trim().slice(0, 80) };
      }
    },
  },
  promptOnStdin: true,
  args(r: RunRequest) {
    return [
      '-p', // the prompt is read from stdin
      '--output-format',
      'stream-json',
      '--verbose',
      // No MCP servers but RADOME's own (F4): predictable context and permissions.
      ...(r.mcp
        ? [
            '--mcp-config',
            JSON.stringify({
              mcpServers: { [r.mcp.name]: { type: 'stdio', command: r.mcp.command, args: r.mcp.args } },
            }),
            // In -p mode a tool that is not allowed is denied: these are the role's memory tools.
            '--allowedTools',
            r.mcp.tools.map((t) => `mcp__${r.mcp!.name}__${t}`).join(','),
          ]
        : []),
      '--strict-mcp-config',
      // In -p mode anything that needs approval is denied: read-only unless edits are allowed.
      '--permission-mode',
      r.write ? 'acceptEdits' : 'default',
      ...(r.model ? ['--model', r.model] : []),
      ...(r.resume ? ['--resume', r.resume] : []),
    ];
  },
  parser(r) {
    let model = r.model ?? '';
    let window = DEFAULT_WINDOW;
    let finished = false;
    let lastUsed = 0;
    return {
      line(raw): Signal[] {
        const e = obj(raw);
        switch (e['type']) {
          case 'system':
            if (e['subtype'] !== 'init') return [];
            model = str(e['model']) ?? model;
            return [{ kind: 'session', id: str(e['session_id']) ?? '', model }, { kind: 'thinking' }];
          case 'assistant': {
            const m = obj(e['message']);
            const out: Signal[] = [];
            const content = Array.isArray(m['content']) ? m['content'].map(obj) : [];
            const text = content
              .filter((c) => c['type'] === 'text')
              .map((c) => str(c['text']) ?? '')
              .join('');
            if (text) out.push({ kind: 'text', text });
            for (const c of content.filter((x) => x['type'] === 'tool_use'))
              out.push({
                kind: 'tool',
                tool: str(c['name']) ?? '?',
                target: shortTarget(toolTarget(obj(c['input'])), r.cwd),
              });
            const u = obj(m['usage']);
            const used =
              num(u['input_tokens']) +
              num(u['cache_creation_input_tokens']) +
              num(u['cache_read_input_tokens']) +
              num(u['output_tokens']);
            if (used) {
              lastUsed = used;
              out.push({ kind: 'context', used, window, estimated: true });
            }
            return out;
          }
          case 'user':
            return [{ kind: 'thinking' }];
          case 'rate_limit_event': {
            const windows = obj(obj(e['rate_limit_info'])['unifiedWindows']);
            return Object.entries(windows).map(([k, v]) => {
              const w = obj(v);
              const resets = num(w['resetsAt']);
              return {
                kind: 'limit',
                window: WINDOWS[k] ?? k,
                utilization: num(w['utilization']),
                ...(resets ? { resetsAt: new Date(resets * 1000).toISOString() } : {}),
              };
            });
          }
          case 'result': {
            finished = true;
            const out: Signal[] = [];
            const mu = obj(obj(e['modelUsage'])[model]);
            if (num(mu['contextWindow'])) {
              window = num(mu['contextWindow']);
              if (lastUsed) out.push({ kind: 'context', used: lastUsed, window, estimated: false });
            }
            const u = obj(e['usage']);
            out.push({
              kind: 'usage',
              usage: {
                input: num(u['input_tokens']),
                output: num(u['output_tokens']),
                cacheRead: num(u['cache_read_input_tokens']),
                cacheWrite: num(u['cache_creation_input_tokens']),
              },
            });
            if (e['is_error'] === true || e['subtype'] !== 'success')
              out.push({
                kind: 'error',
                message: str(e['result']) ?? str(e['subtype']) ?? 'error del motor',
              });
            else out.push({ kind: 'done' });
            return out;
          }
          default:
            return [];
        }
      },
      end(code, stderr) {
        if (finished) return [];
        return code === 0
          ? [{ kind: 'done' }]
          : [
              {
                kind: 'error',
                message: stderr.trim().split(/\r?\n/).slice(-3).join(' ') || `código ${code}`,
              },
            ];
      },
    };
  },
};
