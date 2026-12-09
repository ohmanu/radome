import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadKit, type Kit } from './kit.ts';
import type { ProjectError } from './project.ts';
import {
  composeStacks,
  defaultKitDir,
  detectStacks,
  findProjectRoot,
  initProject,
  loadProject,
  setConfigValue,
} from './project.ts';

let kit: Kit;
const dirs: string[] = [];
const tmp = (files: string[] = []) => {
  const d = mkdtempSync(join(tmpdir(), 'radome-proj-'));
  dirs.push(d);
  for (const f of files) writeFileSync(join(d, f), '');
  return d;
};
const kind = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as ProjectError).kind;
  }
  return 'ok';
};

beforeAll(() => {
  const r = loadKit(defaultKitDir());
  expect(r.ok).toBe(true);
  kit = r.kit;
});
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('detectStacks / composeStacks', () => {
  it('detects profiles by their markers, including globs', () => {
    expect(detectStacks(tmp(['package.json', 'tsconfig.json', 'vite.config.ts']), kit)).toEqual([
      'node-ts',
      'react-vite',
    ]);
    expect(detectStacks(tmp(['App.xcodeproj']), kit)).toEqual(['swift-ios']);
    expect(detectStacks(tmp(), kit)).toEqual([]);
    expect(detectStacks(join(tmp(), 'missing'), kit)).toEqual([]);
  });

  it('keeps commands per stack and merges gates and skills', () => {
    const c = composeStacks(kit, ['node-ts', 'react-vite']);
    expect(Object.keys(c.commands)).toEqual(['node-ts', 'react-vite']);
    expect(new Set(c.gates).size).toBe(c.gates.length);
    expect(c.hasUi).toBe(true);
    expect(composeStacks(kit, ['node-ts']).hasUi).toBe(false);
    expect(kind(() => composeStacks(kit, ['cobol']))).toBe('unknown_stack');
  });

  it('honours RADOME_KIT', () => {
    expect(defaultKitDir({ RADOME_KIT: 'X:/kit' })).toBe('X:/kit');
  });
});

describe('rad init', () => {
  it('writes a valid .radome/ that loads and composes', () => {
    const d = tmp();
    const r = initProject(d, kit, { stack: ['node-ts'], engine: 'copilot', project: 'demo' });
    expect(r).toMatchObject({ stack: ['node-ts'], detected: false });
    expect(r.files.every(existsSync)).toBe(true);
    const p = loadProject(d, kit);
    expect(p.config).toMatchObject({
      version: 1,
      project: 'demo',
      stack: ['node-ts'],
      engines: { default: 'copilot' },
      autonomy: 'L1',
    });
    expect(p.composed.stacks).toEqual(['node-ts']);
    expect(readFileSync(join(d, '.radome', '.gitignore'), 'utf8')).toContain('worktrees/');
  });

  it('detects the stack when none is given and refuses to overwrite without --force', () => {
    const d = tmp(['pyproject.toml']);
    expect(initProject(d, kit)).toMatchObject({ stack: ['python-fastapi'], detected: true });
    expect(kind(() => initProject(d, kit))).toBe('exists');
    expect(initProject(d, kit, { force: true, stack: ['node-ts'] }).stack).toEqual(['node-ts']);
  });

  it('fails clearly without a recognisable or known stack', () => {
    expect(kind(() => initProject(tmp(), kit))).toBe('no_stack');
    expect(kind(() => initProject(tmp(), kit, { stack: ['cobol'] }))).toBe('unknown_stack');
  });
});

describe('loadProject / setConfigValue', () => {
  it('finds the project from a subfolder and edits keys keeping comments', () => {
    const d = tmp();
    initProject(d, kit, { stack: ['node-ts'] });
    const sub = join(d, 'src', 'deep');
    mkdirSync(sub, { recursive: true });
    expect(findProjectRoot(sub)).toBe(d);
    const p = setConfigValue(sub, kit, 'autonomy', 'L2');
    expect(p.config.autonomy).toBe('L2');
    setConfigValue(d, kit, 'stack', '[node-ts, react-vite]');
    const text = readFileSync(join(d, '.radome', 'radome.yaml'), 'utf8');
    expect(text).toContain('# Autonomía');
    expect(loadProject(d, kit).composed.hasUi).toBe(true);
  });

  it('rejects values that break the schema and leaves the file untouched', () => {
    const d = tmp();
    initProject(d, kit, { stack: ['node-ts'] });
    const before = readFileSync(join(d, '.radome', 'radome.yaml'), 'utf8');
    expect(kind(() => setConfigValue(d, kit, 'autonomy', 'L9'))).toBe('invalid');
    expect(kind(() => setConfigValue(d, kit, 'stack', '[cobol]'))).toBe('unknown_stack');
    expect(readFileSync(join(d, '.radome', 'radome.yaml'), 'utf8')).toBe(before);
  });

  it('reports missing and broken configuration', () => {
    expect(kind(() => loadProject(tmp(), kit))).toBe('not_found');
    const d = tmp();
    mkdirSync(join(d, '.radome'));
    writeFileSync(join(d, '.radome', 'radome.yaml'), 'version: [');
    expect(kind(() => loadProject(d, kit))).toBe('invalid');
    writeFileSync(join(d, '.radome', 'radome.yaml'), 'version: 2\n');
    expect(kind(() => loadProject(d, kit))).toBe('invalid');
  });
});
