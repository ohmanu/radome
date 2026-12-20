import { describe, expect, it } from 'vitest';
import { PtyHub, type PtyProcess } from './pty-hub.ts';

const fakePty = (pid: number, killed: number[]): PtyProcess => ({
  pid,
  onData: () => ({ dispose() {} }),
  onExit: () => ({ dispose() {} }),
  write() {},
  resize() {},
  kill: () => void killed.push(pid),
});

const owner = { ptyData() {}, ptyExit() {} };
const opts = { shell: 'pwsh', args: [], cols: 80, rows: 24, cwd: '.', env: {} };

describe('PtyHub', () => {
  it('when radomed leaves, ends each shell without closing its pseudoconsole (it can block on Windows)', () => {
    const hub = new PtyHub();
    const killed: number[] = [];
    let pid = 100;
    for (let i = 0; i < 2; i++) hub.spawn(() => fakePty(++pid, killed), opts, { shell: 'pwsh' }, owner);
    const ended: number[] = [];
    hub.releaseAll((p) => ended.push(p));
    expect(ended).toEqual([101, 102]);
    expect(killed).toEqual([]);
    expect(hub.size).toBe(0);
  });
});
