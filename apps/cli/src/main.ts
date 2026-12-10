#!/usr/bin/env node
/** rad: RADOME's CLI. Thin JSON-RPC client of radomed, which it starts on demand. */
import { UsageError, parseArgs } from './args.ts';
import { RpcCallError } from './client.ts';
import { Exit, exitFor, run } from './commands.ts';

const json = process.argv.includes('--json');
const style = { color: process.stdout.isTTY === true && !process.env['NO_COLOR'] && !json };

try {
  const parsed = parseArgs(process.argv.slice(2));
  const tty = process.stdout.isTTY === true && process.stdin.isTTY === true;
  const out = await run(parsed, {
    cwd: process.cwd(),
    env: process.env,
    style,
    json,
    // Ink only when someone is looking: piped output gets the plain table.
    tui: tty ? async (c) => (await import('./agents-tui.ts')).agentsTui(c) : undefined,
    ask: tty
      ? async (q) => {
          const { createInterface } = await import('node:readline/promises');
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          try {
            return await rl.question(q);
          } finally {
            rl.close();
          }
        }
      : undefined,
  });
  if (json) process.stdout.write(`${JSON.stringify(out.data ?? null, null, 2)}\n`);
  else if (out.lines.length) process.stdout.write(`${out.lines.join('\n')}\n`);
  process.exitCode = out.code;
} catch (e) {
  const code = exitFor(e);
  const message = (e as Error).message;
  if (json)
    process.stdout.write(
      `${JSON.stringify({ error: { message, exit: code, ...(e instanceof RpcCallError ? { rpc: e.code } : {}) } }, null, 2)}\n`,
    );
  else
    process.stderr.write(
      `rad: ${message}${e instanceof UsageError && !message.includes('rad help') ? ' (rad help)' : ''}\n`,
    );
  process.exitCode = code === Exit.OK ? Exit.Internal : code;
}
