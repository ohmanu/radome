import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, relative, resolve } from 'node:path';
import type { DocEntry } from '@radome/protocol';
import { MAX_FILE_BYTES, fileKind, listFiles, type Git, realGit } from '@radome/knowledge';

/**
 * The project's documentation for the DOCS tab (M7, ADR-0015): its Markdown files, read
 * whole, and the images they show. Only files inside the project's folder.
 */
export class DocsError extends Error {
  readonly kind: 'not_found' | 'invalid';
  constructor(kind: 'not_found' | 'invalid', message: string) {
    super(message);
    this.name = 'DocsError';
    this.kind = kind;
  }
}

const IMAGES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
export const MAX_ASSET_BYTES = 4_000_000;
const READABLE = /\.(md|markdown|ya?ml|json)$/i;

/** Markdown files of the project (git's, .gitignore respected), by path. */
export function listDocs(root: string, git: Git = realGit): DocEntry[] {
  return listFiles(root, git)
    .filter((p) => fileKind(p) === 'doc' && !p.startsWith('.radome/worktrees/'))
    .flatMap((path) => {
      try {
        const bytes = statSync(resolve(root, path)).size;
        return [{ path, title: titleOf(resolve(root, path), path), bytes }];
      } catch {
        return []; // listed by git but deleted meanwhile
      }
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** The first `# ` heading after the frontmatter, else the file name. */
function titleOf(abs: string, path: string): string {
  const head = Buffer.alloc(4096);
  const fd = openSync(abs, 'r');
  let n: number;
  try {
    n = readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  const text = head
    .subarray(0, n)
    .toString('utf8')
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  const h = /^#\s+(.+?)\s*#*\s*$/m.exec(text);
  return h?.[1]?.trim() || basename(path);
}

/** A path inside `root`: relative, no way out (`..`, absolute, links), and the file exists. */
export function insideRoot(root: string, path: string): { abs: string; rel: string } {
  const clean = path.replaceAll('\\', '/').replace(/^\.\//, '');
  if (isAbsolute(clean) || /^[a-z]:/i.test(clean))
    throw new DocsError('invalid', `la ruta debe ser relativa al proyecto: ${path}`);
  const abs = resolve(root, clean);
  const out = (p: string, base: string) => {
    const r = relative(base, p);
    return r.startsWith('..') || isAbsolute(r);
  };
  if (out(abs, root)) throw new DocsError('invalid', `la ruta sale del proyecto: ${path}`);
  let real: string;
  try {
    real = realpathSync(abs);
  } catch {
    throw new DocsError('not_found', `no existe: ${clean}`);
  }
  if (out(real, realpathSync(root))) throw new DocsError('invalid', `la ruta sale del proyecto: ${path}`);
  return { abs: real, rel: relative(root, abs).replaceAll('\\', '/') };
}

export function readDoc(root: string, path: string): { path: string; text: string; mtime: string } {
  const { abs, rel } = insideRoot(root, path);
  // Markdown, and the YAML and JSON a task leaves next to it (manifest, evidence).
  if (!READABLE.test(rel))
    throw new DocsError('invalid', `no es un documento (Markdown, YAML o JSON): ${rel}`);
  const st = statSync(abs);
  if (st.size > MAX_FILE_BYTES)
    throw new DocsError('invalid', `${rel} es demasiado grande para el visor (${st.size} bytes)`);
  return { path: rel, text: readFileSync(abs, 'utf8'), mtime: st.mtime.toISOString() };
}

export function readAsset(root: string, path: string): { path: string; url: string } {
  const { abs, rel } = insideRoot(root, path);
  const mime = IMAGES[extname(rel).toLowerCase()];
  if (!mime) throw new DocsError('invalid', `no es una imagen: ${rel}`);
  const st = statSync(abs);
  if (st.size > MAX_ASSET_BYTES)
    throw new DocsError('invalid', `${rel} es demasiado grande (${st.size} bytes)`);
  return { path: rel, url: `data:${mime};base64,${readFileSync(abs).toString('base64')}` };
}
