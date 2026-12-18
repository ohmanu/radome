import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SkillsLock } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import { loadKit } from './kit.ts';
import { defaultKitDir } from './project.ts';
import { roleSkills } from './skills.ts';

const roles = loadKit(defaultKitDir()).kit.roles!;
const lock = (packs: SkillsLock['packs']): SkillsLock => ({ version: 1, packs, generated: [] });

describe('roleSkills', () => {
  it('AC1: returns installed role skills with normalized pack refs and project paths', () => {
    const root = mkdtempSync(join(tmpdir(), 'radome-role-skills-'));
    try {
      const installed = lock({
        radome: {
          source: 'local:kit/skills',
          commit: 'v1',
          path: 'skills',
          skills: { 'implement-feature': 'sha', intake: 'sha' },
        },
        addy: {
          source: 'github:addyosmani/agent-skills',
          commit: 'abc',
          path: 'skills',
          skills: { 'test-driven-development': 'sha' },
        },
      });
      for (const [pack, name] of [
        ['radome', 'implement-feature'],
        ['addy', 'test-driven-development'],
      ] as const) {
        const dir = join(root, '.radome', 'skills', pack, name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'SKILL.md'), `# ${name}\n`);
      }
      const result = roleSkills(roles, installed, 'backend', { root, hasUi: false });
      expect(result).toEqual([
        {
          ref: 'radome:implement-feature',
          pack: 'radome',
          name: 'implement-feature',
          path: '.radome/skills/radome/implement-feature/SKILL.md',
        },
        {
          ref: 'addy:test-driven-development',
          pack: 'addy',
          name: 'test-driven-development',
          path: '.radome/skills/addy/test-driven-development/SKILL.md',
        },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('AC2: omits unlocked, missing-on-disk, and skills belonging only to another role', () => {
    const installed = lock({
      radome: {
        source: 'local:kit/skills',
        commit: 'v1',
        path: 'skills',
        skills: { 'implement-feature': 'sha', intake: 'sha', 'review-change': 'sha' },
      },
      addy: {
        source: 'github:addyosmani/agent-skills',
        commit: 'abc',
        path: 'skills',
        skills: { 'test-driven-development': 'sha' },
      },
    });
    const result = roleSkills(roles, installed, 'backend', {
      root: '.',
      hasUi: false,
      exists: (path) =>
        path.endsWith('/implement-feature/SKILL.md') ||
        path.endsWith('/incremental-implementation/SKILL.md') ||
        path.endsWith('/review-change/SKILL.md') ||
        path.endsWith('/intake/SKILL.md'),
    });
    expect(result.map((s) => s.name)).toEqual(['implement-feature']);
    expect(roleSkills(roles, lock({}), 'backend', { root: '.', hasUi: false, exists: () => true })).toEqual(
      [],
    );
    expect(
      roleSkills(undefined, installed, 'backend', { root: '.', hasUi: false, exists: () => true }),
    ).toEqual([]);
  });

  it('includes conditional skills only for projects with UI', () => {
    const installed = lock({
      radome: {
        source: 'local:kit/skills',
        commit: 'v1',
        path: 'skills',
        skills: { 'implement-feature': 'sha' },
      },
      emil: {
        source: 'github:emilkowalski/skills',
        commit: 'abc',
        path: 'skills',
        skills: { 'emil-design-eng': 'sha' },
      },
    });
    const exists = (path: string) => path.includes('implement-feature') || path.includes('emil-design-eng');
    expect(
      roleSkills(roles, installed, 'frontend', { root: '.', hasUi: false, exists }).map((s) => s.name),
    ).toEqual(['implement-feature']);
    expect(
      roleSkills(roles, installed, 'frontend', { root: '.', hasUi: true, exists }).map((s) => s.name),
    ).toContain('emil-design-eng');
  });
});
