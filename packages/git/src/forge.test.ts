import { describe, expect, it } from 'vitest';
import type { Exec, ExecResult } from './exec.ts';
import type { ForgeError } from './forge.ts';
import { forgeClient, ghCheck, ghMr, glabMr } from './forge.ts';

/** A fake CLI: answers by the first words of the command line. */
function fake(answers: Record<string, Partial<ExecResult> | ((input?: string) => Partial<ExecResult>)>) {
  const calls: { cmd: string; args: string[]; input?: string | undefined }[] = [];
  const exec: Exec = async (cmd, args, o) => {
    calls.push({ cmd, args: [...args], input: o.input });
    const line = [cmd, ...args].join(' ');
    const key = Object.keys(answers)
      .filter((k) => line.startsWith(k))
      .sort((a, b) => b.length - a.length)[0];
    if (!key) return { code: 1, stdout: '', stderr: `unexpected: ${line}` };
    const a = answers[key]!;
    const r = typeof a === 'function' ? a(o.input) : a;
    return { code: 0, stdout: '', stderr: '', ...r };
  };
  return { exec, calls };
}

const ghPr = {
  number: 7,
  title: 'feat: login (#12)',
  url: 'https://github.com/o/r/pull/7',
  state: 'OPEN',
  isDraft: true,
  headRefName: 'feat/12-login',
  baseRefName: 'main',
  headRefOid: 'abc',
  author: { login: 'ohmanu' },
  reviewDecision: '',
  mergeable: 'MERGEABLE',
  statusCheckRollup: [
    { __typename: 'CheckRun', name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'u' },
    { __typename: 'StatusContext', context: 'deploy', state: 'PENDING', targetUrl: 't' },
  ],
};

describe('GitHub (gh)', () => {
  it('lists issues with the filters as gh flags', async () => {
    const f = fake({
      'gh issue list': {
        stdout: JSON.stringify([
          {
            number: 12,
            title: 'Login',
            body: 'cuerpo',
            labels: [{ name: 'bug' }],
            milestone: { title: 'F5' },
            assignees: [{ login: 'ohmanu' }],
            state: 'OPEN',
            url: 'https://github.com/o/r/issues/12',
            createdAt: '2026-12-01',
            updatedAt: '2026-12-02',
          },
          {
            number: 13,
            title: 'Otra',
            body: null,
            labels: [],
            milestone: null,
            assignees: [],
            state: 'CLOSED',
          },
        ]),
      },
    });
    const gh = forgeClient('github', '/r', f.exec);
    const list = await gh.issues(
      { label: 'bug', milestone: 'F5', assignee: '@me', search: 'login', state: 'all' },
      30,
    );
    expect(f.calls[0]!.args).toEqual([
      'issue',
      'list',
      '--json',
      'number,title,body,labels,milestone,assignees,state,url,createdAt,updatedAt',
      '--limit',
      '30',
      '--state',
      'all',
      '--label',
      'bug',
      '--milestone',
      'F5',
      '--assignee',
      '@me',
      '--search',
      'login',
    ]);
    expect(list[0]).toEqual({
      id: '12',
      source: 'github',
      title: 'Login',
      body: 'cuerpo',
      state: 'open',
      type: 'fix',
      labels: ['bug'],
      milestone: 'F5',
      assignees: ['ohmanu'],
      url: 'https://github.com/o/r/issues/12',
      createdAt: '2026-12-01',
      updatedAt: '2026-12-02',
    });
    expect(list[1]).toMatchObject({ id: '13', body: '', state: 'closed', type: 'feat' });
  });

  it('reads an issue, and none when gh does not find it', async () => {
    const gh = forgeClient(
      'github',
      '/r',
      fake({
        'gh issue view 12': {
          stdout: JSON.stringify({ number: 12, title: 'x', labels: [], assignees: [], state: 'OPEN' }),
        },
        'gh issue view 99': {
          code: 1,
          stderr: 'GraphQL: Could not resolve to an issue with the number of 99.',
        },
      }).exec,
    );
    expect((await gh.issue(12))?.id).toBe('12');
    expect(await gh.issue(99)).toBeUndefined();
  });

  it('normalises pull requests and their checks', async () => {
    expect(ghMr(ghPr)).toEqual({
      number: 7,
      url: 'https://github.com/o/r/pull/7',
      state: 'open',
      draft: true,
      title: 'feat: login (#12)',
      head: 'feat/12-login',
      base: 'main',
      headSha: 'abc',
      author: 'ohmanu',
      reviewDecision: null,
      mergeable: 'mergeable',
      checks: [
        { name: 'ci', status: 'pass', url: 'u' },
        { name: 'deploy', status: 'pending', url: 't' },
      ],
    });
    expect(
      ghMr({ ...ghPr, state: 'MERGED', reviewDecision: 'APPROVED', mergeable: 'CONFLICTING' }),
    ).toMatchObject({
      state: 'merged',
      reviewDecision: 'approved',
      mergeable: 'conflicting',
    });
    expect(
      ghMr({ ...ghPr, state: 'CLOSED', reviewDecision: 'CHANGES_REQUESTED', mergeable: 'UNKNOWN' }),
    ).toMatchObject({
      state: 'closed',
      reviewDecision: 'changes_requested',
      mergeable: 'unknown',
    });
    expect(
      ghMr({ number: 1, url: 'u', state: 'OPEN', reviewDecision: 'REVIEW_REQUIRED' }).reviewDecision,
    ).toBe('review_required');
    expect(ghCheck({ name: 'a', status: 'IN_PROGRESS' }).status).toBe('pending');
    expect(ghCheck({ name: 'a', status: 'COMPLETED', conclusion: 'SKIPPED' }).status).toBe('skipped');
    expect(ghCheck({ name: 'a', status: 'COMPLETED', conclusion: 'FAILURE' }).status).toBe('fail');
    expect(ghCheck({ context: 'b', state: 'ERROR' })).toEqual({ name: 'b', status: 'fail' });
    expect(ghCheck({ state: 'SUCCESS' })).toEqual({ name: 'check', status: 'pass' });
  });

  it('finds the PR of a branch, preferring an open one', async () => {
    const closed = { ...ghPr, number: 6, state: 'CLOSED' };
    const f = fake({
      'gh pr list --head feat/12-login': { stdout: JSON.stringify([closed, ghPr]) },
      'gh pr list --head old': { stdout: JSON.stringify([closed]) },
      'gh pr list --head none': { stdout: '[]' },
      'gh pr list --state open': {
        stdout: JSON.stringify([
          { number: 7, url: 'u', state: 'OPEN', isDraft: true, headRefName: 'feat/12-login' },
        ]),
      },
      'gh pr view 7': { stdout: JSON.stringify(ghPr) },
      'gh pr view 8': { code: 1, stderr: 'no pull requests found for branch' },
    });
    const gh = forgeClient('github', '/r', f.exec);
    expect((await gh.mrForBranch('feat/12-login'))?.number).toBe(7);
    expect((await gh.mrForBranch('old'))?.number).toBe(6);
    expect(await gh.mrForBranch('none')).toBeNull();
    expect(await gh.openMrs()).toEqual([
      { number: 7, url: 'u', state: 'open', draft: true, head: 'feat/12-login' },
    ]);
    expect((await gh.mr(7))?.headSha).toBe('abc');
    expect(await gh.mr(8)).toBeNull();
  });

  it('creates a draft PR with the body on stdin, reads the diff and comments', async () => {
    const f = fake({
      'gh pr create': { stdout: 'Warning: x\nhttps://github.com/o/r/pull/7\n' },
      'gh pr view 7': { stdout: JSON.stringify(ghPr) },
      'gh pr diff 7': { stdout: 'diff --git a/x b/x' },
      'gh pr comment 7': { stdout: 'https://github.com/o/r/pull/7#issuecomment-1\n' },
      'gh run view --job 77 --log-failed': { stdout: 'node\tFormato\t[warn] a.ts\n' },
    });
    const gh = forgeClient('github', '/r', f.exec);
    const mr = await gh.createMr({ title: 'T', body: 'B', head: 'feat/12-login', base: 'main', draft: true });
    expect(mr.number).toBe(7);
    expect(f.calls[0]).toEqual({
      cmd: 'gh',
      args: [
        'pr',
        'create',
        '--title',
        'T',
        '--body-file',
        '-',
        '--base',
        'main',
        '--head',
        'feat/12-login',
        '--draft',
      ],
      input: 'B',
    });
    expect(await gh.mrDiff(7)).toContain('diff --git');
    expect(
      await gh.checkLog!({
        name: 'node',
        status: 'fail',
        url: 'https://github.com/o/r/actions/runs/5/job/77',
      }),
    ).toBe('node\tFormato\t[warn] a.ts\n');
    expect(f.calls.at(-1)!.args).toEqual(['run', 'view', '--job', '77', '--log-failed']);
    const calls = f.calls.length;
    expect(await gh.checkLog!({ name: 'status', status: 'fail', url: 'https://ci.example.com/1' })).toBe('');
    expect(f.calls).toHaveLength(calls); // not a GitHub Actions job: nothing to ask
    expect(await gh.comment(7, 'hola')).toBe('https://github.com/o/r/pull/7#issuecomment-1');
    expect(f.calls.at(-1)!.input).toBe('hola');
  });

  it('finds the created PR by branch when gh prints no URL', async () => {
    const f = fake({
      'gh pr create': { stdout: '' },
      'gh pr list --head b': { stdout: JSON.stringify([ghPr]) },
    });
    expect(
      (
        await forgeClient('github', '/r', f.exec).createMr({
          title: 'T',
          body: 'B',
          head: 'b',
          base: 'main',
          draft: false,
        })
      ).number,
    ).toBe(7);
    const none = fake({ 'gh pr create': { stdout: '' }, 'gh pr list': { stdout: '[]' } });
    await expect(
      forgeClient('github', '/r', none.exec).createMr({
        title: 'T',
        body: 'B',
        head: 'b',
        base: 'main',
        draft: false,
      }),
    ).rejects.toThrow('gh no devolvió la PR creada');
  });

  it('explains a missing CLI, a missing sign-in and other failures', async () => {
    const err = async (r: Partial<ExecResult>) => {
      try {
        await forgeClient('github', '/r', fake({ gh: r }).exec).issues({}, 1);
      } catch (e) {
        return e as ForgeError;
      }
      throw new Error('no falló');
    };
    expect(await err({ code: 127 })).toMatchObject({
      kind: 'missing',
      message: expect.stringContaining('winget install GitHub.cli'),
    });
    expect(
      await err({ code: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login' }),
    ).toMatchObject({
      kind: 'auth',
    });
    expect(await err({ code: 1, stderr: 'boom\nmore' })).toMatchObject({
      kind: 'failed',
      message: 'gh issue list: boom',
    });
    expect(await err({ code: 0, stdout: '<html>' })).toMatchObject({ message: 'gh no devolvió JSON' });
    expect(await forgeClient('github', '/r', fake({ gh: { stdout: '' } }).exec).issues({}, 1)).toEqual([]);
  });
});

const glMr = {
  iid: 4,
  title: 'feat: x',
  web_url: 'https://gitlab.com/g/p/-/merge_requests/4',
  state: 'opened',
  draft: true,
  source_branch: 'feat/12-x',
  target_branch: 'main',
  sha: 'def',
  author: { username: 'ana' },
  detailed_merge_status: 'mergeable',
  head_pipeline: { status: 'running', web_url: 'p' },
};

describe('GitLab (glab)', () => {
  it('lists and reads issues', async () => {
    const issue = {
      iid: 3,
      title: 'Docs',
      description: 'd',
      state: 'opened',
      labels: ['documentation'],
      milestone: { title: 'M1' },
      assignees: [{ username: 'ana' }],
      web_url: 'w',
      created_at: 'c',
      updated_at: 'u',
    };
    const f = fake({
      'glab issue list': { stdout: JSON.stringify([issue, { iid: 4, state: 'closed' }]) },
      'glab issue view 3': { stdout: JSON.stringify(issue) },
      'glab issue view 5': { code: 1, stderr: '404 Not Found' },
    });
    const gl = forgeClient('gitlab', '/r', f.exec);
    const list = await gl.issues(
      { state: 'closed', label: 'a', milestone: 'm', assignee: 'x', search: 's' },
      10,
    );
    expect(f.calls[0]!.args).toEqual([
      'issue',
      'list',
      '--output',
      'json',
      '--per-page',
      '10',
      '--closed',
      '--label',
      'a',
      '--milestone',
      'm',
      '--assignee',
      'x',
      '--search',
      's',
    ]);
    expect(list[0]).toEqual({
      id: '3',
      source: 'gitlab',
      title: 'Docs',
      body: 'd',
      state: 'open',
      type: 'docs',
      labels: ['documentation'],
      milestone: 'M1',
      assignees: ['ana'],
      url: 'w',
      createdAt: 'c',
      updatedAt: 'u',
    });
    expect(list[1]).toMatchObject({ id: '4', state: 'closed', title: '', labels: [] });
    await gl.issues({ state: 'all' }, 5);
    expect(f.calls[1]!.args).toContain('--all');
    expect((await gl.issue(3))?.title).toBe('Docs');
    expect(await gl.issue(5)).toBeUndefined();
  });

  it('normalises merge requests and their pipeline', () => {
    expect(glabMr(glMr)).toEqual({
      number: 4,
      url: 'https://gitlab.com/g/p/-/merge_requests/4',
      state: 'open',
      draft: true,
      title: 'feat: x',
      head: 'feat/12-x',
      base: 'main',
      headSha: 'def',
      author: 'ana',
      reviewDecision: null,
      mergeable: 'mergeable',
      checks: [{ name: 'pipeline', status: 'pending', url: 'p' }],
    });
    const m = (x: object) => glabMr({ ...glMr, ...x });
    expect(m({ state: 'merged', approved: true, has_conflicts: true }).state).toBe('merged');
    expect(m({ approved: true }).reviewDecision).toBe('approved');
    expect(m({ approved: false }).reviewDecision).toBe('review_required');
    expect(m({ state: 'closed', detailed_merge_status: 'conflict' })).toMatchObject({
      state: 'closed',
      mergeable: 'conflicting',
    });
    expect(m({ detailed_merge_status: undefined, merge_status: 'checking' }).mergeable).toBe('unknown');
    expect(m({ head_pipeline: { status: 'success' } }).checks).toEqual([
      { name: 'pipeline', status: 'pass' },
    ]);
    expect(m({ head_pipeline: { status: 'manual' } }).checks[0]!.status).toBe('skipped');
    expect(m({ head_pipeline: { status: 'failed' } }).checks[0]!.status).toBe('fail');
    expect(m({ head_pipeline: null }).checks).toEqual([]);
    expect(m({ draft: false, work_in_progress: true }).draft).toBe(true);
  });

  it('finds, creates, diffs and comments merge requests', async () => {
    const f = fake({
      'glab mr list --source-branch feat/12-x': {
        stdout: JSON.stringify([
          { iid: 2, state: 'closed' },
          { iid: 4, state: 'opened' },
        ]),
      },
      'glab mr list --source-branch none': { stdout: '[]' },
      'glab mr list --output': {
        stdout: JSON.stringify([{ iid: 4, web_url: 'w', draft: false, source_branch: 'feat/12-x' }]),
      },
      'glab mr view 4': { stdout: JSON.stringify(glMr) },
      'glab mr view 9': { code: 1, stderr: 'not found' },
      'glab mr create': { stdout: 'https://gitlab.com/g/p/-/merge_requests/4' },
      'glab mr diff 4': { stdout: 'diff' },
      'glab mr note 4': { stdout: '' },
    });
    const gl = forgeClient('gitlab', '/r', f.exec);
    expect((await gl.mrForBranch('feat/12-x'))?.number).toBe(4);
    expect(await gl.mrForBranch('none')).toBeNull();
    expect(await gl.mr(9)).toBeNull();
    expect(await gl.openMrs()).toEqual([
      { number: 4, url: 'w', state: 'open', draft: false, head: 'feat/12-x' },
    ]);
    const created = await gl.createMr({
      title: 'T',
      body: 'B',
      head: 'feat/12-x',
      base: 'main',
      draft: true,
    });
    expect(created.number).toBe(4);
    expect(f.calls.find((c) => c.args[1] === 'create')!.args).toEqual([
      'mr',
      'create',
      '--title',
      'T',
      '--description',
      'B',
      '--source-branch',
      'feat/12-x',
      '--target-branch',
      'main',
      '--yes',
      '--no-editor',
      '--draft',
    ]);
    expect(await gl.mrDiff(4)).toBe('diff');
    expect(await gl.comment(4, 'hola')).toBe(glMr.web_url);
    await expect(
      gl.createMr({ title: 'T', body: 'B', head: 'none', base: 'main', draft: false }),
    ).rejects.toThrow('glab no devolvió la MR creada');
  });

  it('asks to install or sign in to glab', async () => {
    const gl = (r: Partial<ExecResult>) => forgeClient('gitlab', '/r', fake({ glab: r }).exec);
    await expect(gl({ code: 127 }).issues({}, 1)).rejects.toThrow('winget install GLab.GLab');
    await expect(gl({ code: 1, stderr: '401 Unauthorized' }).issues({}, 1)).rejects.toThrow(
      'glab auth login',
    );
  });
});
