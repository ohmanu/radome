import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultKitDir } from './project.ts';
import { loadKit } from './kit.ts';
import {
  BEGIN,
  END,
  hashSkill,
  installPack,
  licenseOf,
  packName,
  readLock,
  SkillsError,
  splitRef,
  withBlock,
} from './skills.ts';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'radome-sk-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const kit = loadKit(defaultKitDir()).kit;

describe('skills', () => {
  it('names packs and splits refs', () => {
    expect(splitRef('intake')).toEqual({ pack: 'radome', name: 'intake' });
    expect(splitRef('addy:tdd')).toEqual({ pack: 'addy', name: 'tdd' });
    expect(packName('github:addyosmani/agent-skills', kit)).toBe('addy');
    expect(packName('git:https://example.com/Team/My_Skills.git', kit)).toBe('my-skills');
    expect(packName('git:C:\\repos\\Skills', kit)).toBe('skills');
    expect(packName('git:___', kit)).toBe('pack');
  });

  it('keeps what a person wrote around the generated block', () => {
    const block = `${BEGIN}\nuno\n${END}\n`;
    expect(withBlock(undefined, 'uno')).toBe(block);
    expect(withBlock('  \n', 'uno')).toBe(block);
    expect(withBlock('# Mío\n', 'uno')).toBe(`# Mío\n\n${block}`);
    const both = `antes\n${BEGIN}\nviejo\n${END}\ndespués\n`;
    expect(withBlock(both, 'nuevo')).toBe(`antes\n${BEGIN}\nnuevo\n${END}\ndespués\n`);
  });

  it('hashes contents and paths, not line endings', () => {
    const a = tmp();
    const b = tmp();
    mkdirSync(join(a, 'ref'));
    mkdirSync(join(b, 'ref'));
    writeFileSync(join(a, 'SKILL.md'), 'uno\ndos\n');
    writeFileSync(join(b, 'SKILL.md'), 'uno\r\ndos\r\n');
    writeFileSync(join(a, 'ref', 'x.md'), 'x');
    writeFileSync(join(b, 'ref', 'x.md'), 'x');
    expect(hashSkill(a)).toBe(hashSkill(b));
    writeFileSync(join(b, 'ref', 'x.md'), 'y');
    expect(hashSkill(a)).not.toBe(hashSkill(b));
  });

  it('refuses a broken lock and a pack without skills; reads licences', () => {
    const root = tmp();
    mkdirSync(join(root, '.radome'));
    expect(readLock(root)).toEqual({ version: 1, packs: {}, generated: [] });
    writeFileSync(join(root, '.radome', 'skills.lock.yaml'), 'version: 2\n');
    expect(() => readLock(root)).toThrow(SkillsError);
    expect(() =>
      installPack(root, { name: 'x', source: 'git:x', path: 'skills' }, tmp(), { commit: 'c' }),
    ).toThrow('no tiene skills');
    const repo = tmp();
    expect(licenseOf(repo)).toBeUndefined();
    writeFileSync(join(repo, 'LICENSE.md'), '\n# Apache License\n');
    expect(licenseOf(repo)).toBe('Apache License');
  });

  it('installs a third-party skill whose frontmatter is not YAML', () => {
    const root = tmp();
    const from = tmp();
    mkdirSync(join(from, 'raro'));
    writeFileSync(join(from, 'raro', 'SKILL.md'), '---\n: [\n---\n# raro\n');
    const r = installPack(
      root,
      { name: 'x', source: 'git:x', path: 'skills', include: ['raro', 'no'] },
      from,
      {
        commit: 'c',
      },
    );
    expect(Object.keys(r.entry.skills)).toEqual(['raro']);
    expect(r.missing).toEqual(['no']);
  });
});
