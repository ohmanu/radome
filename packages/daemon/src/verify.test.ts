import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { realShell } from './verify.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'radome-v-')));
  dirs.push(d);
  return d;
};
const node = (code: string) => `node -e "${code}"`;

describe('realShell', () => {
  it('runs through the shell in the checkout and keeps the output in the log', async () => {
    const cwd = tmp();
    const log = join(cwd, 'runs', 'a.log');
    const r = await realShell({
      command: node("console.log('hola', process.cwd()); console.error('aviso'); process.exit(3)"),
      cwd,
      log,
      timeoutMs: 20_000,
    });
    expect(r.code).toBe(3);
    const text = readFileSync(log, 'utf8');
    expect(text).toContain('hola');
    expect(text).toContain(cwd);
    expect(text).toContain('aviso');
    expect(text).toContain('[radome] código 3');
  });

  it('stops a command that runs too long, children included', async () => {
    const cwd = tmp();
    const t0 = Date.now();
    const r = await realShell({
      command: node('setTimeout(() => {}, 60000)'),
      cwd,
      log: join(cwd, 'b.log'),
      timeoutMs: 500,
    });
    expect(r.code).toBe(124);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });
});
