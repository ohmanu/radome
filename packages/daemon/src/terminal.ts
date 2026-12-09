import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { which, type Env } from '@radome/providers';

/** PowerShell literal: single quotes, with embedded quotes doubled. */
export const psQuote = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/** `rad open lazygit --x` → `& 'lazygit' '--x'`: PowerShell finds it on PATH, no re-parsing of args. */
export const psCommand = (command: readonly string[]): string => `& ${command.map(psQuote).join(' ')}`;

/** Put `dir` first on PATH, whatever case the variable has (Windows keeps `Path`). */
export function withPath(env: Record<string, string>, dir: string): Record<string, string> {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'Path';
  return { ...env, [key]: env[key] ? `${dir};${env[key]}` : dir };
}

/**
 * Python for the splash: the `py` launcher first; `python` only if it is not the Microsoft
 * Store alias in WindowsApps, which opens the Store instead of running anything.
 */
export function findPython(env: Env, exists: (p: string) => boolean = existsSync): string | undefined {
  const fs = { exists, read: () => '' };
  const py = which('py', env, fs);
  if (py) return py;
  const python = which('python', env, fs);
  return python && !/[\\/]WindowsApps[\\/]/i.test(python) ? python : undefined;
}

export function splashScript(env: Env): string {
  return env['RADOME_SPLASH'] ?? fileURLToPath(new URL('../../../splash/radome_splash.py', import.meta.url));
}

/**
 * Shell arguments that play the splash and then stay as an interactive shell. Only RADOME's
 * window asks for it, and its terminal shows inline images: the logo goes out as one.
 */
export const splashArgs = (python: string, script: string, cellRatio?: number): string[] => [
  '-NoExit',
  '-Command',
  psCommand([python, script, '--inline-image', ...(cellRatio ? ['--cell-ratio', cellRatio.toFixed(3)] : [])]),
];

/**
 * `rad` for RADOME terminals: a `rad.cmd` in `<home>/bin`, put first on their PATH, that runs
 * this checkout's CLI with this Node. Rewritten at every start, so it follows the checkout.
 */
export function writeRadShim(home: string, node = process.execPath): string {
  const dir = join(home, 'bin');
  const cli = fileURLToPath(new URL('../../../apps/cli/src/main.ts', import.meta.url));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'rad.cmd'), `@"${node}" "${cli}" %*\r\n`);
  return dir;
}
