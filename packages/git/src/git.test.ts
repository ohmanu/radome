import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { realExec } from './exec.ts';
import { GitError, GitRepo, parseRemote, worktreePath } from './repo.ts';
import { artifacts, createLocalTask, listLocalTasks, readLocalTask, taskDir } from './tasks.ts';

const dirs: string[] = [];
const tmp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'radome-git-')));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function repo(): string {
  const d = tmp();
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'config', 'user.email', 'rad@example.com');
  git(d, 'config', 'user.name', 'Rad');
  git(d, 'config', 'commit.gpgsign', 'false');
  return d;
}
function commit(d: string, file: string, text: string, msg: string) {
  writeFileSync(join(d, file), text);
  git(d, 'add', file);
  git(d, 'commit', '-q', '-m', msg);
}

describe('parseRemote', () => {
  it('reads https, ssh and scp-like remotes', () => {
    expect(parseRemote('https://github.com/ohmanu/radome.git')).toEqual({
      host: 'github.com',
      path: 'ohmanu/radome',
      forge: 'github',
    });
    expect(parseRemote('git@gitlab.example.com:g/sub/p.git')).toMatchObject({
      path: 'g/sub/p',
      forge: 'gitlab',
    });
    expect(parseRemote('ssh://git@host:2222/a/b')).toMatchObject({ host: 'host', forge: 'none' });
    expect(parseRemote('nonsense')).toBeUndefined();
  });
});

describe('GitRepo', () => {
  let d: string;
  let r: GitRepo;
  beforeAll(async () => {
    d = repo();
    commit(d, 'a.txt', 'a\n', 'feat: a');
    commit(d, 'b.txt', 'b\n', 'feat: b');
    git(d, 'switch', '-q', '-c', 'feat/1-x');
    commit(d, 'c.txt', 'c\n', 'feat: c');
    git(d, 'switch', '-q', 'main');
    commit(d, 'd.txt', 'd\n', 'feat: d');
    git(d, 'merge', '-q', '--no-ff', '-m', 'merge x', 'feat/1-x');
    writeFileSync(join(d, 'dirty.txt'), 'x');
    r = await GitRepo.open(d);
  });

  it('refuses a folder that is not a repository', async () => {
    await expect(GitRepo.open(tmp())).rejects.toBeInstanceOf(GitError);
    await expect(GitRepo.open(tmp(), async () => ({ code: 127, stdout: '', stderr: '' }))).rejects.toThrow(
      'git no está instalado',
    );
  });

  it('reads HEAD, the default branch and dirty files', async () => {
    expect(resolve(r.root)).toBe(resolve(d));
    expect(r.isWorktree).toBe(false);
    const h = await r.head();
    expect(h).toMatchObject({ branch: 'main', ahead: 0, behind: 0, dirty: 1 });
    expect(h.head).toMatch(/^[0-9a-f]{40}$/);
    expect(await r.headSha()).toBe(h.head);
    expect(await r.defaultBranch()).toBe('main');
    expect(await r.baseRef('main')).toBe('main');
    expect(await r.remoteUrl()).toBeUndefined();
  });

  it('lists branches and lays out the history', async () => {
    const b = await r.branches();
    expect(b.map((x) => x.name).sort()).toEqual(['feat/1-x', 'main']);
    expect(b.find((x) => x.name === 'main')).toMatchObject({ current: true, remote: false });
    const { entries, more } = await r.log(3, true);
    expect(more).toBe(true);
    expect(entries[0]!.subject).toBe('merge x');
    expect(entries[0]!.parents).toHaveLength(2);
    expect(entries[0]!.refs).toContain('HEAD -> main');
    expect((await r.log(50, false)).entries).toHaveLength(5);
  });

  it('checks merges without touching the checkout', async () => {
    git(d, 'switch', '-q', '-c', 'feat/2-y', 'HEAD~2');
    commit(d, 'd.txt', 'otro\n', 'feat: otro d');
    git(d, 'switch', '-q', 'main');
    expect(await r.mergeCheck('main', 'feat/2-y')).toEqual({ state: 'conflicts', files: ['d.txt'] });
    expect(await r.mergeCheck('feat/1-x', 'main')).toEqual({ state: 'clean', files: [] });
    expect(await r.mergeCheck('main', 'nope')).toEqual({ state: 'unknown', files: [] });
    expect(await r.changedFiles('main', 'feat/2-y')).toEqual(['d.txt']);
    expect(await r.diff('main', 'feat/2-y')).toContain('+otro');
    expect(await r.subjects('main', 'feat/2-y')).toEqual(['feat: otro d']);
    await expect(r.git(['nope'])).rejects.toThrow(/git nope/);
  });

  it('adds a worktree for a new branch, kept out of git', async () => {
    const path = await r.addWorktree('feat/3-z', 'main', true);
    expect(path).toBe(worktreePath(r.mainRoot, 'feat/3-z'));
    expect(existsSync(join(path, 'a.txt'))).toBe(true);
    expect(readFileSync(join(d, '.git', 'info', 'exclude'), 'utf8')).toContain('/.radome/worktrees/');
    const wt = await GitRepo.open(path);
    expect(wt.isWorktree).toBe(true);
    expect(resolve(wt.mainRoot)).toBe(resolve(d));
    expect((await r.worktrees()).map((w) => [w.branch, w.main])).toEqual([
      ['main', true],
      ['feat/3-z', false],
    ]);
    expect((await r.branches(false)).find((b) => b.name === 'feat/3-z')?.worktree).toBe(resolve(path));
    await expect(r.addWorktree('feat/3-z', 'main', true)).rejects.toMatchObject({ kind: 'exists' });
    // An existing branch gets a worktree as it is.
    const other = await r.addWorktree('feat/2-y', 'main', false);
    expect((await GitRepo.open(other).then((x) => x.head())).branch).toBe('feat/2-y');
    // The exclude line is written once.
    expect(readFileSync(join(d, '.git', 'info', 'exclude'), 'utf8').match(/radome/g)).toHaveLength(1);
  });

  it('switches branches here and pushes to a remote', async () => {
    const bare = tmp();
    git(bare, 'init', '-q', '--bare', '-b', 'main');
    git(d, 'remote', 'add', 'origin', bare);
    await r.push('main');
    git(d, 'remote', 'set-head', 'origin', 'main');
    expect(await r.defaultBranch()).toBe('main');
    expect(await r.baseRef('main')).toBe('origin/main');
    await r.checkout('feat/4-w', 'main', true);
    expect((await r.head()).branch).toBe('feat/4-w');
    await r.push('feat/4-w');
    expect((await r.head()).upstream).toBe('origin/feat/4-w');
    commit(d, 'e.txt', 'e', 'feat: e');
    const ahead = (await r.branches()).find((b) => b.name === 'feat/4-w');
    expect(ahead).toMatchObject({ upstream: 'origin/feat/4-w', ahead: 1, behind: 0 });
    expect((await r.branches()).some((b) => b.remote && b.name === 'origin/main')).toBe(true);
    await r.checkout('main', 'main', false);
  });

  it('treats an empty repository as having no history', async () => {
    const e = await GitRepo.open(repo());
    expect(await e.log(10, false)).toEqual({ entries: [], more: false });
    expect(await e.log(10, true)).toEqual({ entries: [], more: false });
    expect((await e.head()).head).toBe('');
    expect(await e.defaultBranch()).toBe('main');
  });
});

describe('realExec', () => {
  it('reports a missing program with code 127 and feeds stdin', async () => {
    expect((await realExec('radome-no-such-tool', [], { cwd: tmpdir() })).code).toBe(127);
    const r = await realExec('git', ['hash-object', '--stdin'], { cwd: tmpdir(), input: 'hola' });
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toMatch(/^[0-9a-f]{40}$/);
  });

  it('gives up on a program that does not answer', async () => {
    const r = await realExec(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], {
      cwd: tmpdir(),
      timeoutMs: 100,
    });
    expect(r.code).toBe(124);
  });
});

describe('local tasks', () => {
  it('creates, lists and reads tasks with their artifacts', () => {
    const d = tmp();
    expect(listLocalTasks(d)).toEqual([]);
    const t1 = createLocalTask(
      d,
      { title: 'Arreglar el rail', body: 'Detalle', type: 'fix', labels: ['ui'] },
      new Date('2026-12-09T10:00:00Z'),
    );
    expect(t1).toMatchObject({
      id: 'L1',
      source: 'local',
      title: 'Arreglar el rail',
      body: 'Detalle',
      type: 'fix',
      labels: ['ui'],
      state: 'open',
      createdAt: '2026-12-09T10:00:00.000Z',
    });
    const t2 = createLocalTask(d, { title: 'Otra' });
    expect(t2.id).toBe('L2');
    expect(listLocalTasks(d).map((t) => t.id)).toEqual(['L2', 'L1']);
    expect(readLocalTask(d, 'L9')).toBeUndefined();
    writeFileSync(join(taskDir(d, 'L1'), 'brief.md'), '# brief');
    expect(
      artifacts(d, 'L1')
        .filter((a) => a.exists)
        .map((a) => a.kind),
    ).toEqual(['brief']);
  });

  it('reads tasks written by hand, even with a broken header', () => {
    const d = tmp();
    mkdirSync(taskDir(d, 'L4'), { recursive: true });
    writeFileSync(join(taskDir(d, 'L4'), 'task.md'), '---\ntitle: [roto\n---\ncuerpo');
    mkdirSync(taskDir(d, 'L5'), { recursive: true });
    writeFileSync(join(taskDir(d, 'L5'), 'task.md'), 'sin cabecera');
    mkdirSync(taskDir(d, 'L6'), { recursive: true });
    writeFileSync(
      join(taskDir(d, 'L6'), 'task.md'),
      '---\ntitle: Cerrada\ntype: magia\nstate: closed\n---\n',
    );
    mkdirSync(taskDir(d, '12'), { recursive: true });
    const list = listLocalTasks(d);
    expect(list.map((t) => [t.id, t.title, t.state, t.type])).toEqual([
      ['L6', 'Cerrada', 'closed', 'feat'],
      ['L5', 'L5', 'open', 'feat'],
      ['L4', 'L4', 'open', 'feat'],
    ]);
    expect(list[1]!.body).toBe('sin cabecera');
    expect(createLocalTask(d, { title: 'x' }).id).toBe('L7');
  });
});

describe('task files', () => {
  it('parses the manifest and evidence, and reports what is broken', async () => {
    const { readTaskFiles, briefSummary } = await import('./tasks.ts');
    const d = tmp();
    expect(readTaskFiles(d, '12')).toEqual({});
    mkdirSync(taskDir(d, '12'), { recursive: true });
    const w = (f: string, t: string) => writeFileSync(join(taskDir(d, '12'), f), t);
    w('brief.md', '# Brief\n\n<!-- x -->\n\nLa tarea hace algo.\nSegunda línea.\n\nOtro párrafo.');
    w('plan.md', '1. paso');
    w('review.md', 'VEREDICTO: APTO');
    w(
      'manifest.yaml',
      'task_id: "12"\nbase_sha: abc\nscope: [src/]\nacceptance_criteria:\n  - {id: AC1, description: x, mandatory: true}\nrisk: low\nbudget: {tokens: 1000, minutes: 5}\napproval: pending\n',
    );
    w('evidence.json', '{"task_id":"12"}');
    const f = readTaskFiles(d, '12');
    expect(f.manifest).toMatchObject({ ok: true, value: { scope: ['src/'], risk: 'low' } });
    expect(f.evidence).toEqual({ ok: true, value: { task_id: '12' } });
    expect(f.plan).toBe('1. paso');
    expect(f.review).toBe('VEREDICTO: APTO');
    expect(briefSummary(f.brief!)).toBe('La tarea hace algo.\nSegunda línea.');
    expect(briefSummary('# solo título')).toBe('');
    w('manifest.yaml', 'task_id: 12\n');
    w('evidence.json', '{roto');
    const bad = readTaskFiles(d, '12');
    expect(bad.manifest).toMatchObject({ ok: false, error: expect.stringContaining('base_sha') });
    expect(bad.evidence).toMatchObject({ ok: false });
    w('manifest.yaml', 'a: [b\n');
    expect(readTaskFiles(d, '12').manifest).toMatchObject({ ok: false });
  });
});
