/**
 * `rad <resource> [<action>] [<args>] [--flags]` (ADR-0006).
 * Single-dash words are normalised for muscle memory: `rad -agents -graphic` → `rad agents --graphic`.
 */
export interface Parsed {
  resource: string | undefined;
  action: string | undefined;
  args: string[];
  flags: Record<string, string | true>;
}

const SHORT: Record<string, string> = {
  a: 'all',
  c: 'cute',
  d: 'detach',
  f: 'force',
  g: 'graphic',
  h: 'help',
  j: 'json',
  v: 'version',
  y: 'yes',
};

/** Flags that take a value (`--stack a,b` or `--stack=a,b`). */
const VALUED = new Set([
  'stack',
  'engine',
  'project',
  'cwd',
  'name',
  'role',
  'model',
  'session',
  'title',
  'limit',
  'scope',
  'kind',
  'evidence',
  'label',
  'milestone',
  'assignee',
  'state',
  'source',
  'search',
  'type',
  'body',
  'base',
  'workflow',
  'alt',
  'gate',
  'note',
  'ref',
  'path',
  'include',
  'days',
  'min',
  'skill',
  'case',
  'candidate',
  'models',
  'timeout',
]);

/** Resources whose second word is an action, not an argument. */
export const ACTIONS: Record<string, string[]> = {
  session: ['new', 'list', 'switch', 'close', 'rename'],
  config: ['show', 'get', 'set', 'validate', 'path'],
  daemon: ['start', 'stop', 'status', 'restart'],
  engine: ['list', 'status', 'use', 'login'],
  agent: ['list', 'pause', 'resume', 'stop', 'reassign'],
  task: ['list', 'show', 'new', 'pick'],
  branch: ['list', 'graph', 'new'],
  mr: ['create', 'status', 'validate', 'review'],
  run: ['verify'],
  flow: ['start', 'run', 'stop', 'status', 'list', 'advance', 'approve', 'reject'],
  skills: ['list', 'add', 'sync', 'pin', 'remove'],
  eval: ['run', 'report'],
  memory: ['search', 'show', 'map', 'remember', 'recall', 'forget', 'promote', 'reindex', 'stats'],
};

export class UsageError extends Error {}

export function parseArgs(argv: string[]): Parsed {
  const out: Parsed = { resource: undefined, action: undefined, args: [], flags: {} };
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    // `rad open lazygit --debug`: everything after the app belongs to the app, unless all that
    // follows is `rad open`'s own options (`rad open git --session s` is the GIT view in s).
    if (words[0] === 'open' && words.length >= 2 && !onlyOpenFlags(argv.slice(i))) {
      words.push(...argv.slice(i));
      break;
    }
    if (a === '--') {
      words.push(...argv.slice(i + 1));
      break;
    }
    let name: string | undefined;
    let value: string | undefined;
    if (a.startsWith('--')) {
      [name, value] = splitEq(a.slice(2));
    } else if (/^-[a-zA-Z]$/.test(a)) {
      name = SHORT[a[1]!];
      if (!name) throw new UsageError(`opción desconocida: ${a}`);
    } else if (/^-[a-zA-Z][\w-]+(=.*)?$/.test(a)) {
      // -agents (resource, if none yet) or -graphic (long flag)
      const [n, v] = splitEq(a.slice(1));
      const isAction = words.length === 1 && v === undefined && (ACTIONS[words[0]!] ?? []).includes(n);
      if (isAction || (!words.length && v === undefined && (n in ACTIONS || !VALUED.has(n)))) {
        words.push(n);
        continue;
      }
      [name, value] = [n, v];
    } else {
      words.push(a);
      continue;
    }
    if (VALUED.has(name) && value === undefined) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) throw new UsageError(`--${name} necesita un valor`);
      value = next;
      i++;
    }
    out.flags[name] = value ?? true;
  }
  out.resource = words.shift();
  if (out.resource && ACTIONS[out.resource]) out.action = words.shift();
  out.args = words;
  return out;
}

/** `--session s`, `--title t` (also with `=`) and `--json`/`-j`, and nothing else. */
function onlyOpenFlags(rest: string[]): boolean {
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--json' || a === '-j') continue;
    const m = /^--(session|title)(=.*)?$/.exec(a);
    if (!m) return false;
    if (m[2] === undefined) i++;
  }
  return true;
}

function splitEq(s: string): [string, string | undefined] {
  const i = s.indexOf('=');
  return i < 0 ? [s, undefined] : [s.slice(0, i), s.slice(i + 1)];
}

export const flagStr = (p: Parsed, name: string): string | undefined => {
  const v = p.flags[name];
  return typeof v === 'string' ? v : undefined;
};

export const flagList = (p: Parsed, name: string): string[] | undefined =>
  flagStr(p, name)
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
