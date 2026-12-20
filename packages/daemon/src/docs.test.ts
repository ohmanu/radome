import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DocsError, listDocs, readAsset, readDoc } from './docs.ts';

const dirs: string[] = [];
function project() {
  const root = mkdtempSync(join(tmpdir(), 'radome-docs-'));
  dirs.push(root);
  mkdirSync(join(root, 'docs/adr'), { recursive: true });
  mkdirSync(join(root, '.radome/worktrees/x'), { recursive: true });
  mkdirSync(join(root, 'node_modules/pkg'), { recursive: true });
  writeFileSync(join(root, 'README.md'), '---\ntitle: no\n---\n\n# RADOME  \n\ntexto');
  writeFileSync(join(root, 'docs/adr/0001-x.md'), 'sin título');
  writeFileSync(join(root, 'docs/logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(join(root, 'docs/notes.txt'), 'x');
  writeFileSync(join(root, '.radome/worktrees/x/README.md'), '# copia');
  writeFileSync(join(root, 'node_modules/pkg/README.md'), '# dep');
  return root;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const noGit = () => undefined;

describe('docs (M7)', () => {
  it('lists the Markdown files with their first heading, without worktrees or dependencies', () => {
    const root = project();
    expect(listDocs(root, noGit)).toEqual([
      { path: 'docs/adr/0001-x.md', title: '0001-x.md', bytes: 11 },
      { path: 'README.md', title: 'RADOME', bytes: expect.any(Number) },
    ]);
  });

  it('reads a document and an image, and only inside the project', () => {
    const root = project();
    expect(readDoc(root, './docs\\adr/0001-x.md')).toMatchObject({
      path: 'docs/adr/0001-x.md',
      text: 'sin título',
    });
    expect(readAsset(root, 'docs/logo.png').url).toBe('data:image/png;base64,iVBORw==');
    const fails = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e instanceof DocsError ? `${e.kind}: ${e.message}` : String(e);
      }
      return 'ok';
    };
    expect(fails(() => readDoc(root, '../x.md'))).toBe('invalid: la ruta sale del proyecto: ../x.md');
    expect(fails(() => readDoc(root, 'C:/x.md'))).toMatch(/^invalid: la ruta debe ser relativa/);
    expect(fails(() => readDoc(root, 'docs/notes.txt'))).toBe(
      'invalid: no es un documento (Markdown, YAML o JSON): docs/notes.txt',
    );
    expect(fails(() => readDoc(root, 'nada.md'))).toBe('not_found: no existe: nada.md');
    expect(fails(() => readAsset(root, 'README.md'))).toBe('invalid: no es una imagen: README.md');
  });

  it('does not follow a link out of the project', () => {
    const root = project();
    const outside = mkdtempSync(join(tmpdir(), 'radome-out-'));
    dirs.push(outside);
    writeFileSync(join(outside, 'secret.md'), '# secreto');
    try {
      symlinkSync(outside, join(root, 'docs/out'), 'junction');
    } catch {
      return; // no permission to create links here
    }
    expect(() => readDoc(root, 'docs/out/secret.md')).toThrow('la ruta sale del proyecto');
  });
});
