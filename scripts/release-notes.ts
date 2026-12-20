/**
 * The notes of one version, from apps/desktop/CHANGELOG.md (written by `pnpm release:version`):
 * the body of its GitHub Release and of the update the app offers.
 *
 *   node scripts/release-notes.ts [x.y.z]     (default: the current version)
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { versions } from './version.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

export function releaseNotes(changelog: string, version: string): string | undefined {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `## ${version}`);
  if (start < 0) return undefined;
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join('\n')
    .trim();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const version = process.argv[2] ?? versions()['apps/desktop/package.json']!;
  const notes = releaseNotes(readFileSync(`${root}/apps/desktop/CHANGELOG.md`, 'utf8'), version);
  if (notes === undefined) {
    console.error(
      `apps/desktop/CHANGELOG.md no tiene notas de ${version}: pnpm changeset y pnpm release:version`,
    );
    process.exit(1);
  }
  console.log(notes);
}
