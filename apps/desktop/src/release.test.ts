import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { releaseNotes } from '../../../scripts/release-notes.ts';
import { versions } from '../../../scripts/version.ts';

const tauri = (f: string) => fileURLToPath(new URL(`../src-tauri/${f}`, import.meta.url));
interface TauriConf {
  version: string;
  plugins: { updater: { endpoints: string[]; pubkey: string } };
  bundle: { targets: string[]; windows: { nsis: { installerHooks: string } } };
}
const json = <T>(f: string) => JSON.parse(readFileSync(tauri(f), 'utf8')) as T;
const conf = () => json<TauriConf>('tauri.conf.json');

describe('release (ADR-0022)', () => {
  it('the app, radomed, rad and Cargo carry the same version (node scripts/version.ts x.y.z)', () => {
    const v = versions();
    expect(new Set(Object.values(v)).size, JSON.stringify(v)).toBe(1);
    expect(conf().version).toBe('../package.json');
  });

  it('the current version has its notes in the changelog, in plain Spanish (ADR-0023)', () => {
    const log = readFileSync(fileURLToPath(new URL('../CHANGELOG.md', import.meta.url)), 'utf8');
    const notes = releaseNotes(log, versions()['apps/desktop/package.json']!);
    expect(notes, 'pnpm changeset y pnpm release:version').toBeTruthy();
    expect(log).not.toMatch(/^### (Major|Minor|Patch) Changes/m);
  });

  it('release notes are the section of one version, up to the next one', () => {
    const log = '# x\n\n## 1.1.0\n\nUno.\n\nDos.\n\n## 1.0.0\n\nViejo.\n';
    expect(releaseNotes(log, '1.1.0')).toBe('Uno.\n\nDos.');
    expect(releaseNotes(log, '1.0.0')).toBe('Viejo.');
    expect(releaseNotes(log, '0.9.0')).toBeUndefined();
  });

  it('updates come signed from the GitHub Releases of the repository', () => {
    const updater = conf().plugins.updater;
    expect(updater.endpoints).toEqual([
      'https://github.com/ohmanu/radome/releases/latest/download/latest.json',
    ]);
    // A minisign public key, base64: the private one never enters the repository.
    expect(Buffer.from(updater.pubkey, 'base64').toString()).toMatch(
      /^untrusted comment: minisign public key/,
    );
    expect(json<{ permissions: string[] }>('capabilities/default.json').permissions).toContain(
      'updater:default',
    );
  });

  it('the release build carries the sidecar and the installer stops it before replacing it', () => {
    expect(json<{ bundle: unknown }>('tauri.release.conf.json').bundle).toMatchObject({
      createUpdaterArtifacts: true,
      resources: { 'sidecar/': 'sidecar/' },
    });
    const bundle = conf().bundle;
    expect(bundle.targets).toEqual(['nsis']);
    const hooks = readFileSync(tauri(bundle.windows.nsis.installerHooks), 'utf8');
    for (const m of ['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_POSTINSTALL', 'NSIS_HOOK_PREUNINSTALL'])
      expect(hooks).toContain(`!macro ${m}`);
    expect(hooks).toContain(`$INSTDIR\\sidecar\\node.exe`);
    expect(existsSync(tauri('windows/hooks.nsh'))).toBe(true);
  });
});
