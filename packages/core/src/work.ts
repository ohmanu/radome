import type { GateStatus, MergeRequest, MrStep, StepWorkflowFile, Task, TaskType } from '@radome/protocol';
import type { PolicyFinding } from './policy.ts';

/**
 * Tasks, branches and merge requests (M4). Pure rules: the daemon gathers the facts (git,
 * gh/glab, `.radome/tasks/`) and these decide names, templates and gate results.
 */

export type TaskRef = { kind: 'issue'; number: number } | { kind: 'local'; id: string };

/** `#12`, `12`, an issue or MR URL, or a local `L3` (any case). */
export function parseTaskRef(ref: string): TaskRef | undefined {
  const r = ref.trim();
  const local = /^l(\d+)$/i.exec(r);
  if (local) return { kind: 'local', id: `L${Number(local[1])}` };
  const issue = /^#?(\d+)$/.exec(r) ?? /\/(?:issues|pull|merge_requests)\/(\d+)\/?(?:[?#].*)?$/.exec(r);
  if (issue && Number(issue[1]) > 0) return { kind: 'issue', number: Number(issue[1]) };
  return undefined;
}

const TYPE_LABELS: [RegExp, TaskType][] = [
  [/^(bug|fix|defect|regression|error)$/i, 'fix'],
  [/^(docs?|documentation|documentación)$/i, 'docs'],
  [/^refactor/i, 'refactor'],
  [/^(chore|maintenance|ci|deps|dependencies|build)$/i, 'chore'],
  [/^(spike|research|investigation|investigación)$/i, 'spike'],
  [/^(feat|feature|enhancement|mejora)$/i, 'feat'],
];

/** Kind of change from the issue's labels; a feature unless a label says otherwise. */
export function taskTypeFromLabels(labels: readonly string[]): TaskType {
  for (const [re, type] of TYPE_LABELS) if (labels.some((l) => re.test(l.trim()))) return type;
  return 'feat';
}

export const DEFAULT_BRANCH_PATTERN = '{type}/{issue}-{slug}';

/** Branch for a task from `git.branch_pattern` (RF-M4-04): `feat/12-login-con-passkeys`. */
export function branchName(pattern: string, task: Pick<Task, 'id' | 'title' | 'type'>): string {
  const plain = task.title.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const words = plain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  // At most 40 characters, cut between words: `…-muestran-el`, not `…-muestran-el-co`.
  const head = words.slice(0, 41);
  const cut =
    words.length <= 40 ? words : head.includes('-') ? head.replace(/-[^-]*$/, '') : head.slice(0, 40);
  const slug = cut || 'tarea';
  const name = pattern
    .replaceAll('{type}', task.type)
    .replaceAll('{issue}', task.id.toLowerCase())
    .replaceAll('{slug}', slug);
  // git check-ref-format: no spaces, `..`, `~^:?*[\`, leading or trailing `/` or `.`.
  return name
    .replace(/[\s~^:?*[\\]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/\/{2,}/g, '/')
    .replace(/^[/.-]+|[/.]+$|\.lock$/g, '');
}

/** The task a branch was made for: `feat/12-login` → `12`, `fix/l3-x` → `L3`. */
export function taskIdFromBranch(branch: string): string | undefined {
  const last = branch.split('/').pop() ?? '';
  const m = /^(\d+|l\d+)(?:-|$)/i.exec(last) ?? /(?:^|\/)(\d+|l\d+)-/i.exec(branch);
  if (!m) return undefined;
  return /^l/i.test(m[1]!) ? `L${Number(m[1]!.slice(1))}` : String(Number(m[1]));
}

/** Next free local task id: L1, L2… */
export function nextLocalId(taken: Iterable<string>): string {
  let max = 0;
  for (const id of taken) {
    const m = /^L(\d+)$/i.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `L${max + 1}`;
}

/** Conventional title: `feat: Login con passkeys (#12)`. */
/**
 * Title of a task's commits and MR. The issue title is someone else's text: a type it already
 * carries (`feat: …`) is not repeated, and markers that would skip CI (`[skip ci]`, ADR-0010) lose
 * their brackets, or the policy would refuse to push RADOME's own commit.
 */
export function mrTitle(task: Pick<Task, 'id' | 'title' | 'type' | 'source'>): string {
  const ref = task.source === 'local' ? task.id : `#${task.id}`;
  const title = task.title
    .replace(/^\s*[a-z]+(\([^)]*\))?!?:\s*/i, '')
    .replace(/\[(skip ci|ci skip|no ci|skip actions|actions skip)\]/gi, '$1')
    .replace(/skip-checks:/gi, 'skip-checks');
  return `${task.type}: ${title} (${ref})`.slice(0, 200);
}

// ---------------------------------------------------------------- scope

/** Glob of a manifest's scope: `src/**`, `docs/*.md`, or a folder/file prefix (`apps/cli`). */
export function matchesScope(file: string, pattern: string): boolean {
  const f = file.replace(/\\/g, '/');
  const p = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!/[*?]/.test(p)) {
    const dir = p.replace(/\/+$/, '');
    return f === dir || f.startsWith(`${dir}/`);
  }
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!;
    if (c === '*' && p[i + 1] === '*') {
      i++;
      if (p[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`).test(f);
}

/** Changed files outside the manifest's scope. RADOME's own task folder is always in scope. */
export function outOfScope(files: readonly string[], scope: readonly string[]): string[] {
  return files.filter((f) => !f.startsWith('.radome/tasks/') && !scope.some((s) => matchesScope(f, s)));
}

// ---------------------------------------------------------------- secrets

export interface SecretFinding {
  file: string;
  line: number;
  rule: string;
  /** The line with the secret masked. */
  excerpt: string;
}

const SECRET_RULES: [string, RegExp][] = [
  ['clave privada', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['token de GitHub', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['token de GitLab', /\bglpat-[A-Za-z0-9_-]{20,}\b/],
  ['clave de AWS', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['clave de Google', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['token de Slack', /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/],
  ['clave de Anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/],
  ['clave de OpenAI', /\bsk-(proj-)?[A-Za-z0-9_-]{32,}\b/],
  [
    'credencial en el código',
    /\b(api[_-]?key|secret|passw(or)?d|token|client[_-]?secret)\b["']?\s*[:=]\s*["'][^"'\s$<{]{12,}["']/i,
  ],
];

const mask = (s: string) => s.replace(/[A-Za-z0-9_\-/+=]{12,}/g, (m) => `${m.slice(0, 4)}…`);

/** Secrets in the lines a unified diff adds (policy: unauthorized_secret_access, step `secrets`). */
export function scanSecrets(diff: string): SecretFinding[] {
  const out: SecretFinding[] = [];
  let file = '';
  let line = 0;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) {
      file = raw.slice(4).replace(/^b\//, '').trim();
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (raw.startsWith('+')) {
      const text = raw.slice(1);
      for (const [rule, re] of SECRET_RULES)
        if (re.test(text)) {
          out.push({ file, line, rule, excerpt: mask(text.trim()).slice(0, 120) });
          break;
        }
      line++;
    } else if (!raw.startsWith('-')) line++;
  }
  return out;
}

// ---------------------------------------------------------------- review

export interface ReviewVerdict {
  /** The commit the review looked at. */
  sha?: string | undefined;
  blockers: number;
  important: number;
  minor: number;
  /** `APTO` / `NO APTO` line, if the reviewer wrote one. */
  verdict?: 'APTO' | 'NO APTO' | undefined;
}

/** First line of `.radome/tasks/<id>/review.md`: which commit was reviewed. */
export const reviewHeader = (sha: string) => `<!-- radome-review sha=${sha} -->`;

/** Findings of an independent review in the format the reviewer is asked for. */
export function parseReview(text: string): ReviewVerdict {
  const count = (re: RegExp) => text.split('\n').filter((l) => re.test(l)).length;
  const sha = /<!-- radome-review sha=([0-9a-f]{7,40}) -->/.exec(text)?.[1];
  const v = /VEREDICTO:\s*\**\s*(NO APTO|APTO)/i.exec(text)?.[1]?.toUpperCase();
  return {
    sha,
    blockers: count(/^\s*[-*\d.]*\s*\**\[?(BLOQUEANTE|BLOCKER)\]?/i),
    important: count(/^\s*[-*\d.]*\s*\**\[?(IMPORTANTE|IMPORTANT|MAJOR)\]?/i),
    minor: count(/^\s*[-*\d.]*\s*\**\[?(MENOR|MINOR|NIT)\]?/i),
    verdict: v === 'APTO' || v === 'NO APTO' ? v : undefined,
  };
}

// ---------------------------------------------------------------- MR body

export interface MrBodyInput {
  task?: Pick<Task, 'id' | 'title' | 'source' | 'url'> | undefined;
  /** First paragraph of the brief, or the commits' subjects. */
  summary: string;
  criteria: readonly { id: string; description: string; mandatory: boolean }[];
  evidence?:
    { commit: string; rows: readonly { id: string; status: GateStatus; artifact?: string }[] } | undefined;
  risk?: string | undefined;
  files: readonly string[];
  commits: readonly string[];
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The MR description (RF-M4-06): summary, criteria, evidence, risks, rollback and checklist. */
export function mrBody(i: MrBodyInput): string {
  const passed = new Set(i.evidence?.rows.filter((r) => r.status === 'PASS').map((r) => r.id) ?? []);
  const out = ['## Resumen', '', i.summary.trim() || '—', ''];
  if (i.task)
    out.push(
      i.task.source === 'local'
        ? `Tarea local ${i.task.id}: ${i.task.title}`
        : `Closes #${i.task.id}${i.task.url ? ` · ${i.task.url}` : ''}`,
      '',
    );
  out.push('## Criterios de aceptación', '');
  if (i.criteria.length)
    for (const c of i.criteria)
      out.push(
        `- [${passed.has(c.id) ? 'x' : ' '}] **${c.id}** ${c.description}${c.mandatory ? '' : ' (opcional)'}`,
      );
  else out.push('Sin manifiesto todavía: `rad analyze` los escribe en `.radome/tasks/<id>/manifest.yaml`.');
  out.push('', '## Evidencia', '');
  if (i.evidence) {
    out.push(
      `Commit \`${i.evidence.commit.slice(0, 12)}\``,
      '',
      '| Criterio | Estado | Artefacto |',
      '|---|---|---|',
    );
    for (const r of i.evidence.rows) out.push(`| ${cell(r.id)} | ${r.status} | ${cell(r.artifact ?? '—')} |`);
  } else out.push('Pendiente: la genera el runner de verificación sobre el SHA final.');
  out.push('', '## Cambios', '');
  if (i.commits.length) out.push(...i.commits.slice(0, 20).map((c) => `- ${c}`), '');
  out.push(
    `${i.files.length} ${i.files.length === 1 ? 'fichero' : 'ficheros'}${i.files.length ? ':' : ''}`,
    ...i.files.slice(0, 40).map((f) => `- \`${f}\``),
    ...(i.files.length > 40 ? [`- … y ${i.files.length - 40} más`] : []),
    '',
    '## Riesgos',
    '',
    i.risk
      ? `Riesgo ${i.risk} según el manifiesto de la tarea.`
      : 'Sin evaluar: falta el manifiesto de la tarea.',
    '',
    '## Rollback',
    '',
    'Revertir el commit de merge (`git revert -m 1 <merge>`); no hay migraciones ni cambios de configuración que deshacer salvo que se indique arriba.',
    '',
    '## Checklist',
    '',
    '- [ ] CI en verde sobre el SHA final',
    '- [ ] Evidencia válida para el SHA final',
    '- [ ] Revisión independiente sin bloqueantes',
    '- [ ] Diff dentro del alcance del manifiesto',
    '- [ ] Sin secretos en el diff',
    '- [ ] Merge aprobado y hecho por una persona',
    '',
    '---',
    '_Abierta con RADOME. Antes de fusionar: `rad mr validate`._',
  );
  return out.join('\n');
}

// ---------------------------------------------------------------- validation

/** What the daemon found about the branch; each step reads only its part. */
export interface MrFacts {
  headSha: string;
  conflicts: { state: 'clean' | 'conflicts' | 'unknown'; files: readonly string[]; base: string };
  mr: MergeRequest | null;
  evidence:
    | { state: 'missing' }
    | { state: 'invalid'; error: string }
    | { state: 'found'; errors: readonly string[] };
  review: { state: 'missing' } | ({ state: 'found' } & ReviewVerdict);
  scope: { manifest: readonly string[] | null; files: readonly string[] };
  secrets: readonly SecretFinding[];
  /** What the policy forbids an agent to do on its own (core/policy.ts). */
  policy: readonly PolicyFinding[];
}

/**
 * The part of a failed CI log a worker can act on: the lines that name an error, a failure or a
 * warning, then the end of the log. Runner noise (groups, shell, env, timestamps, colours) goes.
 */
// eslint-disable-next-line no-control-regex -- ANSI colours are exactly what this strips.
const ANSI = /\x1b\[[0-9;]*m|\^\[\[[0-9;]*m/g;

export function ciLogExcerpt(log: string, max = 30): string[] {
  const lines = log
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(ANSI, '')
        .replace(/^[^\t]*\t[^\t]*\t/, '')
        .replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/, '')
        .replace(/^##\[group\]/, '')
        .trimEnd(),
    )
    .filter((l) => l.trim() && !/^(##\[endgroup\]|shell:|env:|\s+[A-Z_]+: )/.test(l));
  const tail = lines.slice(-10);
  const hits = lines
    .slice(0, -10)
    .filter((l) => /error|fail|warn|×|✕|expected|exit code/i.test(l))
    .slice(-(max - tail.length));
  return [...hits, ...tail];
}

/** CI on the head commit, as the MR reports it (step `ci`, gate `ci_pass_on_final_sha`). */
export function ciOnHead(mr: MergeRequest | null, headSha: string): { status: GateStatus; detail: string } {
  if (!mr) return { status: 'BLOCKED', detail: 'no hay MR para esta rama: rad mr create' };
  if (mr.headSha && mr.headSha !== headSha)
    return {
      status: 'BLOCKED',
      detail: `la MR está en ${short(mr.headSha)} y tu rama en ${short(headSha)}: falta subir commits`,
    };
  const failed = mr.checks.filter((c) => c.status === 'fail');
  if (failed.length) return { status: 'FAIL', detail: `fallan ${failed.map((c) => c.name).join(', ')}` };
  const pending = mr.checks.filter((c) => c.status === 'pending');
  if (pending.length)
    return { status: 'BLOCKED', detail: `en curso: ${pending.map((c) => c.name).join(', ')}` };
  const passed = mr.checks.filter((c) => c.status === 'pass');
  if (!passed.length)
    return { status: 'BLOCKED', detail: `ningún check de CI informó sobre ${short(headSha)}` };
  return { status: 'PASS', detail: `${passed.length} checks en verde sobre ${short(headSha)}` };
}

/** The independent review of the head commit (step `review`, gate `no_blocking_findings`). */
export function reviewOnHead(
  r: MrFacts['review'],
  mr: MergeRequest | null,
  headSha: string,
): { status: GateStatus; detail: string } {
  if (mr?.reviewDecision === 'changes_requested')
    return { status: 'FAIL', detail: 'un revisor pidió cambios en la MR' };
  if (r.state === 'found') {
    if (r.blockers > 0 || r.verdict === 'NO APTO')
      return { status: 'FAIL', detail: `la revisión tiene ${r.blockers || 'algún'} hallazgo bloqueante` };
    if (r.sha && !headSha.startsWith(r.sha) && !r.sha.startsWith(headSha))
      return { status: 'BLOCKED', detail: `la revisión es de ${short(r.sha)}, no del último commit` };
    return {
      status: 'PASS',
      detail: `revisión independiente sin bloqueantes (${r.important} importantes, ${r.minor} menores)`,
    };
  }
  if (mr?.reviewDecision === 'approved') return { status: 'PASS', detail: 'un revisor aprobó la MR' };
  return { status: 'BLOCKED', detail: 'falta una revisión independiente' };
}

type Check = (f: MrFacts) => { status: GateStatus; detail: string };

const short = (sha: string) => sha.slice(0, 7);

const CHECKS: Record<string, Check> = {
  no_merge_conflicts: ({ conflicts: c }) =>
    c.state === 'clean'
      ? { status: 'PASS', detail: `se fusiona con ${c.base} sin conflictos` }
      : c.state === 'conflicts'
        ? {
            status: 'FAIL',
            detail: `conflictos con ${c.base}${c.files.length ? `: ${c.files.slice(0, 5).join(', ')}` : ''}`,
          }
        : { status: 'BLOCKED', detail: `no se pudo comprobar la fusión con ${c.base}` },

  ci_pass_on_head_sha: ({ mr, headSha }) => ciOnHead(mr, headSha),

  evidence_valid_for_head: ({ evidence: e, headSha }) =>
    e.state === 'missing'
      ? { status: 'BLOCKED', detail: 'no hay evidence.json en la carpeta de la tarea' }
      : e.state === 'invalid'
        ? { status: 'FAIL', detail: `evidence.json no se puede leer: ${e.error}` }
        : e.errors.length
          ? {
              status: e.errors.includes('SHA mismatch') && e.errors.length === 1 ? 'BLOCKED' : 'FAIL',
              detail: e.errors.includes('SHA mismatch')
                ? `la evidencia no es de ${short(headSha)}${e.errors.length > 1 ? `; además: ${e.errors.filter((x) => x !== 'SHA mismatch').join(', ')}` : ''}`
                : e.errors.join(', '),
            }
          : { status: 'PASS', detail: `evidencia válida para ${short(headSha)}` },

  independent_review_no_blockers: ({ review, mr, headSha }) => reviewOnHead(review, mr, headSha),

  diff_within_manifest_scope: ({ scope }) => {
    if (!scope.manifest) return { status: 'BLOCKED', detail: 'la tarea no tiene manifiesto con alcance' };
    const out = outOfScope(scope.files, scope.manifest);
    return out.length
      ? {
          status: 'FAIL',
          detail: `${out.length} ficheros fuera del alcance: ${out.slice(0, 5).join(', ')}${out.length > 5 ? '…' : ''}`,
        }
      : { status: 'PASS', detail: `${scope.files.length} ficheros dentro del alcance` };
  },

  no_secrets_in_diff: ({ secrets }) =>
    secrets.length
      ? {
          status: 'FAIL',
          detail: secrets
            .slice(0, 3)
            .map((s) => `${s.rule} en ${s.file}:${s.line}`)
            .join('; '),
        }
      : { status: 'PASS', detail: 'ningún secreto en las líneas añadidas' },

  diff_respects_policy: ({ policy, mr }) => {
    if (!policy.length) return { status: 'PASS', detail: 'nada que la política reserve a una persona' };
    const list = (fs: readonly PolicyFinding[]) =>
      fs
        .slice(0, 3)
        .map((f) => `${f.rule} en ${f.file}`)
        .join('; ') + (fs.length > 3 ? '…' : '');
    const hard = policy.filter((f) => f.hard);
    if (hard.length) return { status: 'FAIL', detail: list(hard) };
    if (mr?.reviewDecision === 'approved')
      return { status: 'PASS', detail: `una persona aprobó la MR con: ${list(policy)}` };
    return { status: 'BLOCKED', detail: `${list(policy)}: lo aprueba una persona en la MR` };
  },

  required_approvals: ({ mr }) => {
    if (!mr) return { status: 'BLOCKED', detail: 'no hay MR' };
    if (mr.state !== 'open')
      return { status: 'BLOCKED', detail: `la MR está ${mr.state === 'merged' ? 'fusionada' : 'cerrada'}` };
    if (mr.draft)
      return { status: 'BLOCKED', detail: 'la MR sigue en borrador: márcala lista para revisión' };
    if (mr.reviewDecision === 'review_required')
      return { status: 'BLOCKED', detail: 'falta la aprobación que exige el repositorio' };
    return {
      status: 'PASS',
      detail:
        mr.reviewDecision === 'approved'
          ? 'aprobada; el merge lo hace una persona'
          : 'el repositorio no exige aprobaciones; el merge lo hace una persona',
    };
  },
};

/** Run the steps of `mr-validate` over the facts, in order. RADOME never merges: a human does. */
export function validateMr(
  wf: StepWorkflowFile,
  facts: MrFacts,
): { steps: MrStep[]; ready: boolean; next?: MrStep; result?: string } {
  const steps: MrStep[] = wf.steps.map((s) => {
    const check = CHECKS[s.check];
    const r = check
      ? check(facts)
      : { status: 'BLOCKED' as const, detail: `RADOME no sabe comprobar ${s.check}` };
    return r.status === 'PASS'
      ? { id: s.id, check: s.check, ...r }
      : { id: s.id, check: s.check, ...r, action: s.on_fail };
  });
  const next = steps.find((s) => s.status !== 'PASS');
  return next ? { steps, ready: false, next } : { steps, ready: true, result: wf.result };
}

/** Who a task folder was prepared for: `.radome/tasks/<id>/issue.json`, written by the analysis. */
export interface TaskFolderOwner {
  id: string;
  url?: string | undefined;
  createdAt?: string | undefined;
}

/**
 * Whether the files already in an issue's folder belong to another task with the same number
 * (a repository that restarted its numbering, an issue deleted and reused). With the owner the
 * analysis left, it must be this issue; without one, files committed before the issue existed
 * cannot be its own. Returns why they are stale, or undefined when they may be this task's.
 */
export function staleTaskFolder(
  task: Pick<Task, 'id' | 'url' | 'createdAt'>,
  folder: { files: readonly string[]; owner?: TaskFolderOwner | undefined; lastCommit?: string | undefined },
): string | undefined {
  if (!folder.files.length) return undefined;
  const o = folder.owner;
  if (o) {
    if (o.url && task.url && o.url !== task.url) return `son de ${o.url}`;
    if (o.createdAt && task.createdAt && o.createdAt !== task.createdAt)
      return `son de otra issue ${o.id}, creada el ${o.createdAt.slice(0, 10)}`;
    return undefined;
  }
  if (folder.lastCommit && task.createdAt && Date.parse(folder.lastCommit) < Date.parse(task.createdAt))
    return `su último commit (${folder.lastCommit.slice(0, 10)}) es anterior a la issue (${task.createdAt.slice(0, 10)})`;
  return undefined;
}
