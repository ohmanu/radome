import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface DaemonInfo {
  port: number;
  token: string;
  pid: number;
  version: string;
  startedAt: string;
}

/** ~/.radome (or $RADOME_HOME): user-level state, never secrets of third parties. */
export function radomeHome(env: Record<string, string | undefined> = process.env): string {
  return env['RADOME_HOME'] ?? join(homedir(), '.radome');
}

export function infoPath(home = radomeHome()): string {
  return join(home, 'daemon.json');
}

export function writeInfo(info: DaemonInfo, home = radomeHome()): string {
  mkdirSync(home, { recursive: true });
  const p = infoPath(home);
  writeFileSync(p, JSON.stringify(info, null, 2), { mode: 0o600 });
  try {
    chmodSync(p, 0o600);
  } catch {
    /* best effort on Windows */
  }
  return p;
}

export function readInfo(home = radomeHome()): DaemonInfo | undefined {
  const p = infoPath(home);
  if (!existsSync(p)) return undefined;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as DaemonInfo;
  } catch {
    return undefined;
  }
}

export function removeInfo(pid: number, home = radomeHome()): void {
  const current = readInfo(home);
  if (current?.pid === pid) rmSync(infoPath(home), { force: true });
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
