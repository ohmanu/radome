import { spawn } from 'node:child_process';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run a program (git, gh, glab) without a shell. Code 127: the program is not installed. */
export type Exec = (
  cmd: string,
  args: readonly string[],
  o: { cwd: string; input?: string | undefined; timeoutMs?: number | undefined },
) => Promise<ExecResult>;

export const realExec: Exec = (cmd, args, o) =>
  new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, {
        cwd: o.cwd,
        windowsHide: true,
        // Never wait on a prompt: git asks for nothing, gh and glab answer in JSON.
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GH_PROMPT_DISABLED: '1',
          NO_COLOR: '1',
          GLAB_NO_PROMPT: '1',
        },
      });
    } catch (e) {
      resolve({ code: 127, stdout: '', stderr: (e as Error).message });
      return;
    }
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let done = false;
    const finish = (r: ExecResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ code: 124, stdout: Buffer.concat(out).toString('utf8'), stderr: `${cmd}: sin respuesta` });
    }, o.timeoutMs ?? 60_000);
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', (e: NodeJS.ErrnoException) =>
      finish({ code: e.code === 'ENOENT' ? 127 : 1, stdout: '', stderr: e.message }),
    );
    child.on('close', (code) =>
      finish({
        code: code ?? 1,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      }),
    );
    if (o.input !== undefined) child.stdin.end(o.input);
    else child.stdin.end();
  });
