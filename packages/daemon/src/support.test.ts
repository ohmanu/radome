import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoPath, isAlive, radomeHome, readInfo, removeInfo, writeInfo } from './info.ts';
import { defaultShell } from './shell.ts';
import { originAllowed } from './ws-server.ts';

describe('defaultShell', () => {
  it('prefers pwsh on Windows when it is on PATH', () => {
    const env = { PATH: 'C:\\Windows;C:\\Program Files\\PowerShell\\7' };
    expect(defaultShell('win32', env, (p) => p.includes('PowerShell')).shell).toMatch(/pwsh\.exe$/);
    expect(defaultShell('win32', {}, () => false)).toEqual({ shell: 'powershell.exe', args: ['-NoLogo'] });
  });
  it('uses $SHELL, then bash, then sh elsewhere', () => {
    expect(defaultShell('linux', { SHELL: '/bin/zsh' }, () => false).shell).toBe('/bin/zsh');
    expect(defaultShell('darwin', { PATH: '/bin' }, (p) => p.endsWith('bash')).shell).toBe('bash');
    expect(defaultShell('linux', { PATH: '/bin' }, () => false)).toEqual({ shell: 'sh', args: ['-l'] });
  });
});

describe('daemon info file', () => {
  it('writes, reads and removes only its own entry', () => {
    const home = mkdtempSync(join(tmpdir(), 'radome-home-'));
    try {
      expect(readInfo(home)).toBeUndefined();
      const info = { port: 1, token: 't', pid: 123, version: 'v', startedAt: 'now' };
      expect(writeInfo(info, home)).toBe(infoPath(home));
      expect(readInfo(home)).toEqual(info);
      removeInfo(999, home);
      expect(readInfo(home)).toEqual(info);
      removeInfo(123, home);
      expect(readInfo(home)).toBeUndefined();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  it('resolves RADOME_HOME and detects live processes', () => {
    expect(radomeHome({ RADOME_HOME: '/x' })).toBe('/x');
    expect(radomeHome({})).toMatch(/\.radome$/);
    expect(isAlive(process.pid)).toBe(true);
    expect(isAlive(2 ** 30)).toBe(false);
  });
});

describe('originAllowed', () => {
  it('allows the Tauri webview, localhost dev servers and non-browser clients', () => {
    for (const o of [
      undefined,
      'tauri://localhost',
      'http://tauri.localhost',
      'http://localhost:1420',
      'http://127.0.0.1:5173',
    ])
      expect(originAllowed(o)).toBe(true);
  });
  it('rejects other web origins', () => {
    for (const o of ['https://evil.example', 'http://localhost.evil.example', 'null'])
      expect(originAllowed(o)).toBe(false);
  });
});
