import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** Run one verification command through the shell, its output to `log`. Code 124: timeout. */
export type ShellRun = (o: {
  command: string;
  cwd: string;
  log: string;
  timeoutMs: number;
}) => Promise<{ code: number; ms: number }>;

/**
 * The runner's shell. Stack commands are often `.cmd` wrappers (pnpm, npm), so this one needs a
 * shell; it only ever runs commands from the kit's stack profiles or an approved manifest.
 */
export const realShell: ShellRun = ({ command, cwd, log, timeoutMs }) =>
  new Promise((resolve) => {
    mkdirSync(dirname(log), { recursive: true });
    const out = createWriteStream(log);
    out.write(`$ ${command}\n`);
    const t0 = Date.now();
    let done = false;
    const finish = (code: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      out.end(`\n[radome] código ${code} · ${Date.now() - t0} ms\n`, () =>
        resolve({ code, ms: Date.now() - t0 }),
      );
    };
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      env: { ...process.env, CI: '1', NO_COLOR: '1', FORCE_COLOR: '0', GIT_TERMINAL_PROMPT: '0' },
    });
    const timer = setTimeout(() => {
      // The shell's children (pnpm → node → vitest) outlive a plain kill on Windows.
      if (child.pid && process.platform === 'win32')
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGKILL');
      finish(124);
    }, timeoutMs);
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    child.on('error', () => finish(127));
    child.on('close', (code) => finish(code ?? 1));
  });
