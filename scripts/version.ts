/**
 * The version of RADOME lives in apps/desktop/package.json (tauri.conf.json reads it) and is copied
 * where the code needs it as a constant. release.test.ts checks they agree.
 *
 *   node scripts/version.ts           prints it
 *   node scripts/version.ts 0.2.0     sets it everywhere
 *   node scripts/version.ts --sync    copies apps/desktop's (after `changeset version`) everywhere
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Files that hold the version, and how to find it in each. */
export const VERSION_FILES: readonly { file: string; re: RegExp }[] = [
  { file: 'apps/desktop/package.json', re: /("version": ")([^"]+)(")/ },
  { file: 'apps/cli/package.json', re: /("version": ")([^"]+)(")/ },
  { file: 'apps/cli/src/output.ts', re: /(export const VERSION = ')([^']+)(')/ },
  { file: 'packages/daemon/src/main.ts', re: /(const VERSION = ')([^']+)(')/ },
  { file: 'apps/desktop/src-tauri/Cargo.toml', re: /^(version = ")([^"]+)(")/m },
  { file: 'apps/desktop/src-tauri/Cargo.lock', re: /(name = "radome-desktop"\r?\nversion = ")([^"]+)(")/ },
];

export function versions(): Record<string, string | undefined> {
  return Object.fromEntries(
    VERSION_FILES.map(({ file, re }) => [file, re.exec(readFileSync(`${root}/${file}`, 'utf8'))?.[2]]),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = process.argv[2];
  const next = arg === '--sync' ? versions()['apps/desktop/package.json'] : arg;
  if (!next) console.log(versions()['apps/desktop/package.json']);
  else {
    if (!/^\d+\.\d+\.\d+$/.test(next)) throw new Error(`versión no válida: ${next} (x.y.z)`);
    if (arg === '--sync') {
      // Changesets titles each group in English («### Major Changes»): the notes don't need them.
      const log = `${root}/apps/desktop/CHANGELOG.md`;
      writeFileSync(
        log,
        readFileSync(log, 'utf8').replace(/^### (Major|Minor|Patch) Changes\r?\n\r?\n/gm, ''),
      );
    }
    for (const { file, re } of VERSION_FILES) {
      const path = `${root}/${file}`;
      writeFileSync(path, readFileSync(path, 'utf8').replace(re, `$1${next}$3`));
    }
    console.log(`versión ${next} en ${VERSION_FILES.length} ficheros; etiqueta: git tag v${next}`);
  }
}
