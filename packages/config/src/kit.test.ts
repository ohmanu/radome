import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { frontmatter, loadKit } from './kit.ts';

const KIT = fileURLToPath(new URL('../../../kit/', import.meta.url));
const tmp: string[] = [];
function copyKit(): string {
  const d = mkdtempSync(join(tmpdir(), 'radome-kit-'));
  tmp.push(d);
  cpSync(KIT, d, { recursive: true });
  return d;
}
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('loadKit on the real kit', () => {
  const { kit, problems, ok } = loadKit(KIT);
  it('has no errors', () => {
    expect(problems.filter((p) => p.level === 'error')).toEqual([]);
    expect(ok).toBe(true);
  });
  it('loads every piece', () => {
    expect(Object.keys(kit.roles?.roles ?? {})).toContain('orchestrator');
    expect(Object.keys(kit.workflows).sort()).toEqual(['bug', 'feature', 'mr-validate', 'refactor', 'spike']);
    expect(Object.keys(kit.stacks)).toContain('node-ts');
    expect(Object.keys(kit.skills)).toContain('intake');
    expect(kit.policy?.autonomy.default).toBe('L1');
  });
  it('warns about unpinned packs', () => {
    expect(problems.filter((p) => p.level === 'warning').map((p) => p.message)).toEqual(
      expect.arrayContaining([expect.stringContaining('pack addy is not pinned')]),
    );
  });
});

describe('loadKit detects broken kits', () => {
  it('reports schema errors with file and path', () => {
    const d = copyKit();
    writeFileSync(join(d, 'policy.yaml'), 'version: 1\nexecution: {}\n');
    const r = loadKit(d);
    expect(r.ok).toBe(false);
    expect(
      r.problems.some((p) => p.file === 'policy.yaml' && p.message.startsWith('execution.environment')),
    ).toBe(true);
  });

  it('reports unknown skills, agents and states', () => {
    const d = copyKit();
    writeFileSync(
      join(d, 'workflows', 'spike.yaml'),
      [
        'name: spike',
        'states: [NEW, DONE, BLOCKED]',
        'transitions:',
        '  NEW: { next: DONE, agent: wizard, skill: summon }',
        '  DONE: { next: LIMBO, agent: analyst }',
        'on_failure: { retry_state: NEW, max_retries: 1, otherwise: BLOCKED }',
        'on_cross_cutting_impact: { insert_before: DONE, agent: druid, skill: "nope:thing" }',
        'merge: human_approval_required',
      ].join('\n'),
    );
    const msgs = loadKit(d).problems.map((p) => `${p.file}: ${p.message}`);
    expect(msgs).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/spike.yaml: workflow spike: transitions.DONE.next: unknown state LIMBO/),
        'workflows/spike.yaml: transitions.NEW: unknown agent wizard',
        'workflows/spike.yaml: transitions.NEW: local skill "summon" not found in skills/',
        'workflows/spike.yaml: on_cross_cutting_impact: unknown agent druid',
        'workflows/spike.yaml: on_cross_cutting_impact: unknown skill pack "nope" in nope:thing',
      ]),
    );
  });

  it('checks names against files and folders, and invalid YAML', () => {
    const d = copyKit();
    writeFileSync(
      join(d, 'stacks', 'node-ts.yaml'),
      'id: other\nlabel: x\ndetect: [a]\ncommands: {}\narchitecture_rules: []\ngates: []\nskills: []\n',
    );
    writeFileSync(
      join(d, 'skills', 'intake', 'SKILL.md'),
      '---\nname: wrong\ndescription: d\ninputs: []\noutputs: []\npermissions: []\nstop: []\n---\n',
    );
    writeFileSync(join(d, 'roles.yaml'), 'version: 1\nroles: [unclosed');
    writeFileSync(
      join(d, 'workflows', 'feature.yaml'),
      'name: feature\nsteps: [{ id: a, check: b, on_fail: c }]\nresult: OK\n',
    );
    writeFileSync(join(d, 'workflows', 'bug.yaml'), 'name: [broken');
    const msgs = loadKit(d).problems.map((p) => `${p.file}: ${p.message}`);
    expect(msgs).toEqual(
      expect.arrayContaining([
        'stacks/node-ts.yaml: id "other" does not match file name',
        'skills/intake/SKILL.md: name "wrong" does not match folder "intake"',
        expect.stringMatching(/^roles.yaml: invalid YAML/),
        expect.stringMatching(/^workflows\/bug.yaml: invalid YAML/),
      ]),
    );
  });

  it('reports missing files', () => {
    const d = copyKit();
    rmSync(join(d, 'policy.yaml'));
    rmSync(join(d, 'skills', 'intake', 'SKILL.md'));
    const msgs = loadKit(d).problems.map((p) => `${p.file}: ${p.message}`);
    expect(msgs).toEqual(
      expect.arrayContaining(['policy.yaml: file not found', 'skills/intake/SKILL.md: file not found']),
    );
  });
});

describe('frontmatter', () => {
  it('parses YAML between --- fences and returns undefined otherwise', () => {
    expect(frontmatter('---\nname: x\n---\n# body')).toEqual({ name: 'x' });
    expect(frontmatter('# no frontmatter')).toBeUndefined();
  });
});
