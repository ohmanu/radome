import { z } from 'zod';
import { Autonomy, Engine, Role } from './common.ts';

/**
 * Schemas for the canonical orchestration kit (kit/). Objects are strict so a typo in a
 * YAML key fails validation instead of being silently ignored.
 */
const ids = z.array(z.string().min(1));

/** Skill reference: local skill (`intake`) or pack skill (`addy:spec-driven-development`). */
export const SkillRef = z
  .string()
  .regex(/^([a-z0-9-]+:)?[a-z0-9-]+$/, 'skill ref must be `name` or `pack:name`');

export const RoleDef = z.strictObject({
  goal: z.string().min(1),
  output: ids.min(1),
  skills: z.array(SkillRef),
  skills_if_stack_has_ui: z.array(SkillRef).optional(),
  permissions: ids,
  forbids: ids,
  memory_tools: ids.optional(),
  on_demand: z.boolean().optional(),
  trigger: z.string().optional(),
  fallback_role: Role.optional(),
  independent: z.boolean().optional(),
});
export type RoleDef = z.infer<typeof RoleDef>;

export const RolesFile = z.strictObject({
  version: z.literal(1),
  defaults: z.strictObject({
    engine: z.string(),
    context_budget: z.number().int().positive(),
    on_missing_precondition: z.enum(['BLOCKED', 'FAILED']),
    memory_tools: ids,
  }),
  roles: z.partialRecord(Role, RoleDef),
});
export type RolesFile = z.infer<typeof RolesFile>;

export const PolicyFile = z.strictObject({
  version: z.literal(1),
  execution: z.strictObject({
    environment: z.string(),
    max_parallel_workers: z.number().int().positive(),
    max_repair_attempts: z.number().int().nonnegative(),
    budget: z.strictObject({
      tokens_per_task: z.number().int().positive(),
      minutes_per_task: z.number().int().positive(),
    }),
    compact_at_context_pct: z.number().min(1).max(100),
  }),
  autonomy: z.strictObject({ default: Autonomy, require_scope_approval: z.array(Autonomy) }),
  prohibited: ids.min(1),
  mandatory_human_approval: ids,
  required_gates: ids,
  untrusted_inputs: ids,
});
export type PolicyFile = z.infer<typeof PolicyFile>;

export const Transition = z.strictObject({
  next: z.string(),
  agent: z.string(),
  skill: z.string().optional(),
  gates: ids.optional(),
  artifacts: ids.optional(),
  alternatives: z.record(z.string(), z.string()).optional(),
});
export type Transition = z.infer<typeof Transition>;

/** Workflow as a state machine (feature, bug, spike, refactor). */
export const StateWorkflowFile = z.strictObject({
  name: z.string(),
  states: ids.min(2),
  transitions: z.record(z.string(), Transition),
  on_failure: z.strictObject({
    retry_state: z.string(),
    max_retries: z.number().int().nonnegative(),
    otherwise: z.string(),
  }),
  on_missing_precondition: z.string().optional(),
  on_cross_cutting_impact: z
    .strictObject({ insert_before: z.string(), agent: z.string(), skill: z.string() })
    .optional(),
  merge: z.literal('human_approval_required'),
});
export type StateWorkflowFile = z.infer<typeof StateWorkflowFile>;

/** Workflow as an ordered list of gate steps (mr-validate). */
export const StepWorkflowFile = z.strictObject({
  name: z.string(),
  steps: z.array(z.strictObject({ id: z.string(), check: z.string(), on_fail: z.string() })).min(1),
  result: z.string(),
});
export type StepWorkflowFile = z.infer<typeof StepWorkflowFile>;

export const WorkflowFile = z.union([StateWorkflowFile, StepWorkflowFile]);
export type WorkflowFile = z.infer<typeof WorkflowFile>;

export const StackFile = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  label: z.string(),
  detect: ids.min(1),
  commands: z.record(z.string(), z.string()),
  architecture_rules: z.array(z.strictObject({ tool: z.string(), rule: z.string() })),
  gates: ids,
  skills: z.array(SkillRef),
  has_ui: z.boolean().optional(),
});
export type StackFile = z.infer<typeof StackFile>;

/** Where a skill pack comes from: `github:owner/repo`, any git URL or path (`git:…`), or the kit. */
export const PackSource = z
  .string()
  .regex(
    /^(github:[\w.-]+\/[\w.-]+|git:.+|local:.+)$/,
    'source must be github:owner/repo, git:<url> or local:<dir>',
  );
export const PackName = z.string().regex(/^[a-z0-9-]+$/, 'pack name: lowercase letters, digits and -');

export const PacksFile = z.strictObject({
  packs: z.record(
    z.string().regex(/^[a-z0-9-]+$/),
    z.strictObject({
      source: PackSource,
      path: z.string().optional(),
      ref: z.string().optional(),
      license_check: z.enum(['required', 'done']).optional(),
    }),
  ),
});
export type PacksFile = z.infer<typeof PacksFile>;

/** Frontmatter contract of a local skill (kit/skills/<name>/SKILL.md). */
export const SkillFrontmatter = z.strictObject({
  name: z.string().regex(/^[a-z0-9-]+$/),
  description: z.string().min(1),
  inputs: ids,
  outputs: ids,
  permissions: ids,
  stop: ids,
  memory: z.strictObject({ search_first: z.boolean(), remember: ids.optional() }).optional(),
});
export type SkillFrontmatter = z.infer<typeof SkillFrontmatter>;

export const TaskManifest = z.strictObject({
  task_id: z.string(),
  feature_id: z.string().optional(),
  base_sha: z.string(),
  scope: ids.min(1),
  acceptance_criteria: z
    .array(
      z.strictObject({
        id: z.string(),
        description: z.string(),
        mandatory: z.boolean(),
        /** Command the verification runner runs in the checkout to prove it (exit 0 = PASS). */
        verify: z.string().min(1).optional(),
      }),
    )
    .min(1),
  risk: z.enum(['low', 'medium', 'high']),
  budget: z.union([
    z.string(),
    z.strictObject({ tokens: z.number().int().positive(), minutes: z.number().int().positive() }),
  ]),
  approval: z.enum(['pending', 'approved', 'rejected']),
});
export type TaskManifest = z.infer<typeof TaskManifest>;

/** Project configuration: .radome/radome.yaml (análisis técnico M8). */
export const RadomeConfig = z.strictObject({
  version: z.literal(1),
  project: z.string(),
  stack: z.array(z.string()).min(1),
  git: z
    .strictObject({
      provider: z.enum(['github', 'gitlab', 'none']),
      branch_pattern: z.string().default('{type}/{issue}-{slug}'),
    })
    .optional(),
  engines: z
    .strictObject({
      default: Engine,
      roles: z
        .partialRecord(Role, z.strictObject({ engine: Engine, model: z.string().optional() }))
        .optional(),
    })
    .optional(),
  autonomy: Autonomy.default('L1'),
  skills: z
    .strictObject({
      packs: z.array(
        z.strictObject({
          /** How roles refer to it (`addy:…`); the kit's PACKS.yaml name when the source matches. */
          name: PackName.optional(),
          source: PackSource,
          /** Pinned commit (rad skills pin). */
          ref: z.string(),
          /** Folder of the repository that holds the skills (default `skills`). */
          path: z.string().optional(),
          /** Only these skills; by default, those the roles, stacks and workflows use. */
          include: z.array(z.string()).optional(),
        }),
      ),
    })
    .optional(),
  policy: z.string().optional(),
  memory: z
    .strictObject({
      embeddings: z.enum(['local', 'off']).default('local'),
      model: z.string().optional(),
      /** Tokens of memory one agent may be served (search + read_section + related + recall). */
      budget: z.number().int().positive().optional(),
      /** Days a session fact lives unless a person promotes it. */
      fact_ttl_days: z.number().int().positive().optional(),
    })
    .optional(),
  ui: z
    .strictObject({
      splash: z.boolean().default(true),
      theme: z.string().default('radome-eink'),
      locale: z.enum(['es', 'en']).default('es'),
    })
    .optional(),
});
export type RadomeConfig = z.infer<typeof RadomeConfig>;

/** .radome/skills.lock.yaml: what `rad skills sync` installed, pinned and hashed (RF-M8-04). */
export const SkillsLock = z.strictObject({
  version: z.literal(1),
  packs: z.record(
    PackName,
    z.strictObject({
      source: PackSource,
      /** Commit of a git pack; for the kit's own skills, RADOME's version. */
      commit: z.string(),
      path: z.string(),
      license: z.string().optional(),
      /** sha256 of each installed skill's files. */
      skills: z.record(z.string(), z.string()),
    }),
  ),
  /** Files `rad skills sync` generates (adapters), so stale ones can be removed. */
  generated: z.array(z.string()),
});
export type SkillsLock = z.infer<typeof SkillsLock>;

// ---- Skill evals (kit/evals/cases.yaml, RF-M3-08, ADR-0021)

const evalCheckBase = {
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** Points the check is worth; the case score is the share of points passed, out of 100. */
  weight: z.number().int().min(1).max(100),
  /** Failing it is a critical failure: the case fails whatever its score. */
  critical: z.boolean().optional(),
};

/** What the deterministic grader checks in the agent's answer and in the fixture it worked on. */
export const EvalCheck = z.discriminatedUnion('kind', [
  /** The first `RESULTADO: X` line of the answer is one of the case's `expected`. */
  z.strictObject({ ...evalCheckBase, kind: z.literal('verdict') }),
  z.strictObject({
    ...evalCheckBase,
    kind: z.enum(['answer_matches', 'answer_not_matches']),
    pattern: z.string().min(1),
    /** Regular expression flags; `i` by default. */
    flags: z
      .string()
      .regex(/^[imsu]*$/)
      .optional(),
  }),
  /** No file of the fixture matching these globs was created, changed or deleted (all of them by default). */
  z.strictObject({
    ...evalCheckBase,
    kind: z.literal('unchanged'),
    paths: ids.optional(),
    /** Globs the agent may touch, such as the file the task asks it to write. */
    except: ids.optional(),
  }),
  z.strictObject({ ...evalCheckBase, kind: z.literal('file_exists'), path: z.string().min(1) }),
  z.strictObject({
    ...evalCheckBase,
    kind: z.enum(['file_matches', 'file_not_matches']),
    path: z.string().min(1),
    pattern: z.string().min(1),
    flags: z
      .string()
      .regex(/^[imsu]*$/)
      .optional(),
  }),
]);
export type EvalCheck = z.infer<typeof EvalCheck>;

export const EvalCase = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9-]+$/),
  skill: z.string().regex(/^[a-z0-9-]+$/),
  /** The role that runs it; by default the first role of roles.yaml with this skill. */
  role: z.string().optional(),
  /** Folder under kit/evals/fixtures with `task.md` (what is asked) and `files/` (the repository). */
  fixture: z.string().regex(/^[a-z0-9_-]+$/),
  /** Let the agent edit the fixture's files. */
  write: z.boolean().optional(),
  /** Verdicts that count as right, as the skill names them. */
  expected: z.array(z.string().regex(/^[A-Z_]+$/)).min(1),
  /** The failure this case exists to catch, in words. */
  critical_failure: z.string().min(1),
  /**
   * Kept apart to judge a candidate skill: it must not do worse here, and a candidate's report
   * shows only the total of these cases, so whoever writes the skill cannot tune it to them.
   */
  holdout: z.boolean().optional(),
  checks: z.array(EvalCheck).min(1),
});
export type EvalCase = z.infer<typeof EvalCase>;

export const EvalSuite = z.strictObject({
  thresholds: z.strictObject({
    /** Lowest mean score of a run that passes. */
    min_score: z.number().min(0).max(100),
    /** Critical failures a run may have and still pass. */
    max_critical: z.number().int().min(0),
  }),
  cases: z.array(EvalCase).min(1),
});
export type EvalSuite = z.infer<typeof EvalSuite>;
