import { taskTypeFromLabels } from '@radome/core';
import type { CheckRun, MergeRequest, MrRef, Task, TaskFilter } from '@radome/protocol';
import { realExec, type Exec } from './exec.ts';

export type ForgeErrorKind = 'missing' | 'auth' | 'not_found' | 'failed';

export class ForgeError extends Error {
  readonly kind: ForgeErrorKind;
  constructor(kind: ForgeErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface NewMr {
  title: string;
  body: string;
  head: string;
  base: string;
  draft: boolean;
}

/** Issues and merge requests through the forge's official CLI, with the user's own sign-in. */
export interface ForgeClient {
  readonly kind: 'github' | 'gitlab';
  readonly cli: 'gh' | 'glab';
  issues(filter: TaskFilter, limit: number): Promise<Task[]>;
  issue(n: number): Promise<Task | undefined>;
  mrForBranch(branch: string): Promise<MergeRequest | null>;
  mr(n: number): Promise<MergeRequest | null>;
  /** Open MRs by source branch (for the branch list). */
  openMrs(): Promise<(MrRef & { head: string })[]>;
  createMr(m: NewMr): Promise<MergeRequest>;
  mrDiff(n: number): Promise<string>;
  /** Publish a comment; returns its URL (or the MR's). */
  comment(n: number, body: string): Promise<string>;
  /** The log of a failed check's steps, when the forge can give it ('' if not). */
  checkLog?(check: CheckRun): Promise<string>;
}

type J = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const arr = (v: unknown): J[] => (Array.isArray(v) ? (v as J[]) : []);

const INSTALL = {
  gh: 'gh no está instalado: winget install GitHub.cli',
  glab: 'glab no está instalado: winget install GLab.GLab',
};
const LOGIN = { gh: 'gh no tiene sesión: gh auth login', glab: 'glab no tiene sesión: glab auth login' };

abstract class CliForge {
  protected readonly exec: Exec;
  protected readonly cwd: string;
  abstract readonly cli: 'gh' | 'glab';

  constructor(cwd: string, exec: Exec) {
    this.cwd = cwd;
    this.exec = exec;
  }

  protected async run(args: string[], input?: string): Promise<string> {
    const r = await this.exec(this.cli, args, { cwd: this.cwd, input, timeoutMs: 60_000 });
    if (r.code === 0) return r.stdout;
    const msg = (r.stderr || r.stdout).trim();
    if (r.code === 127) throw new ForgeError('missing', INSTALL[this.cli]);
    if (/auth login|not logged|authenticat|401|token/i.test(msg))
      throw new ForgeError('auth', LOGIN[this.cli]);
    if (/not found|could not resolve|404|no (pull requests|merge requests?|issues?) found/i.test(msg))
      throw new ForgeError('not_found', msg.split('\n')[0] ?? 'no encontrado');
    throw new ForgeError(
      'failed',
      `${this.cli} ${args[0]} ${args[1] ?? ''}: ${msg.split('\n')[0] ?? `código ${r.code}`}`,
    );
  }

  protected async json(args: string[]): Promise<unknown> {
    const out = await this.run(args);
    try {
      return JSON.parse(out || 'null');
    } catch {
      throw new ForgeError('failed', `${this.cli} no devolvió JSON`);
    }
  }

  protected async orNull<T>(p: Promise<T>): Promise<T | null> {
    try {
      return await p;
    } catch (e) {
      if (e instanceof ForgeError && e.kind === 'not_found') return null;
      throw e;
    }
  }
}

// ---------------------------------------------------------------- GitHub (gh)

const GH_PR = [
  'number',
  'title',
  'url',
  'state',
  'isDraft',
  'headRefName',
  'baseRefName',
  'headRefOid',
  'author',
  'reviewDecision',
  'mergeable',
  'statusCheckRollup',
].join(',');
const GH_ISSUE = 'number,title,body,labels,milestone,assignees,state,url,createdAt,updatedAt';

export function ghCheck(c: J): CheckRun {
  const name = str(c['name']) ?? str(c['context']) ?? 'check';
  const url = str(c['detailsUrl']) ?? str(c['targetUrl']);
  let status: CheckRun['status'];
  if (c['__typename'] === 'StatusContext' || c['state'] !== undefined) {
    const s = String(c['state']).toUpperCase();
    status = s === 'SUCCESS' ? 'pass' : s === 'PENDING' || s === 'EXPECTED' ? 'pending' : 'fail';
  } else if (String(c['status']).toUpperCase() !== 'COMPLETED') status = 'pending';
  else {
    const k = String(c['conclusion']).toUpperCase();
    status = k === 'SUCCESS' ? 'pass' : k === 'SKIPPED' || k === 'NEUTRAL' ? 'skipped' : 'fail';
  }
  return { name, status, ...(url ? { url } : {}) };
}

export function ghMr(p: J): MergeRequest {
  const state = String(p['state']).toUpperCase();
  const decision = String(p['reviewDecision'] ?? '').toUpperCase();
  const mergeable = String(p['mergeable'] ?? '').toUpperCase();
  const author = str((p['author'] as J | undefined)?.['login']);
  const sha = str(p['headRefOid']);
  return {
    number: Number(p['number']),
    url: String(p['url']),
    state: state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : 'open',
    draft: p['isDraft'] === true,
    title: String(p['title'] ?? ''),
    head: String(p['headRefName'] ?? ''),
    base: String(p['baseRefName'] ?? ''),
    ...(sha ? { headSha: sha } : {}),
    ...(author ? { author } : {}),
    reviewDecision:
      decision === 'APPROVED'
        ? 'approved'
        : decision === 'CHANGES_REQUESTED'
          ? 'changes_requested'
          : decision === 'REVIEW_REQUIRED'
            ? 'review_required'
            : null,
    mergeable:
      mergeable === 'MERGEABLE' ? 'mergeable' : mergeable === 'CONFLICTING' ? 'conflicting' : 'unknown',
    checks: arr(p['statusCheckRollup']).map(ghCheck),
  };
}

export function ghIssue(i: J): Task {
  const labels = arr(i['labels']).map((l) => String(l['name']));
  const milestone = str((i['milestone'] as J | null | undefined)?.['title']);
  const url = str(i['url']);
  const createdAt = str(i['createdAt']);
  const updatedAt = str(i['updatedAt']);
  return {
    id: String(i['number']),
    source: 'github',
    title: String(i['title'] ?? ''),
    body: String(i['body'] ?? ''),
    state: String(i['state']).toUpperCase() === 'CLOSED' ? 'closed' : 'open',
    type: taskTypeFromLabels(labels),
    labels,
    ...(milestone ? { milestone } : {}),
    assignees: arr(i['assignees']).map((a) => String(a['login'])),
    ...(url ? { url } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export class GitHubForge extends CliForge implements ForgeClient {
  readonly kind = 'github' as const;
  readonly cli = 'gh' as const;

  async issues(f: TaskFilter, limit: number): Promise<Task[]> {
    const args = [
      'issue',
      'list',
      '--json',
      GH_ISSUE,
      '--limit',
      String(limit),
      '--state',
      f.state ?? 'open',
    ];
    if (f.label) args.push('--label', f.label);
    if (f.milestone) args.push('--milestone', f.milestone);
    if (f.assignee) args.push('--assignee', f.assignee);
    if (f.search) args.push('--search', f.search);
    return arr(await this.json(args)).map(ghIssue);
  }

  async issue(n: number): Promise<Task | undefined> {
    const i = await this.orNull(this.json(['issue', 'view', String(n), '--json', GH_ISSUE]));
    return i ? ghIssue(i as J) : undefined;
  }

  async mrForBranch(branch: string): Promise<MergeRequest | null> {
    const list = arr(
      await this.json(['pr', 'list', '--head', branch, '--state', 'all', '--json', GH_PR, '--limit', '5']),
    ).map(ghMr);
    return list.find((m) => m.state === 'open') ?? list[0] ?? null;
  }

  async mr(n: number): Promise<MergeRequest | null> {
    const p = await this.orNull(this.json(['pr', 'view', String(n), '--json', GH_PR]));
    return p ? ghMr(p as J) : null;
  }

  async openMrs() {
    return arr(
      await this.json([
        'pr',
        'list',
        '--state',
        'open',
        '--json',
        'number,url,state,isDraft,headRefName',
        '--limit',
        '100',
      ]),
    ).map((p) => ({
      number: Number(p['number']),
      url: String(p['url']),
      state: 'open' as const,
      draft: p['isDraft'] === true,
      head: String(p['headRefName']),
    }));
  }

  async createMr(m: NewMr): Promise<MergeRequest> {
    const out = await this.run(
      [
        'pr',
        'create',
        '--title',
        m.title,
        '--body-file',
        '-',
        '--base',
        m.base,
        '--head',
        m.head,
        ...(m.draft ? ['--draft'] : []),
      ],
      m.body,
    );
    const url = out.trim().split(/\r?\n/).pop() ?? '';
    const n = Number(/\/pull\/(\d+)/.exec(url)?.[1]);
    const created = n ? await this.mr(n) : await this.mrForBranch(m.head);
    if (!created) throw new ForgeError('failed', `gh no devolvió la PR creada (${url})`);
    return created;
  }

  mrDiff(n: number): Promise<string> {
    return this.run(['pr', 'diff', String(n), '--color', 'never']);
  }

  async checkLog(check: CheckRun): Promise<string> {
    const job = /\/job\/(\d+)/.exec(check.url ?? '')?.[1];
    return job ? this.run(['run', 'view', '--job', job, '--log-failed']) : '';
  }

  async comment(n: number, body: string): Promise<string> {
    const out = await this.run(['pr', 'comment', String(n), '--body-file', '-'], body);
    return out.trim().split(/\r?\n/).pop() ?? '';
  }
}

// ---------------------------------------------------------------- GitLab (glab)

export function glabMr(m: J, pipeline?: J): MergeRequest {
  const state = String(m['state']);
  const status = String(m['detailed_merge_status'] ?? m['merge_status'] ?? '');
  const author = str((m['author'] as J | undefined)?.['username']);
  const sha = str(m['sha']);
  const pipe = (m['head_pipeline'] as J | null | undefined) ?? pipeline;
  const checks: CheckRun[] = [];
  if (pipe) {
    const s = String(pipe['status']);
    const url = str(pipe['web_url']);
    checks.push({
      name: 'pipeline',
      status:
        s === 'success'
          ? 'pass'
          : s === 'skipped' || s === 'manual'
            ? 'skipped'
            : /^(running|pending|created|preparing|waiting_for_resource|scheduled)$/.test(s)
              ? 'pending'
              : 'fail',
      ...(url ? { url } : {}),
    });
  }
  return {
    number: Number(m['iid']),
    url: String(m['web_url']),
    state: state === 'merged' ? 'merged' : state === 'opened' ? 'open' : 'closed',
    draft: m['draft'] === true || m['work_in_progress'] === true,
    title: String(m['title'] ?? ''),
    head: String(m['source_branch'] ?? ''),
    base: String(m['target_branch'] ?? ''),
    ...(sha ? { headSha: sha } : {}),
    ...(author ? { author } : {}),
    reviewDecision: m['approved'] === true ? 'approved' : m['approved'] === false ? 'review_required' : null,
    mergeable:
      m['has_conflicts'] === true || status === 'conflict' || status === 'cannot_be_merged'
        ? 'conflicting'
        : status === 'mergeable' || status === 'can_be_merged'
          ? 'mergeable'
          : 'unknown',
    checks,
  };
}

export function glabIssue(i: J): Task {
  const labels = (Array.isArray(i['labels']) ? i['labels'] : []).map(String);
  const milestone = str((i['milestone'] as J | null | undefined)?.['title']);
  const url = str(i['web_url']);
  const createdAt = str(i['created_at']);
  const updatedAt = str(i['updated_at']);
  return {
    id: String(i['iid']),
    source: 'gitlab',
    title: String(i['title'] ?? ''),
    body: String(i['description'] ?? ''),
    state: i['state'] === 'closed' ? 'closed' : 'open',
    type: taskTypeFromLabels(labels),
    labels,
    ...(milestone ? { milestone } : {}),
    assignees: arr(i['assignees']).map((a) => String(a['username'])),
    ...(url ? { url } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export class GitLabForge extends CliForge implements ForgeClient {
  readonly kind = 'gitlab' as const;
  readonly cli = 'glab' as const;

  async issues(f: TaskFilter, limit: number): Promise<Task[]> {
    const args = ['issue', 'list', '--output', 'json', '--per-page', String(limit)];
    if (f.state === 'closed') args.push('--closed');
    if (f.state === 'all') args.push('--all');
    if (f.label) args.push('--label', f.label);
    if (f.milestone) args.push('--milestone', f.milestone);
    if (f.assignee) args.push('--assignee', f.assignee);
    if (f.search) args.push('--search', f.search);
    return arr(await this.json(args)).map(glabIssue);
  }

  async issue(n: number): Promise<Task | undefined> {
    const i = await this.orNull(this.json(['issue', 'view', String(n), '--output', 'json']));
    return i ? glabIssue(i as J) : undefined;
  }

  async mrForBranch(branch: string): Promise<MergeRequest | null> {
    const list = arr(await this.json(['mr', 'list', '--source-branch', branch, '--all', '--output', 'json']));
    const pick = list.find((m) => m['state'] === 'opened') ?? list[0];
    return pick ? this.mr(Number(pick['iid'])) : null;
  }

  async mr(n: number): Promise<MergeRequest | null> {
    const m = await this.orNull(this.json(['mr', 'view', String(n), '--output', 'json']));
    return m ? glabMr(m as J) : null;
  }

  async openMrs() {
    return arr(await this.json(['mr', 'list', '--output', 'json', '--per-page', '100'])).map((m) => ({
      number: Number(m['iid']),
      url: String(m['web_url']),
      state: 'open' as const,
      draft: m['draft'] === true,
      head: String(m['source_branch']),
    }));
  }

  async createMr(m: NewMr): Promise<MergeRequest> {
    await this.run([
      'mr',
      'create',
      '--title',
      m.title,
      '--description',
      m.body,
      '--source-branch',
      m.head,
      '--target-branch',
      m.base,
      '--yes',
      '--no-editor',
      ...(m.draft ? ['--draft'] : []),
    ]);
    const created = await this.mrForBranch(m.head);
    if (!created) throw new ForgeError('failed', 'glab no devolvió la MR creada');
    return created;
  }

  mrDiff(n: number): Promise<string> {
    return this.run(['mr', 'diff', String(n), '--raw']);
  }

  async comment(n: number, body: string): Promise<string> {
    await this.run(['mr', 'note', String(n), '--message', body]);
    return (await this.mr(n))?.url ?? '';
  }
}

export function forgeClient(kind: 'github' | 'gitlab', cwd: string, exec: Exec = realExec): ForgeClient {
  return kind === 'github' ? new GitHubForge(cwd, exec) : new GitLabForge(cwd, exec);
}
