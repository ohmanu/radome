import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Daemon, type PtyFactory } from './rpc-server.ts';
import { defaultShell } from './shell.ts';

/** Real node-pty: proves the spawn → data → exit path on this OS (spike F0). */
const pty = await import('node-pty').catch(() => undefined);

describe.skipIf(!pty)('node-pty integration', () => {
  it('runs a command in a real PTY and reports its exit code', async () => {
    const factory: PtyFactory = (o) =>
      pty!.spawn(o.shell, o.args, { cols: o.cols, rows: o.rows, cwd: o.cwd, env: o.env });
    const win = process.platform === 'win32';
    const daemon = new Daemon({
      token: 't',
      version: 't',
      ptyFactory: factory,
      shell: () => defaultShell(process.platform, process.env, existsSync),
      cwd: () => process.cwd(),
      env: () =>
        Object.fromEntries(
          Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
        ),
    });
    let out = '';
    let resolveExit: (code: number) => void = () => undefined;
    const exited = new Promise<number>((r) => (resolveExit = r));
    const h = daemon.connect({
      send: (t) => {
        const m = JSON.parse(t) as { method?: string; params?: { data?: string; exitCode?: number } };
        if (m.method === 'pty.data') out += m.params?.data ?? '';
        if (m.method === 'pty.exit') resolveExit(m.params?.exitCode ?? -1);
      },
      close: () => undefined,
    });
    await h.onMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'daemon.hello', params: { token: 't', client: 'it' } }),
    );
    const shell = win ? 'powershell.exe' : 'sh';
    await h.onMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'pty.spawn', params: { cols: 80, rows: 24, shell } }),
    );
    const cmd = win ? 'Write-Output "RADOME_$(6*7)"; exit 3\r' : 'echo "RADOME_$((6*7))"; exit 3\n';
    await h.onMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'pty.write', params: { id: 'pty-1', data: cmd } }),
    );
    const code = await Promise.race([
      exited,
      new Promise<number>((_, j) => setTimeout(() => j(new Error(`timeout; output: ${out}`)), 15000)),
    ]);
    expect(out).toContain('RADOME_42');
    expect(code).toBe(3);
    h.onClose();
  }, 20000);
});
