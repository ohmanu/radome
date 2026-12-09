import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPython, psCommand, splashArgs, splashScript, withPath, writeRadShim } from './terminal.ts';

describe('terminal helpers', () => {
  it('quotes commands for PowerShell', () => {
    expect(psCommand(['git', 'log', "it's"])).toBe("& 'git' 'log' 'it''s'");
    expect(splashArgs('py', 's.py')).toEqual(['-NoExit', '-Command', "& 'py' 's.py' '--inline-image'"]);
    expect(splashArgs('py', 's.py', 2.5)[2]).toBe("& 'py' 's.py' '--inline-image' '--cell-ratio' '2.500'");
  });

  it('prepends to PATH whatever its case', () => {
    expect(withPath({ Path: 'A' }, 'B')).toEqual({ Path: 'B;A' });
    expect(withPath({ PATH: 'A' }, 'B')).toEqual({ PATH: 'B;A' });
    expect(withPath({}, 'B')).toEqual({ Path: 'B' });
  });

  it('finds Python but not the Store alias', () => {
    const env = { PATH: 'C:/Py;C:/Users/u/AppData/Local/Microsoft/WindowsApps', PATHEXT: '.EXE' };
    expect(findPython(env, (p) => p.endsWith('py.exe'))).toMatch(/py\.exe$/);
    expect(findPython(env, (p) => /^C:.Py.python.exe$/.test(p))).toMatch(/python\.exe$/);
    expect(findPython(env, (p) => p.includes('WindowsApps') && p.endsWith('python.exe'))).toBeUndefined();
    expect(splashScript({ RADOME_SPLASH: 'x.py' })).toBe('x.py');
    expect(splashScript({})).toMatch(/splash[\\/]radome_splash\.py$/);
  });

  it('writes the rad shim for this checkout', () => {
    const home = mkdtempSync(join(tmpdir(), 'radome-bin-'));
    try {
      const dir = writeRadShim(home, 'C:/node.exe');
      const shim = readFileSync(join(dir, 'rad.cmd'), 'utf8');
      expect(shim).toMatch(/^@"C:\/node\.exe" ".*apps[\\/]cli[\\/]src[\\/]main\.ts" %\*\r\n$/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
