import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { compileWorkflow, evalRole, WorkflowError } from '@radome/core';
import {
  EvalSuite,
  PacksFile,
  PolicyFile,
  RolesFile,
  SkillFrontmatter,
  StackFile,
  StateWorkflowFile,
  StepWorkflowFile,
  type RoleDef,
} from '@radome/protocol';
import { parse as parseYaml } from 'yaml';
import type { z } from 'zod';

export interface Problem {
  level: 'error' | 'warning';
  file: string;
  message: string;
}

export interface Kit {
  roles: RolesFile | undefined;
  policy: PolicyFile | undefined;
  packs: PacksFile | undefined;
  stacks: Record<string, StackFile>;
  workflows: Record<string, StateWorkflowFile | StepWorkflowFile>;
  skills: Record<string, SkillFrontmatter>;
  /** evals/cases.yaml, if the kit has it. */
  evals: EvalSuite | undefined;
}

export interface KitReport {
  kit: Kit;
  problems: Problem[];
  ok: boolean;
}

const WORKERS = '${manifest.workers}';

/** Split a Markdown file with YAML frontmatter. */
export function frontmatter(text: string): unknown {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  return m ? parseYaml(m[1] as string) : undefined;
}

/** Load and validate the canonical kit directory (default: ./kit). */
export function loadKit(dir: string): KitReport {
  const problems: Problem[] = [];
  const kit: Kit = {
    roles: undefined,
    policy: undefined,
    packs: undefined,
    stacks: {},
    workflows: {},
    skills: {},
    evals: undefined,
  };
  const err = (file: string, message: string) => problems.push({ level: 'error', file, message });
  const warn = (file: string, message: string) => problems.push({ level: 'warning', file, message });

  function read<S extends z.ZodType>(rel: string, schema: S, raw?: unknown): z.infer<S> | undefined {
    let data = raw;
    if (raw === undefined) {
      const path = join(dir, rel);
      if (!existsSync(path)) {
        err(rel, 'file not found');
        return undefined;
      }
      try {
        data = parseYaml(readFileSync(path, 'utf8'));
      } catch (e) {
        err(rel, `invalid YAML: ${(e as Error).message.split('\n')[0]}`);
        return undefined;
      }
    }
    const r = schema.safeParse(data);
    if (!r.success) {
      for (const i of r.error.issues) err(rel, `${i.path.join('.') || '(root)'}: ${i.message}`);
      return undefined;
    }
    return r.data;
  }

  kit.roles = read('roles.yaml', RolesFile);
  kit.policy = read('policy.yaml', PolicyFile);
  kit.packs = read('skills/PACKS.yaml', PacksFile);

  const skillsDir = join(dir, 'skills');
  if (existsSync(skillsDir)) {
    for (const name of readdirSync(skillsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)) {
      const rel = `skills/${name}/SKILL.md`;
      const path = join(dir, rel);
      if (!existsSync(path)) {
        err(rel, 'file not found');
        continue;
      }
      const fm = read(rel, SkillFrontmatter, frontmatter(readFileSync(path, 'utf8')) ?? null);
      if (fm) {
        if (fm.name !== name) err(rel, `name "${fm.name}" does not match folder "${name}"`);
        kit.skills[name] = fm;
      }
    }
  }

  for (const file of listYaml(join(dir, 'stacks'))) {
    const rel = `stacks/${file}`;
    const s = read(rel, StackFile);
    if (!s) continue;
    if (s.id !== basename(file, '.yaml')) err(rel, `id "${s.id}" does not match file name`);
    kit.stacks[s.id] = s;
  }

  for (const file of listYaml(join(dir, 'workflows'))) {
    const rel = `workflows/${file}`;
    const raw = (() => {
      try {
        return parseYaml(readFileSync(join(dir, rel), 'utf8')) as Record<string, unknown>;
      } catch (e) {
        err(rel, `invalid YAML: ${(e as Error).message.split('\n')[0]}`);
        return undefined;
      }
    })();
    if (!raw) continue;
    const wf = 'steps' in raw ? read(rel, StepWorkflowFile, raw) : read(rel, StateWorkflowFile, raw);
    if (!wf) continue;
    if (wf.name !== basename(file, '.yaml')) err(rel, `name "${wf.name}" does not match file name`);
    kit.workflows[wf.name] = wf;
    if ('states' in wf) {
      try {
        compileWorkflow(wf);
      } catch (e) {
        if (e instanceof WorkflowError) err(rel, e.message);
        else throw e;
      }
    }
  }

  // ---- cross references
  const packs = kit.packs?.packs ?? {};
  for (const [name, p] of Object.entries(packs)) {
    if (p.source.startsWith('github:') && (!p.ref || p.ref === 'PIN_ME'))
      warn('skills/PACKS.yaml', `pack ${name} is not pinned to a commit (rad skills pin)`);
  }
  const checkSkill = (file: string, where: string, ref: string) => {
    const [pack, skill] = ref.includes(':') ? ref.split(':') : [undefined, ref];
    if (pack !== undefined) {
      if (!packs[pack]) err(file, `${where}: unknown skill pack "${pack}" in ${ref}`);
    } else if (!kit.skills[skill as string])
      err(file, `${where}: local skill "${skill}" not found in skills/`);
  };
  const roleNames = new Set(Object.keys(kit.roles?.roles ?? {}));
  for (const [role, def] of Object.entries(kit.roles?.roles ?? {}) as [string, RoleDef][]) {
    for (const s of [...def.skills, ...(def.skills_if_stack_has_ui ?? [])])
      checkSkill('roles.yaml', `roles.${role}`, s);
    if (def.fallback_role && !roleNames.has(def.fallback_role))
      err('roles.yaml', `roles.${role}: unknown fallback_role ${def.fallback_role}`);
  }
  for (const s of Object.values(kit.stacks))
    for (const ref of s.skills) checkSkill(`stacks/${s.id}.yaml`, 'skills', ref);
  for (const wf of Object.values(kit.workflows)) {
    if (!('states' in wf)) continue;
    const file = `workflows/${wf.name}.yaml`;
    for (const [state, t] of Object.entries(wf.transitions)) {
      if (t.agent !== WORKERS && kit.roles && !roleNames.has(t.agent))
        err(file, `transitions.${state}: unknown agent ${t.agent}`);
      if (t.skill) checkSkill(file, `transitions.${state}`, t.skill);
    }
    const cc = wf.on_cross_cutting_impact;
    if (cc) {
      if (kit.roles && !roleNames.has(cc.agent))
        err(file, `on_cross_cutting_impact: unknown agent ${cc.agent}`);
      checkSkill(file, 'on_cross_cutting_impact', cc.skill);
    }
  }

  if (existsSync(join(dir, 'evals', 'cases.yaml'))) {
    kit.evals = read('evals/cases.yaml', EvalSuite);
    const file = 'evals/cases.yaml';
    const seen = new Set<string>();
    for (const c of kit.evals?.cases ?? []) {
      const at = `cases.${c.id}`;
      if (seen.has(c.id)) err(file, `${at}: duplicate case id`);
      seen.add(c.id);
      if (!kit.skills[c.skill]) err(file, `${at}: local skill "${c.skill}" not found in skills/`);
      const fixture = join(dir, 'evals', 'fixtures', c.fixture);
      if (!existsSync(join(fixture, 'task.md'))) err(file, `${at}: fixture ${c.fixture} has no task.md`);
      if (!existsSync(join(fixture, 'files'))) err(file, `${at}: fixture ${c.fixture} has no files/`);
      const role = evalRole(c, kit.roles);
      if (kit.roles && !role) err(file, `${at}: no role has the skill ${c.skill}`);
      else if (c.role && kit.roles && !roleNames.has(c.role)) err(file, `${at}: unknown role ${c.role}`);
      const ids = new Set<string>();
      for (const k of c.checks) {
        if (ids.has(k.id)) err(file, `${at}.${k.id}: duplicate check id`);
        ids.add(k.id);
        if ('pattern' in k)
          try {
            new RegExp(k.pattern, k.flags ?? 'i');
          } catch (e) {
            err(file, `${at}.${k.id}: invalid pattern: ${(e as Error).message}`);
          }
      }
      if (!c.checks.some((k) => k.critical))
        warn(file, `${at}: no critical check guards against ${c.critical_failure}`);
    }
  }

  return { kit, problems, ok: !problems.some((p) => p.level === 'error') };
}

function listYaml(d: string): string[] {
  return existsSync(d)
    ? readdirSync(d)
        .filter((f) => f.endsWith('.yaml'))
        .sort()
    : [];
}
