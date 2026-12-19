/**
 * The version of RADOME lives in apps/desktop/package.json (tauri.conf.json reads it) and is copied
 * where the code needs it as a constant. Usage: node scripts/version.ts 0.2.0
 * Without an argument it prints the current one. release.test.ts checks they agree.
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
];

export function versions(): Record<string, string | undefined> {
  return Object.fromEntries(
    VERSION_FILES.map(({ file, re }) => [file, re.exec(readFileSync(`${root}/${file}`, 'utf8'))?.[2]]),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const next = process.argv[2];
  if (!next) console.log(versions()['apps/desktop/package.json']);
  else {
    if (!/^\d+\.\d+\.\d+$/.test(next)) throw new Error(`versión no válida: ${next} (x.y.z)`);
    for (const { file, re } of VERSION_FILES) {
      const path = `${root}/${file}`;
      writeFileSync(path, readFileSync(path, 'utf8').replace(re, `$1${next}$3`));
    }
    console.log(`versión ${next} en ${VERSION_FILES.length} ficheros; etiqueta: git tag v${next}`);
  }
}
