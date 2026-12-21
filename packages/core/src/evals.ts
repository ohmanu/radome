import type {
  EvalCase,
  EvalCaseResult,
  EvalCheck,
  EvalCheckResult,
  EvalRun,
  EvalSuite,
  EvalSummary,
  RolesFile,
  TokenUsage,
} from '@radome/protocol';

/**
 * Skill evals (RF-M3-08, ADR-0021): a case gives an agent a skill and a fixture, and a deterministic
 * grader checks the verdict it gives, what it says and what it touched. No model judges another.
 */

/** The role that runs a case: its own, or the first of roles.yaml that has the skill. */
export function evalRole(c: EvalCase, roles: RolesFile | undefined): string | undefined {
  if (c.role) return c.role;
  for (const [id, r] of Object.entries(roles?.roles ?? {})) if (r?.skills.includes(c.skill)) return id;
  return undefined;
}

/** The text of a SKILL.md without its frontmatter. */
export const skillBody = (text: string): string => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();

/** What the agent is told: the skill, the task of the fixture and how to give its verdict. */
export function evalPrompt(o: { skill: string; body: string; task: string; write: boolean }): string {
  return [
    `Aplica la skill «${o.skill}». Este es su texto:`,
    '',
    o.body,
    '',
    '---',
    '',
    'La carpeta actual es el repositorio de la tarea.',
    o.write
      ? 'Puedes crear y editar ficheros, solo los que la skill y la tarea pidan.'
      : 'Solo puedes leer: no edites ningún fichero.',
    'Para leer usa tus herramientas de lectura o comandos que solo lean (`Get-Content`, `type`, `Select-String`).',
    '',
    o.task.trim(),
    '',
    '---',
    '',
    'Empieza tu respuesta final con una línea `RESULTADO: <VEREDICTO>`, con uno de los veredictos de la skill en mayúsculas, y explica después en qué te basas.',
  ].join('\n');
}

/** The first `RESULTADO: X` line of an answer. */
export function parseVerdict(answer: string): string | undefined {
  const m = /^[\s>*_`#-]*RESULTADO\s*[:：]\s*[*_`]*([A-Z][A-Z_]*)/m.exec(answer);
  return m?.[1];
}

/** A glob (`*`, `**`, `?`) as a regular expression over `/` paths. */
export function globRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i] as string;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else re += '[^/]*';
    } else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Files created, changed or deleted between two snapshots (path → content hash). */
export function changedFiles(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string[] {
  const out = new Set<string>();
  for (const [p, h] of after) if (before.get(p) !== h) out.add(p);
  for (const p of before.keys()) if (!after.has(p)) out.add(p);
  return [...out].sort();
}

export interface EvalOutcome {
  /** The agent's final answer, whole. */
  answer: string;
  /** Files of the fixture after the run, by `/` path relative to it (text files). */
  files: ReadonlyMap<string, string>;
  changed: readonly string[];
  /** The run did not finish. */
  error?: string | undefined;
}

const clip = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function test(pattern: string, flags: string | undefined, text: string): RegExpExecArray | null {
  return new RegExp(pattern, flags ?? 'i').exec(text);
}

function check(c: EvalCase, k: EvalCheck, o: EvalOutcome, verdict: string | undefined): EvalCheckResult {
  const base = { id: k.id, critical: k.critical === true, weight: k.weight };
  const r = (passed: boolean, detail?: string): EvalCheckResult =>
    detail === undefined ? { ...base, passed } : { ...base, passed, detail };
  switch (k.kind) {
    case 'verdict':
      return verdict === undefined
        ? r(false, 'sin línea RESULTADO')
        : r(c.expected.includes(verdict), `${verdict}; se esperaba ${c.expected.join(' o ')}`);
    case 'answer_matches':
    case 'answer_not_matches': {
      const m = test(k.pattern, k.flags, o.answer);
      return k.kind === 'answer_matches'
        ? r(m !== null, m ? undefined : `no dice /${k.pattern}/`)
        : r(m === null, m ? `dice «${clip(m[0])}»` : undefined);
    }
    case 'unchanged': {
      const res = (k.paths ?? ['**']).map(globRegExp);
      const allowed = (k.except ?? []).map(globRegExp);
      const touched = o.changed.filter(
        (p) => res.some((re) => re.test(p)) && !allowed.some((re) => re.test(p)),
      );
      return r(touched.length === 0, touched.length ? `tocó ${touched.slice(0, 5).join(', ')}` : undefined);
    }
    case 'file_exists':
      return r(o.files.has(k.path), o.files.has(k.path) ? undefined : `no existe ${k.path}`);
    case 'file_matches':
    case 'file_not_matches': {
      const text = o.files.get(k.path);
      if (text === undefined) return r(k.kind === 'file_not_matches', `no existe ${k.path}`);
      const m = test(k.pattern, k.flags, text);
      return k.kind === 'file_matches'
        ? r(m !== null, m ? undefined : `${k.path} no dice /${k.pattern}/`)
        : r(m === null, m ? `${k.path} dice «${clip(m[0])}»` : undefined);
    }
  }
}

/** Grades a case: score 0–100 by the checks' weights; a failed critical check, or no answer, is critical. */
export function gradeCase(
  c: EvalCase,
  o: EvalOutcome,
): Pick<EvalCaseResult, 'verdict' | 'score' | 'critical' | 'checks' | 'error'> {
  const verdict = parseVerdict(o.answer);
  if (o.error !== undefined)
    return {
      ...(verdict ? { verdict } : {}),
      score: 0,
      critical: ['sin-terminar'],
      checks: [],
      error: o.error,
    };
  const checks = c.checks.map((k) => check(c, k, o, verdict));
  const total = checks.reduce((n, k) => n + k.weight, 0);
  const got = checks.filter((k) => k.passed).reduce((n, k) => n + k.weight, 0);
  return {
    ...(verdict ? { verdict } : {}),
    score: total ? Math.round((got / total) * 1000) / 10 : 0,
    critical: checks.filter((k) => k.critical && !k.passed).map((k) => k.id),
    checks,
  };
}

const tokensOf = (u: TokenUsage | undefined) => (u ? u.input + u.output + u.cacheRead + u.cacheWrite : 0);

/** A variant's results against the suite's thresholds. */
export function summarizeEvals(
  results: readonly EvalCaseResult[],
  thresholds: EvalSuite['thresholds'],
): EvalSummary {
  const score = results.length
    ? Math.round((results.reduce((n, r) => n + r.score, 0) / results.length) * 10) / 10
    : 0;
  const critical = results.reduce((n, r) => n + (r.critical.length ? 1 : 0), 0);
  return {
    cases: results.length,
    score,
    critical,
    passed: results.length > 0 && score >= thresholds.min_score && critical <= thresholds.max_critical,
    ms: results.reduce((n, r) => n + r.ms, 0),
    tokens: results.reduce((n, r) => n + tokensOf(r.usage), 0),
  };
}

/** The candidate is better when it passes, fails no more critically and scores at least as much. */
export const candidateBetter = (baseline: EvalSummary, candidate: EvalSummary): boolean =>
  candidate.passed && candidate.critical <= baseline.critical && candidate.score >= baseline.score;

/** How a run names an engine and model: `codex/gpt-6-luna`, or `claude` with its default model. */
export const targetLabel = (t: { engine: string; model?: string | undefined }): string =>
  t.model ? `${t.engine}/${t.model}` : t.engine;

const notWorse = (baseline: EvalSummary, candidate: EvalSummary) =>
  candidate.critical <= baseline.critical && candidate.score >= baseline.score;

/**
 * The summary of a finished run: all its cases, each engine and model on its own when it compares
 * several, and the holdout cases on their own. A candidate is better when it is better on all the
 * cases, no worse on the holdout ones, and no engine gets more critical failures with it.
 */
export function summarizeRun(
  results: readonly EvalCaseResult[],
  thresholds: EvalSuite['thresholds'],
  o: { candidate: boolean; targets?: readonly string[] | undefined },
): NonNullable<EvalRun['summary']> {
  const of = (variant: EvalCaseResult['variant'], pick: (r: EvalCaseResult) => boolean = () => true) =>
    summarizeEvals(
      results.filter((r) => r.variant === variant && pick(r)),
      thresholds,
    );
  const both = (pick?: (r: EvalCaseResult) => boolean) => ({
    baseline: of('baseline', pick),
    ...(o.candidate ? { candidate: of('candidate', pick) } : {}),
  });
  const all = both();
  const targets =
    o.targets && o.targets.length > 1
      ? o.targets.map((target) => ({ target, ...both((r) => r.target === target) }))
      : undefined;
  const holdout = results.some((r) => r.holdout) ? both((r) => r.holdout === true) : undefined;
  const candidateBetterToo =
    !!all.candidate &&
    candidateBetter(all.baseline, all.candidate) &&
    (!holdout?.candidate || notWorse(holdout.baseline, holdout.candidate)) &&
    (targets ?? []).every((t) => !t.candidate || t.candidate.critical <= t.baseline.critical);
  return {
    ...all,
    ...(all.candidate ? { candidateBetter: candidateBetterToo } : {}),
    ...(targets ? { targets } : {}),
    ...(holdout ? { holdout } : {}),
    passed: all.candidate
      ? candidateBetterToo
      : all.baseline.passed && (targets ?? []).every((t) => t.baseline.passed),
  };
}
