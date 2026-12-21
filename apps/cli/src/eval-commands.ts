import type { EvalCaseResult, EvalRun, EvalSummary } from '@radome/protocol';
import { UsageError, flagList, flagStr, type Parsed } from './args.ts';
import type { RadClient } from './client.ts';
import { mark } from './output.ts';
import type { WorkEnv } from './work-commands.ts';

interface Outcome {
  code: number;
  data?: unknown;
  lines: string[];
}

/** Exit code of a finished run that does not reach the thresholds (or whose candidate is not better). */
export const EXIT_EVAL_FAILED = 1;

const secs = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 60_000).toFixed(1)} min`);
const kTokens = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/**
 * A holdout case in a candidate's run: its line says only that it ran. The run's total says how
 * the holdout went, without the checks that would let a skill be tuned to it.
 */
const hidden = (r: EvalCaseResult, run: Pick<EvalRun, 'candidate'> | undefined) =>
  r.holdout === true && run?.candidate !== undefined;

/** One line per case run, and its failed checks under it. */
export function caseLines(
  r: EvalCaseResult,
  env: Pick<WorkEnv, 'style'>,
  run?: Pick<EvalRun, 'candidate'>,
): string[] {
  const variant = r.variant === 'candidate' ? ' candidata' : '';
  const target = r.target ? ` [${r.target}]` : '';
  if (hidden(r, run))
    return [
      `· ${r.caseId}${variant}${target}  ${r.skill.padEnd(15)} holdout: cuenta en el total, sin detalle  ${secs(r.ms)}`,
    ];
  const bad = r.critical.length > 0 || r.error !== undefined;
  const state = bad ? 'fail' : r.score >= 90 ? 'ok' : 'warn';
  const lines = [
    `${mark(state, env.style)} ${r.caseId}${variant}${target}${r.holdout ? ' holdout' : ''}  ${r.skill.padEnd(15)} ${String(r.score).padStart(5)}  ${(r.verdict ?? '—').padEnd(15)} ${secs(r.ms)}${r.agentRunId ? ` · ${r.agentRunId}` : ''}`,
  ];
  if (r.error) lines.push(`      ${r.error}`);
  for (const k of r.checks.filter((k) => !k.passed))
    lines.push(`      ${k.critical ? 'CRÍTICO ' : ''}${k.id}${k.detail ? `: ${k.detail}` : ''}`);
  if (r.changed.length) lines.push(`      ficheros tocados: ${r.changed.slice(0, 6).join(', ')}`);
  return lines;
}

const summaryLine = (name: string, s: EvalSummary, run: EvalRun) =>
  `${name}: ${s.score} de media · ${s.critical} fallos críticos · ${s.cases} casos · ${secs(s.ms)} · ${kTokens(s.tokens)} tokens → ${s.passed ? 'PASA' : 'NO PASA'} (mínimo ${run.thresholds.min_score}, críticos ≤ ${run.thresholds.max_critical})`;

export function evalLines(run: EvalRun, env: Pick<WorkEnv, 'style'>): string[] {
  const head = `EVALS · ${run.id}${run.skill ? ` · ${run.skill}` : ''}${run.engine ? ` · ${run.engine}${run.model ? ` ${run.model}` : ''}` : ''} · ${run.results.length}/${run.planned} casos${run.state === 'running' ? ' · en marcha' : ''}`;
  const lines = [head, ''];
  for (const r of run.results) lines.push(...caseLines(r, env, run));
  if (run.error) lines.push('', `${mark('fail', env.style)} ${run.error}`);
  const s = run.summary;
  if (s) {
    lines.push('', summaryLine(run.candidate ? 'Kit' : 'Resultado', s.baseline, run));
    if (s.candidate) lines.push(summaryLine('Candidata', s.candidate, run));
    for (const t of s.targets ?? []) {
      lines.push(summaryLine(`  ${t.target}${t.candidate ? ', kit' : ''}`, t.baseline, run));
      if (t.candidate) lines.push(summaryLine(`  ${t.target}, candidata`, t.candidate, run));
    }
    if (s.holdout) {
      lines.push(summaryLine(`  holdout${s.holdout.candidate ? ', kit' : ''}`, s.holdout.baseline, run));
      if (s.holdout.candidate) lines.push(summaryLine('  holdout, candidata', s.holdout.candidate, run));
    }
    if (s.candidate)
      lines.push(
        s.candidateBetter
          ? `${mark('ok', env.style)} La candidata mejora o iguala al kit sin fallos críticos nuevos, también en el holdout y con cada motor: se puede proponer.`
          : `${mark('fail', env.style)} La candidata no mejora al kit${s.holdout?.candidate && (s.holdout.candidate.score < s.holdout.baseline.score || s.holdout.candidate.critical > s.holdout.baseline.critical) ? ' (empeora en el holdout)' : ''}: no la propongas.`,
      );
    else if (s.targets && !s.passed)
      lines.push(
        `${mark('fail', env.style)} No pasa con todos los motores: ${s.targets
          .filter((t) => !t.baseline.passed)
          .map((t) => t.target)
          .join(', ')}.`,
      );
  }
  lines.push('', `Carpetas de trabajo y run.json en ~/.radome/evals/${run.id}/`);
  return lines;
}

const passed = (run: EvalRun) =>
  run.state === 'done' &&
  run.summary !== undefined &&
  (run.summary.passed ??
    (run.summary.candidate ? run.summary.candidateBetter === true : run.summary.baseline.passed));

/** `--models claude,codex/gpt-6-luna`: engines, each with its model if it says one. */
export function parseModels(list: readonly string[]): { engine: string; model?: string }[] {
  return list.map((x) => {
    const [engine, ...rest] = x.split('/');
    const model = rest.join('/');
    if (!engine || (rest.length && !model))
      throw new UsageError(`--models espera motor o motor/modelo separados por comas: «${x}»`);
    return model ? { engine, model } : { engine };
  });
}

/**
 * `rad eval run [--skill s] [--case E01,E02] [--candidate carpeta] [--engine m] [--model x]
 * [--models a,b/modelo] [--timeout min]`
 * and `rad eval report [<id>]` (RF-M3-08, ADR-0021).
 */
export async function evalCmd(c: RadClient, p: Parsed, env: WorkEnv, pollMs = 2000): Promise<Outcome> {
  if ((p.action ?? 'report') === 'report') {
    const run = await c.call('eval.get', p.args[0] ? { id: p.args[0] } : {});
    return {
      code: passed(run) || run.state === 'running' ? 0 : EXIT_EVAL_FAILED,
      data: run,
      lines: evalLines(run, env),
    };
  }
  const timeout = flagStr(p, 'timeout');
  if (timeout !== undefined && !(Number(timeout) >= 1 && Number(timeout) <= 60))
    throw new UsageError('--timeout espera minutos, de 1 a 60');
  const engine = flagStr(p, 'engine');
  const models = flagList(p, 'models');
  if (models?.length && (engine || flagStr(p, 'model')))
    throw new UsageError('usa --models o --engine/--model, no los dos');
  const started = await c.call('eval.run', {
    ...(flagStr(p, 'skill') ? { skill: flagStr(p, 'skill')! } : {}),
    ...(flagList(p, 'case')?.length ? { cases: flagList(p, 'case')! } : {}),
    ...(flagStr(p, 'candidate') ? { candidate: flagStr(p, 'candidate')! } : {}),
    ...(engine ? { engine: engine as never } : {}),
    ...(flagStr(p, 'model') ? { model: flagStr(p, 'model')! } : {}),
    ...(models?.length ? { targets: parseModels(models) as never } : {}),
    ...(timeout ? { timeoutMin: Number(timeout) } : {}),
  });
  if (p.flags['detach'])
    return {
      code: 0,
      data: started,
      lines: [
        `${mark('ok', env.style)} ${started.id} · ${started.planned} casos en marcha, uno detrás de otro`,
        `Síguelo con rad eval report ${started.id}`,
      ],
    };
  if (!env.json)
    env.write(
      `▸ ${started.id} · ${started.planned} casos con agentes reales, uno detrás de otro (Ctrl+C deja de esperar; la ejecución sigue)`,
    );
  let shown = 0;
  let run: EvalRun;
  let stop = false;
  const off = env.onInterrupt(() => (stop = true));
  try {
    for (;;) {
      run = await c.call('eval.get', { id: started.id });
      if (!env.json)
        for (; shown < run.results.length; shown++)
          for (const l of caseLines(run.results[shown]!, env, run)) env.write(l);
      if (run.state !== 'running' || stop) break;
      await new Promise((r) => setTimeout(r, pollMs));
    }
  } finally {
    off();
  }
  if (run.state === 'running')
    return { code: 0, data: run, lines: [`Sigue en marcha: rad eval report ${run.id}`] };
  const lines = evalLines(run, env).slice(
    2 + run.results.reduce((n, r) => n + caseLines(r, env, run).length, 0),
  );
  return { code: passed(run) ? 0 : EXIT_EVAL_FAILED, data: run, lines };
}
