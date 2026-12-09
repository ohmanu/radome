import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { grammarFor } from './code.ts';

/** What the index reads: documentation, configuration and source with a grammar. */
const DOC = /\.(md|markdown)$/i;
const CONFIG = /\.(ya?ml|toml)$/i;
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'target',
  'dist',
  'build',
  'coverage',
  '.turbo',
  '.next',
  '.venv',
  '__pycache__',
  '.models',
]);
const SKIP_FILES = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock)$/;
export const MAX_FILE_BYTES = 400_000;

export type FileKind = 'doc' | 'code' | 'config';

export function fileKind(path: string): FileKind | undefined {
  if (DOC.test(path)) return 'doc';
  if (grammarFor(path)) return 'code';
  if (CONFIG.test(path)) return 'config';
  return undefined;
}

/** Paths RADOME itself writes under `.radome/memory/`: never indexed. */
const isOwn = (p: string) => p.startsWith('.radome/memory/');

export function indexable(path: string): boolean {
  const p = path.replaceAll('\\', '/');
  if (isOwn(p) || SKIP_FILES.test(p)) return false;
  if (p.split('/').some((seg) => SKIP_DIRS.has(seg))) return false;
  return fileKind(p) !== undefined;
}

export type Git = (args: string[], cwd: string) => string | undefined;

export const realGit: Git = (args, cwd) => {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return undefined;
  }
};

function walk(root: string, dir: string, out: string[]) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !(e.name.startsWith('.') && e.name !== '.radome' && e.name !== '.github'))
        walk(root, join(dir, e.name), out);
    } else if (e.isFile()) out.push(relative(root, join(dir, e.name)).replaceAll('\\', '/'));
  }
}

/**
 * Files to index, relative with forward slashes. In a git repository, what git tracks plus
 * untracked files that are not ignored (so .gitignore is respected); elsewhere, a walk.
 */
export function listFiles(root: string, git: Git = realGit): string[] {
  const out = existsSync(join(root, '.git'))
    ? git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], root)
    : undefined;
  let files: string[];
  if (out !== undefined) files = out.split('\0').filter(Boolean);
  else {
    files = [];
    walk(root, root, files);
  }
  return [...new Set(files)]
    .filter(indexable)
    .filter((p) => {
      try {
        const st = statSync(join(root, p));
        return st.isFile() && st.size <= MAX_FILE_BYTES;
      } catch {
        return false;
      }
    })
    .sort();
}

/** Whether git ignores a path (new files seen by the watcher). */
export function gitIgnored(root: string, path: string, git: Git = realGit): boolean {
  if (!existsSync(join(root, '.git'))) return false;
  return git(['check-ignore', '-q', path], root) !== undefined;
}
