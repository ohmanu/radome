import { num, obj, shortTarget, str, type EngineAdapter, type Signal } from './types.ts';

/** Codex CLI does not report the window either. */
export const CODEX_WINDOW = 272_000;

/** Codex wraps commands as `"…\powershell.exe" -Command '<cmd>'`: show only `<cmd>`. */
export function shellCommand(command: string | undefined): string | undefined {
  const m =
    command && /^"?[^"]*?(?:powershell|pwsh)(?:\.exe)?"?\s+-Command\s+(['"])([\s\S]*)\1$/i.exec(command);
  return m ? m[2] : command;
}

/**
 * Codex CLI: `codex exec --json` (verified with version 0.175.0). Codex does not report the model.
 */
export const codex: EngineAdapter = {
  id: 'codex',
  label: 'Codex CLI',
  command: 'codex',
  alt: () => [],
  install: 'npm install -g @openai/codex',
  login: ['login'],
  auth: {
    args: ['login', 'status'],
    parse: (out, code) =>
      code === 0
        ? { auth: 'ok', authDetail: out.trim().split(/\r?\n/)[0] ?? 'sesión iniciada' }
        : { auth: 'none', authDetail: 'sin sesión' },
  },
  promptOnStdin: true,
  args(r) {
    return [
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--sandbox',
      r.write ? 'workspace-write' : 'read-only',
      ...(r.model ? ['-m', r.model] : []),
      // Values are TOML; a JSON string or array of strings is valid TOML.
      ...(r.mcp
        ? [
            '-c',
            `mcp_servers.${r.mcp.name}.command=${JSON.stringify(r.mcp.command)}`,
            '-c',
            `mcp_servers.${r.mcp.name}.args=${JSON.stringify(r.mcp.args)}`,
            '-c',
            `mcp_servers.${r.mcp.name}.enabled_tools=${JSON.stringify(r.mcp.tools)}`,
            // exec cannot ask, so a tool that needs approval is cancelled. The role already
            // limits which tools the server offers, and radomed checks every call.
            '-c',
            `mcp_servers.${r.mcp.name}.default_tools_approval_mode="approve"`,
          ]
        : []),
      ...(r.resume ? ['resume', r.resume] : []),
      '-', // the prompt is read from stdin
    ];
  },
  parser(r) {
    let finished = false;
    const item = (e: Record<string, unknown>) => obj(e['item']);
    return {
      line(raw): Signal[] {
        const e = obj(raw);
        switch (e['type']) {
          case 'thread.started':
            return [
              { kind: 'session', id: str(e['thread_id']) ?? '', ...(r.model ? { model: r.model } : {}) },
            ];
          case 'turn.started':
            return [{ kind: 'thinking' }];
          case 'item.started': {
            const it = item(e);
            switch (it['type']) {
              case 'command_execution':
                return [
                  {
                    kind: 'tool',
                    tool: 'shell',
                    target: shortTarget(shellCommand(str(it['command'])), r.cwd),
                  },
                ];
              case 'file_change': {
                const changes = Array.isArray(it['changes']) ? it['changes'].map(obj) : [];
                return [
                  { kind: 'tool', tool: 'edit', target: shortTarget(str(changes[0]?.['path']), r.cwd) },
                ];
              }
              case 'mcp_tool_call':
                return [{ kind: 'tool', tool: `${str(it['server']) ?? 'mcp'}.${str(it['tool']) ?? '?'}` }];
              case 'web_search':
                return [{ kind: 'tool', tool: 'web_search', target: shortTarget(str(it['query']), r.cwd) }];
              default:
                return [];
            }
          }
          case 'item.completed': {
            const it = item(e);
            if (it['type'] === 'agent_message') return [{ kind: 'text', text: str(it['text']) ?? '' }];
            if (it['type'] === 'command_execution' || it['type'] === 'file_change')
              return [{ kind: 'thinking' }];
            return [];
          }
          case 'turn.completed': {
            const u = obj(e['usage']);
            const input = num(u['input_tokens']);
            const cached = num(u['cached_input_tokens']);
            return [
              {
                kind: 'usage',
                usage: {
                  input: Math.max(0, input - cached),
                  output: num(u['output_tokens']),
                  cacheRead: cached,
                  cacheWrite: num(u['cache_write_input_tokens']),
                },
              },
              // The turn's usage adds up every model call in it, not what the context holds now:
              // past the window it is no context at all, so it is not reported as one.
              ...(input + num(u['output_tokens']) <= CODEX_WINDOW
                ? [
                    {
                      kind: 'context' as const,
                      used: input + num(u['output_tokens']),
                      window: CODEX_WINDOW,
                      estimated: true,
                    },
                  ]
                : []),
            ];
          }
          case 'turn.failed':
            finished = true;
            return [{ kind: 'error', message: str(obj(e['error'])['message']) ?? 'turno fallido' }];
          case 'error':
            finished = true;
            return [{ kind: 'error', message: str(e['message']) ?? 'error del motor' }];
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
