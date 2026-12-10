import { z } from 'zod';
import { GateStatus } from './common.ts';

/**
 * Git, tasks and merge requests (M4). RADOME drives git and the forges' official CLIs
 * (gh, glab) with the user's own sign-in (ADR-0007); these are the shapes it hands clients.
 */
export const Forge = z.enum(['github', 'gitlab', 'none']);
export type Forge = z.infer<typeof Forge>;

export const RepoStatus = z.object({
  /** Top of this checkout (a linked worktree has its own). */
  root: z.string(),
  /** The main checkout, where `.radome/tasks/` and the worktrees live. */
  mainRoot: z.string(),
  /** This checkout is a linked worktree. */
  worktree: z.boolean(),
  /** Null when HEAD is detached. */
  branch: z.string().nullable(),
  head: z.string(),
  upstream: z.string().optional(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  /** Changed, staged or untracked paths. */
  dirty: z.number().int().nonnegative(),
  defaultBranch: z.string(),
  forge: Forge,
  /** `owner/repo` (GitHub) or `group/project` (GitLab). */
  remote: z.string().optional(),
});
export type RepoStatus = z.infer<typeof RepoStatus>;

export const MrRef = z.object({
  number: z.number().int().positive(),
  url: z.string(),
  state: z.enum(['open', 'closed', 'merged']),
  draft: z.boolean(),
});
export type MrRef = z.infer<typeof MrRef>;

export const Branch = z.object({
  /** `feat/12-login` or `origin/feat/12-login`. */
  name: z.string(),
  remote: z.boolean(),
  head: z.string(),
  current: z.boolean(),
  upstream: z.string().optional(),
  ahead: z.number().int().nonnegative().optional(),
  behind: z.number().int().nonnegative().optional(),
  /** The upstream branch was deleted. */
  gone: z.boolean().optional(),
  /** Checked out in this worktree. */
  worktree: z.string().optional(),
  mr: MrRef.optional(),
});
export type Branch = z.infer<typeof Branch>;

export const Worktree = z.object({
  path: z.string(),
  head: z.string(),
  branch: z.string().optional(),
  main: z.boolean(),
  locked: z.boolean().optional(),
  prunable: z.boolean().optional(),
});
export type Worktree = z.infer<typeof Worktree>;

/** One row of the branch graph, laid out in lanes (análisis técnico M4). */
export const GraphRow = z.object({
  sha: z.string(),
  short: z.string(),
  parents: z.array(z.string()),
  /** Decorations: `HEAD -> main`, `origin/main`, `tag: v1`. */
  refs: z.array(z.string()),
  author: z.string(),
  date: z.string(),
  subject: z.string(),
  lane: z.number().int().nonnegative(),
  /** Lines to the next row: from a lane in this row to a lane in the next. */
  edges: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])),
});
export type GraphRow = z.infer<typeof GraphRow>;

export const TaskSource = z.enum(['github', 'gitlab', 'local']);
export type TaskSource = z.infer<typeof TaskSource>;

/** Conventional kind of change: the `{type}` of the branch pattern. */
export const TaskType = z.enum(['feat', 'fix', 'docs', 'refactor', 'chore', 'spike']);
export type TaskType = z.infer<typeof TaskType>;

/** An issue of the forge or a local task in `.radome/tasks/`. */
export const Task = z.object({
  /** `123` for an issue, `L1` for a local task. */
  id: z.string(),
  source: TaskSource,
  title: z.string(),
  /** Untrusted input when it comes from an issue (policy: untrusted_inputs). */
  body: z.string(),
  state: z.enum(['open', 'closed']),
  type: TaskType,
  labels: z.array(z.string()),
  milestone: z.string().optional(),
  assignees: z.array(z.string()),
  url: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type Task = z.infer<typeof Task>;

export const TaskFilter = z.object({
  label: z.string().optional(),
  milestone: z.string().optional(),
  assignee: z.string().optional(),
  state: z.enum(['open', 'closed', 'all']).optional(),
  source: z.enum(['forge', 'local', 'all']).optional(),
  search: z.string().optional(),
});
export type TaskFilter = z.infer<typeof TaskFilter>;

/** What the analysis and verification leave in `.radome/tasks/<id>/` of the task's worktree. */
export const TaskArtifact = z.object({
  kind: z.enum(['brief', 'plan', 'task-manifest', 'evidence', 'review']),
  path: z.string(),
  exists: z.boolean(),
});
export type TaskArtifact = z.infer<typeof TaskArtifact>;

export const CheckRun = z.object({
  name: z.string(),
  status: z.enum(['pass', 'fail', 'pending', 'skipped']),
  url: z.string().optional(),
});
export type CheckRun = z.infer<typeof CheckRun>;

export const MergeRequest = MrRef.extend({
  title: z.string(),
  head: z.string(),
  base: z.string(),
  headSha: z.string().optional(),
  author: z.string().optional(),
  /** Null when the forge asks for no review. */
  reviewDecision: z.enum(['approved', 'changes_requested', 'review_required']).nullable(),
  mergeable: z.enum(['mergeable', 'conflicting', 'unknown']),
  checks: z.array(CheckRun),
});
export type MergeRequest = z.infer<typeof MergeRequest>;

/** One step of `rad mr validate` (kit/workflows/mr-validate.yaml). */
export const MrStep = z.object({
  id: z.string(),
  check: z.string(),
  status: GateStatus,
  /** Why, in a sentence. */
  detail: z.string(),
  /** What to do next when it is not PASS. */
  action: z.string().optional(),
});
export type MrStep = z.infer<typeof MrStep>;

/** The task a session works on (RF-M4-04): shown in the rail and in `rad status`. */
export const SessionTask = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string().optional(),
  branch: z.string().optional(),
});
export type SessionTask = z.infer<typeof SessionTask>;
