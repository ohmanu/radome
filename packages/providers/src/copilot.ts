import { join } from 'node:path';
import { num, obj, shortTarget, str, type EngineAdapter, type Signal } from './types.ts';

/** Copilot CLI never reports the model's window: RADOME shows an estimate («~»). */
export const COPILOT_WINDOW = 200_000;

/** Copilot CLI: `copilot -p --output-format json` (spike F0, version 1.0.105). */
export const copilot: EngineAdapter = {
  id: 'copilot',
  label: 'Copilot CLI',
  command: 'copilot',
  alt: (env) => [join(env['LOCALAPPDATA'] ?? '', 'GitHubCopilotCLI', 'copilot.exe')],
  install: 'https://docs.github.com/copilot/how-tos/copilot-cli',
  login: ['login'],
  // No status command: the session shows up on the first run.
  args(r) {
    return [
      '-p',
      r.prompt,
      '--output-format',
      'json',
      '--stream',
      'on',
      '--no-color',
      '--disable-builtin-mcps',
      ...(r.mcp
        ? [
            '--additional-mcp-config',
            JSON.stringify({
              mcpServers: {
                [r.mcp.name]: { type: 'local', command: r.mcp.command, args: r.mcp.args, tools: r.mcp.tools },
              },
            }),
            '--allow-tool',
            r.mcp.name,
          ]
        : []),
      '--usage-output-file',
      r.usageFile,
      '--allow-tool',
      'read',
      '--deny-tool',
      'shell',
      ...(r.write ? ['--allow-tool', 'write'] : ['--deny-tool', 'write']),
      ...(r.model ? ['--model', r.model] : []),
      ...(r.resume ? ['--resume', r.resume] : []),
    ];
  },
  parser(r) {
    let model = r.model ?? '';
    let result: Record<string, unknown> | undefined;
    let failed: string | undefined;
    return {
      line(raw): Signal[] {
        const e = obj(raw);
        const type = str(e['type']) ?? '';
        const d = obj(e['data']);
        switch (type) {
          case 'session.auto_mode_resolved':
            model = str(d['chosenModel']) ?? model;
            return [];
          case 'assistant.turn_start':
            return [{ kind: 'thinking' }];
          case 'tool.execution_start': {
            const a = obj(d['arguments']);
            const target = str(a['path']) ?? str(a['command']) ?? str(a['pattern']) ?? str(a['url']);
            return [{ kind: 'tool', tool: str(d['toolName']) ?? '?', target: shortTarget(target, r.cwd) }];
          }
          case 'tool.execution_complete':
            return [{ kind: 'thinking' }];
          case 'assistant.message': {
            model = str(d['model']) ?? model;
            const text = str(d['content']);
            return text ? [{ kind: 'text', text }] : [];
          }
          case 'result':
            result = e;
            return [];
          default:
            if (type.endsWith('.error') || type === 'error')
              failed = str(d['message']) ?? str(e['message']) ?? type;
            return [];
        }
      },
      end(code, stderr, read): Signal[] {
        const out: Signal[] = [];
        const sessionId = str(result?.['sessionId']);
        if (sessionId) out.push({ kind: 'session', id: sessionId, model });
        let usageFile: Record<string, unknown> = {};
        try {
          usageFile = obj(JSON.parse(read(r.usageFile) ?? '{}'));
        } catch {
          /* no usage report */
        }
        const metrics = obj(obj(usageFile['modelMetrics'])[model]);
        const u = obj(metrics['usage']);
        const premium =
          num(obj(result?.['usage'])['premiumRequests']) || num(usageFile['totalPremiumRequestCost']);
        if (Object.keys(u).length || premium)
          out.push({
            kind: 'usage',
            usage: {
              // Copilot's inputTokens already include the cached ones.
              input: Math.max(
                0,
                num(u['inputTokens']) - num(u['cacheReadTokens']) - num(u['cacheWriteTokens']),
              ),
              output: num(u['outputTokens']),
              cacheRead: num(u['cacheReadTokens']),
              cacheWrite: num(u['cacheWriteTokens']),
              premiumRequests: premium,
            },
          });
        const used = num(u['inputTokens']) + num(u['outputTokens']);
        if (used) out.push({ kind: 'context', used, window: COPILOT_WINDOW, estimated: true });
        const exit = result ? num(result['exitCode']) : code;
        if (exit === 0 && !failed) out.push({ kind: 'done' });
        else
          out.push({
            kind: 'error',
            message: failed ?? (stderr.trim().split(/\r?\n/).slice(-3).join(' ') || `código ${exit}`),
          });
        return out;
      },
    };
  },
};
