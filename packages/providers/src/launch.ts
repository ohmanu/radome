import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname, extname, join, resolve } from 'node:path';
import type { EngineInfo, Engine } from '@radome/protocol';
import { claude } from './claude.ts';
import { codex } from './codex.ts';
import { copilot } from './copilot.ts';
import type { EngineAdapter } from './types.ts';

export const ADAPTERS: Record<Engine, EngineAdapter> = { claude, codex, copilot };

export type Env = Record<string, string | undefined>;

export interface FsLike {
  exists(path: string): boolean;
  read(path: string): string | undefined;
}
export const realFs: FsLike = {
  exists: existsSync,
  read: (p) => {
    try {
      return readFileSync(p, 'utf8');
    } catch {
      return undefined;
    }
  },
};

/** Find `command` like the shell would: PATH × PATHEXT (Windows only, RNF-08). */
export function which(command: string, env: Env, fs: FsLike = realFs): string | undefined {
  const exts = (env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  for (const dir of (env['PATH'] ?? env['Path'] ?? '').split(delimiter).filter(Boolean))
    for (const ext of ['', ...exts.map((e) => e.toLowerCase())]) {
      const p = join(dir, command + ext);
      if (ext && fs.exists(p)) return p;
    }
  return undefined;
}

/**
 * How to run a CLI without a shell. `.exe` directly; npm `.cmd` shims are unwrapped to
 * `node script.js`, so prompts never go through cmd.exe and its quoting rules.
 */
export function launchCommand(
  path: string,
  fs: FsLike = realFs,
  node = process.execPath,
): [string, string[]] {
  const ext = extname(path).toLowerCase();
  if (ext !== '.cmd' && ext !== '.bat') return [path, []];
  const shim = fs.read(path) ?? '';
  const m = /"%~?dp0%?\\?([^"]+?\.(?:c|m)?js)"/i.exec(shim);
  if (!m) throw new Error(`no sé ejecutar ${path} sin cmd.exe`);
  return [node, [resolve(dirname(path), m[1]!)]];
}

export function locate(a: EngineAdapter, env: Env, fs: FsLike = realFs): string | undefined {
  return which(a.command, env, fs) ?? a.alt(env).find((p) => p && fs.exists(p));
}

export type Exec = (file: string, args: string[]) => Promise<{ code: number; out: string }>;

export const realExec: Exec = (file, args) =>
  new Promise((done) => {
    try {
      const [cmd, pre] = launchCommand(file);
      execFile(cmd, [...pre, ...args], { timeout: 15_000, windowsHide: true }, (err, stdout, stderr) =>
        done({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: `${stdout}${stderr}` }),
      );
    } catch (e) {
      done({ code: 1, out: (e as Error).message });
    }
  });

/** Installed engines, their version and whether there is a session. Never reads credentials. */
export async function detectEngines(
  env: Env,
  exec: Exec = realExec,
  fs: FsLike = realFs,
): Promise<EngineInfo[]> {
  return Promise.all(
    Object.values(ADAPTERS).map(async (a): Promise<EngineInfo> => {
      const base = { id: a.id, label: a.label, login: [a.command, ...a.login], install: a.install };
      const path = locate(a, env, fs);
      if (!path) return { ...base, installed: false, auth: 'unknown' };
      const v = await exec(path, ['--version']);
      const version = v.out
        .split(/\r?\n/)
        .find((l) => l.trim())
        ?.trim();
      let auth: Pick<EngineInfo, 'auth' | 'authDetail'> = { auth: 'unknown' };
      if (a.auth) {
        const r = await exec(path, a.auth.args);
        auth = a.auth.parse(r.out, r.code);
      }
      return { ...base, installed: true, path, ...(version ? { version } : {}), ...auth };
    }),
  );
}

/** Kill a process and its children (engines spawn their own tools). */
export function killTree(pid: number): void {
  spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
}

export type SpawnFn = (
  cmd: string,
  args: string[],
  o: { cwd: string; env: Env; stdin?: boolean },
) => ChildProcess;
export const realSpawn: SpawnFn = (cmd, args, o) =>
  spawn(cmd, args, {
    cwd: o.cwd,
    env: o.env,
    windowsHide: true,
    stdio: [o.stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
