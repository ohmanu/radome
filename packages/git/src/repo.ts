import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Branch, Forge, Worktree } from '@radome/protocol';
import { realExec, type Exec, type ExecResult } from './exec.ts';

export type GitErrorKind = 'not_repo' | 'failed' | 'exists' | 'not_found';

export class GitError extends Error {
  readonly kind: GitErrorKind;
  constructor(kind: GitErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Where `rad branch new` puts a task's worktree (análisis técnico M3): `.radome/worktrees/<rama>`. */
export const worktreePath = (mainRoot: string, branch: string) =>
  join(mainRoot, '.radome', 'worktrees', branch.replace(/[\\/]+/g, '-'));

const norm = (p: string) => resolve(p).replace(/\\/g, '/');

export interface LogEntry {
  sha: string;
  parents: string[];
  refs: string[];
  author: string;
  date: string;
  subject: string;
}

export interface Head {
  branch: string | null;
  head: string;
  upstream?: string;
  ahead: number;
  behind: number;
  dirty: number;
}

/** `owner/repo` and the forge from a remote URL (https, ssh or scp-like). */
export function parseRemote(url: string): { host: string; path: string; forge: Forge } | undefined {
  const m =
    /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(url.trim()) ??
    /^(?:[^@]+@)?([^:]+):(.+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!m) return undefined;
  const host = m[1]!.toLowerCase();
  const forge: Forge = host.includes('github') ? 'github' : host.includes('gitlab') ? 'gitlab' : 'none';
  return { host, path: m[2]!, forge };
}

/** What `git status --porcelain=v2 --branch` says of HEAD. */
function parseHead(out: string): Head {
  const h: Head = { branch: null, head: '', ahead: 0, behind: 0, dirty: 0 };
  for (const line of out.split(/\r?\n/)) {
    if (!line) continue;
    if (!line.startsWith('# ')) {
      h.dirty++;
      continue;
    }
    const [, key, ...rest] = line.split(' ');
    const value = rest.join(' ');
    if (key === 'branch.oid') h.head = value === '(initial)' ? '' : value;
    else if (key === 'branch.head') h.branch = value === '(detached)' ? null : value;
    else if (key === 'branch.upstream') h.upstream = value;
    else if (key === 'branch.ab') {
      const m = /\+(\d+) -(\d+)/.exec(value);
      if (m) [h.ahead, h.behind] = [Number(m[1]), Number(m[2])];
    }
  }
  return h;
}

/**
 * Branch and changes of the checkout `dir` is in, with a single `git`. It is asked in the
 * background, so it never takes the index lock: a commit in a terminal must not find it busy.
 */
export async function quickHead(
  dir: string,
  exec: Exec = realExec,
): Promise<Pick<Head, 'branch' | 'head' | 'dirty'>> {
  const args = ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '--untracked-files=normal'];
  const r = await exec('git', args, { cwd: dir });
  if (r.code !== 0)
    throw new GitError(
      'not_repo',
      r.code === 127 ? 'git no está instalado' : `${resolve(dir)} no es un repositorio git`,
    );
  const { branch, head, dirty } = parseHead(r.stdout);
  return { branch, head, dirty };
}

/** A git checkout (the main one or a linked worktree). Every call is plain `git`. */
export class GitRepo {
  readonly root: string;
  /** The main checkout: its `.git` is the common dir of every worktree. */
  readonly mainRoot: string;
  readonly isWorktree: boolean;
  private readonly exec: Exec;

  private constructor(root: string, mainRoot: string, exec: Exec) {
    this.root = root;
    this.mainRoot = mainRoot;
    this.isWorktree = norm(root).toLowerCase() !== norm(mainRoot).toLowerCase();
    this.exec = exec;
  }

  static async open(dir: string, exec: Exec = realExec): Promise<GitRepo> {
    const r = await exec('git', ['rev-parse', '--show-toplevel', '--git-common-dir'], { cwd: dir });
    if (r.code === 127) throw new GitError('not_repo', 'git no está instalado');
    if (r.code !== 0) throw new GitError('not_repo', `${resolve(dir)} no es un repositorio git`);
    const [top, common] = r.stdout.trim().split(/\r?\n/);
    const root = resolve(top!);
    const commonDir = isAbsolute(common!) ? common! : resolve(dir, common!);
    // The common dir of a normal repository is `<main>/.git`; bare repositories have no main checkout.
    const mainRoot = /[\\/]\.git[\\/]?$/.test(commonDir) ? dirname(resolve(commonDir)) : root;
    return new GitRepo(root, mainRoot, exec);
  }

  run(args: readonly string[], input?: string): Promise<ExecResult> {
    return this.exec('git', args, { cwd: this.root, input });
  }

  async git(args: readonly string[], input?: string): Promise<string> {
    const r = await this.run(args, input);
    if (r.code !== 0)
      throw new GitError('failed', `git ${args[0]}: ${(r.stderr || r.stdout).trim().split('\n')[0] ?? ''}`);
    return r.stdout;
  }

  async head(): Promise<Head> {
    return parseHead(await this.git(['status', '--porcelain=v2', '--branch', '--untracked-files=normal']));
  }

  async headSha(): Promise<string> {
    return (await this.git(['rev-parse', 'HEAD'])).trim();
  }

  async remoteUrl(name = 'origin'): Promise<string | undefined> {
    const r = await this.run(['remote', 'get-url', name]);
    return r.code === 0 ? r.stdout.trim() : undefined;
  }

  async hasRef(ref: string): Promise<boolean> {
    return (await this.run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).code === 0;
  }

  /** `origin/HEAD`'s branch, else main or master, else the current branch. */
  async defaultBranch(): Promise<string> {
    const r = await this.run(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
    if (r.code === 0 && r.stdout.trim()) return r.stdout.trim().replace(/^origin\//, '');
    for (const b of ['main', 'master'])
      if ((await this.hasRef(`refs/heads/${b}`)) || (await this.hasRef(`refs/remotes/origin/${b}`))) return b;
    return (await this.head()).branch ?? 'main';
  }

  /** The base to compare with: `origin/<b>` when the remote has it (what the MR merges into). */
  async baseRef(branch: string): Promise<string> {
    return (await this.hasRef(`refs/remotes/origin/${branch}`)) ? `origin/${branch}` : branch;
  }

  async branches(remote = true): Promise<Branch[]> {
    const fmt = [
      '%(refname)',
      '%(refname:short)',
      '%(objectname:short)',
      '%(upstream:short)',
      '%(upstream:track,nobracket)',
      '%(HEAD)',
      '%(worktreepath)',
    ].join('%1f');
    const out = await this.git([
      'for-each-ref',
      `--format=${fmt}`,
      '--sort=-committerdate',
      'refs/heads',
      ...(remote ? ['refs/remotes'] : []),
    ]);
    const list: Branch[] = [];
    for (const line of out.split(/\r?\n/)) {
      if (!line) continue;
      const [ref, name, head, upstream, track, current, wt] = line.split('\x1f');
      if (!ref || ref.endsWith('/HEAD')) continue;
      const b: Branch = {
        name: name!,
        remote: ref.startsWith('refs/remotes/'),
        head: head!,
        current: current === '*',
      };
      if (upstream) b.upstream = upstream;
      if (track === 'gone') b.gone = true;
      else if (upstream) {
        b.ahead = Number(/ahead (\d+)/.exec(track ?? '')?.[1] ?? 0);
        b.behind = Number(/behind (\d+)/.exec(track ?? '')?.[1] ?? 0);
      }
      if (wt) b.worktree = resolve(wt);
      list.push(b);
    }
    return list;
  }

  async worktrees(): Promise<Worktree[]> {
    const out = await this.git(['worktree', 'list', '--porcelain']);
    const list: Worktree[] = [];
    for (const block of out.split(/\r?\n\r?\n/)) {
      const w: Partial<Worktree> = {};
      for (const line of block.split(/\r?\n/)) {
        const [key, ...rest] = line.split(' ');
        const value = rest.join(' ');
        if (key === 'worktree') w.path = resolve(value);
        else if (key === 'HEAD') w.head = value.slice(0, 7);
        else if (key === 'branch') w.branch = value.replace(/^refs\/heads\//, '');
        else if (key === 'locked') w.locked = true;
        else if (key === 'prunable') w.prunable = true;
        else if (key === 'bare') w.head = '';
      }
      if (w.path) list.push({ ...w, path: w.path, head: w.head ?? '', main: list.length === 0 } as Worktree);
    }
    return list;
  }

  /** Commits newest first in topological order (the graph's input). */
  async log(limit: number, all: boolean): Promise<{ entries: LogEntry[]; more: boolean }> {
    if (!(await this.hasRef('HEAD')) && !all) return { entries: [], more: false };
    const r = await this.run([
      'log',
      '--topo-order',
      `--max-count=${limit + 1}`,
      '--format=%H%x1f%P%x1f%D%x1f%an%x1f%aI%x1f%s',
      ...(all ? ['--branches', '--remotes', '--tags', 'HEAD'] : ['HEAD']),
    ]);
    // An empty repository has no commits yet.
    if (r.code !== 0) return { entries: [], more: false };
    const entries = r.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [sha, parents, refs, author, date, ...subject] = line.split('\x1f');
        return {
          sha: sha!,
          parents: parents ? parents.split(' ') : [],
          refs: refs ? refs.split(', ').filter((x) => x && x !== 'origin/HEAD') : [],
          author: author!,
          date: date!,
          subject: subject.join('\x1f'),
        };
      });
    return { entries: entries.slice(0, limit), more: entries.length > limit };
  }

  /**
   * A worktree for a branch in `.radome/worktrees/` (created from `base` if the branch is new).
   * The folder is kept out of git through `.git/info/exclude`, also in repos without `.radome/`.
   */
  async addWorktree(branch: string, base: string, create: boolean): Promise<string> {
    const path = worktreePath(this.mainRoot, branch);
    if (existsSync(path)) throw new GitError('exists', `ya existe ${path}`);
    this.exclude('/.radome/worktrees/');
    mkdirSync(dirname(path), { recursive: true });
    await this.git(['worktree', 'add', ...(create ? ['-b', branch, path, base] : [path, branch])]);
    return path;
  }

  async checkout(branch: string, base: string, create: boolean): Promise<void> {
    await this.git(create ? ['switch', '-c', branch, base] : ['switch', branch]);
  }

  private exclude(pattern: string) {
    const file = join(this.mainRoot, '.git', 'info', 'exclude');
    if (!existsSync(join(this.mainRoot, '.git'))) return;
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (text.split(/\r?\n/).includes(pattern)) return;
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}${pattern}\n`);
  }

  /** Would `head` merge into `base` cleanly? (`git merge-tree`, nothing is written to the checkout). */
  async mergeCheck(
    base: string,
    head: string,
  ): Promise<{ state: 'clean' | 'conflicts' | 'unknown'; files: string[] }> {
    const r = await this.run(['merge-tree', '--write-tree', '--name-only', '--no-messages', base, head]);
    if (r.code === 0) return { state: 'clean', files: [] };
    // Conflicts: exit 1 and the tree first; a bad revision also exits 1, without a tree.
    if (r.code === 1 && /^[0-9a-f]{40,64}\r?\n/.test(r.stdout))
      return { state: 'conflicts', files: r.stdout.split(/\r?\n/).slice(1).filter(Boolean) };
    return { state: 'unknown', files: [] };
  }

  async changedFiles(base: string, head = 'HEAD'): Promise<string[]> {
    return (await this.git(['diff', '--name-only', `${base}...${head}`])).split(/\r?\n/).filter(Boolean);
  }

  /** `git diff --name-status -z base...head`, raw (core's parseNameStatus reads it). */
  async nameStatus(base: string, head = 'HEAD'): Promise<string> {
    return this.git(['diff', '--name-status', '-z', '--find-renames', `${base}...${head}`]);
  }

  /** Full messages of the branch's commits (the policy looks for [skip ci]). */
  async messages(base: string, head = 'HEAD'): Promise<string[]> {
    return (await this.git(['log', '--format=%B%x00', `${base}..${head}`]))
      .split('\0')
      .map((m) => m.trim())
      .filter(Boolean);
  }

  async diff(base: string, head = 'HEAD'): Promise<string> {
    return this.git(['diff', '--no-color', '--no-ext-diff', `${base}...${head}`]);
  }

  /** Subjects of the branch's commits, oldest first. */
  async subjects(base: string, head = 'HEAD'): Promise<string[]> {
    return (await this.git(['log', '--reverse', '--format=%s', `${base}..${head}`]))
      .split(/\r?\n/)
      .filter(Boolean);
  }

  /** Publish a branch (never a protected one: the caller checks the policy first). */
  async push(branch: string): Promise<void> {
    await this.git(['push', '--set-upstream', 'origin', `refs/heads/${branch}:refs/heads/${branch}`]);
  }
}
