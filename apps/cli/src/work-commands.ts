import {
  Engine,
  TaskType,
  type MergeRequest,
  type MrStep,
  type Task,
  type TaskFilter,
} from '@radome/protocol';
import { UsageError, flagList, flagStr, type Parsed } from './args.ts';
import type { RadClient } from './client.ts';
import { agentOutcome, followAgent, type AgentEnv } from './agent-commands.ts';
import { engineModel } from './agents-view.ts';
import { renderGraphText } from './graph-text.ts';
import { mark, table } from './output.ts';

export interface WorkEnv extends AgentEnv {
  /** Ask the person something in this terminal; undefined when no one can answer (no TTY). */
  ask: (question: string) => Promise<string | undefined>;
}

interface Outcome {
  code: number;
  data?: unknown;
  lines: string[];
}

/** Exit codes this module adds (commands.ts lists them all). */
export const EXIT_GATE = 3;
export const EXIT_APPROVAL = 7;

const ok = (lines: string[], data?: unknown): Outcome => ({ code: 0, data, lines });

/** Where the call is: this folder and, inside RADOME, this terminal's session. */
const scope = (env: WorkEnv) => ({
  dir: env.cwd,
  ...(env.env['RADOME_SESSION'] ? { sessionId: env.env['RADOME_SESSION'] } : {}),
});

const taskRef = (t: Pick<Task, 'id' | 'source'>) => (t.source === 'local' ? t.id : `#${t.id}`);

const yes = (a: string | undefined) => /^(s|si|sí|y|yes)$/i.test((a ?? '').trim());

/** Confirm a publishing action (policy: mandatory_human_approval). `--yes` answers for the person. */
async function confirmed(p: Parsed, env: WorkEnv, question: string): Promise<boolean | undefined> {
  if (p.flags['yes']) return true;
  if (env.json) return undefined;
  const a = await env.ask(`${question} [s/N] `);
  return a === undefined ? undefined : yes(a);
}

function parseNumber(v: string | undefined, what: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v.replace(/^[#!]/, ''));
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`${what} es un número: ${v}`);
  return n;
}

function taskLines(tasks: Task[]): string[] {
  return table(
    ['ID', 'TIPO', 'TÍTULO', 'ETIQUETAS', 'ASIGNADA'],
    tasks.map((t) => [
      taskRef(t),
      t.type,
      `${t.title.slice(0, 60)}${t.state === 'closed' ? ' (cerrada)' : ''}`,
      t.labels.join(', '),
      t.assignees.join(', '),
    ]),
  );
}

// ---------------------------------------------------------------- rad task

/** `rad task list|show|new|pick`: issues of the forge and local tasks (RF-M4-03). */
export async function taskCmd(c: RadClient, p: Parsed, env: WorkEnv): Promise<Outcome> {
  const action = p.action ?? 'list';
  switch (action) {
    case 'list': {
      const state = flagStr(p, 'state');
      if (state && !['open', 'closed', 'all'].includes(state))
        throw new UsageError('--state es open, closed o all');
      const source = flagStr(p, 'source');
      if (source && !['forge', 'local', 'all'].includes(source))
        throw new UsageError('--source es forge, local o all');
      const filter: TaskFilter = {};
      for (const k of ['label', 'milestone', 'assignee', 'search'] as const) {
        const v = flagStr(p, k);
        if (v) filter[k] = v;
      }
      if (state) filter.state = state as 'open';
      if (source) filter.source = source as 'all';
      const limit = parseNumber(flagStr(p, 'limit'), '--limit');
      const r = await c.call('task.list', { ...scope(env), filter, ...(limit ? { limit } : {}) });
      const warn = r.warnings.map((w) => `${mark('warn', env.style)} ${w}`);
      if (!r.tasks.length)
        return ok([...warn, 'No hay tareas. Crea una local con: rad task new "<título>"'], r);
      return ok([...taskLines(r.tasks), ...(warn.length ? ['', ...warn] : [])], r);
    }
    case 'show': {
      const ref = p.args[0];
      if (!ref) throw new UsageError('uso: rad task show <tarea>   (12, #12 o L1)');
      const r = await c.call('task.show', { ...scope(env), ref });
      const t = r.task;
      return ok(
        [
          `${taskRef(t)} · ${t.title}`,
          `  tipo ${t.type} · ${t.state === 'open' ? 'abierta' : 'cerrada'}${t.labels.length ? ` · ${t.labels.join(', ')}` : ''}${t.milestone ? ` · hito ${t.milestone}` : ''}${t.assignees.length ? ` · ${t.assignees.join(', ')}` : ''}`,
          ...(t.url ? [`  ${t.url}`] : []),
          `  rama     ${r.branch ?? `ninguna · rad branch new ${t.id}`}`,
          ...(r.worktree ? [`  worktree ${r.worktree}`] : []),
          ...(r.mr ? [`  MR       ${r.mr.number}${r.mr.draft ? ' (borrador)' : ''} · ${r.mr.url}`] : []),
          `  análisis ${
            r.artifacts
              .filter((a) => a.exists)
              .map((a) => a.kind)
              .join(', ') || `pendiente · rad analyze ${t.id}`
          }`,
          ...(t.body.trim() ? ['', ...t.body.trim().split('\n').slice(0, 30)] : []),
        ],
        r,
      );
    }
    case 'new': {
      const title = p.args.join(' ').trim();
      if (!title)
        throw new UsageError(
          'uso: rad task new "<título>" [--type feat|fix|docs|refactor|chore|spike] [--label a,b] [--body texto]',
        );
      const type = flagStr(p, 'type');
      if (type && !TaskType.safeParse(type).success)
        throw new UsageError(`--type es ${TaskType.options.join(', ')}`);
      const t = await c.call('task.new', {
        ...scope(env),
        title,
        ...(type ? { type: type as TaskType } : {}),
        ...(flagList(p, 'label') ? { labels: flagList(p, 'label')! } : {}),
        ...(flagStr(p, 'body') ? { body: flagStr(p, 'body')! } : {}),
      });
      return ok(
        [
          `${mark('ok', env.style)} tarea ${t.id} · ${t.title} · .radome/tasks/${t.id}/task.md`,
          `  siguiente: rad branch new ${t.id}`,
        ],
        t,
      );
    }
    case 'pick': {
      let ref = p.args[0];
      if (!ref) {
        const r = await c.call('task.list', scope(env));
        if (!r.tasks.length) return ok(['No hay tareas abiertas. Crea una con: rad task new "<título>"'], r);
        const lines = r.tasks
          .slice(0, 20)
          .map((t, i) => `  ${String(i + 1).padStart(2)}. ${taskRef(t).padEnd(5)} ${t.title}`);
        if (env.json) throw new UsageError('uso: rad task pick <tarea>');
        for (const l of lines) env.write(l);
        const a = await env.ask('Número de la tarea (Intro para salir): ');
        if (a === undefined)
          throw new UsageError('uso: rad task pick <tarea>   (sin terminal interactiva, di cuál)');
        const n = Number(a.trim());
        if (!a.trim()) return ok([]);
        const t = r.tasks[n - 1];
        if (!Number.isInteger(n) || !t)
          throw new UsageError(`elige un número entre 1 y ${Math.min(20, r.tasks.length)}`);
        ref = t.id;
      }
      const sessionId = env.env['RADOME_SESSION'] ?? flagStr(p, 'session');
      const r = await c.call('task.pick', { ref, dir: env.cwd, ...(sessionId ? { sessionId } : {}) });
      return ok(
        [
          `${mark('ok', env.style)} la sesión trabaja en ${taskRef(r.task)} · ${r.task.title}`,
          `  siguiente: rad branch new ${r.task.id}   (rama, worktree y sesión propia)`,
        ],
        r,
      );
    }
  }
  throw new UsageError('uso: rad task list|show|new|pick');
}

// ---------------------------------------------------------------- rad branch

/** `rad branch list|graph|new`: branches, the graph in lanes, and a branch per task (RF-M4-02/04). */
export async function branchCmd(c: RadClient, p: Parsed, env: WorkEnv): Promise<Outcome> {
  const action = p.action ?? 'list';
  if (action === 'new') {
    const ref = p.args[0];
    if (!ref) throw new UsageError('uso: rad branch new <tarea> [--base rama] [--here] [--no-session]');
    const base = flagStr(p, 'base');
    const r = await c.call('branch.new', {
      ...scope(env),
      ref,
      ...(base ? { base } : {}),
      ...(p.flags['here'] ? { here: true } : {}),
      ...(p.flags['no-session'] ? { noSession: true } : {}),
    });
    return ok(
      [
        `${mark('ok', env.style)} rama ${r.branch}${r.existed ? ' (ya existía)' : ` desde ${r.base}`} · ${taskRef(r.task)} ${r.task.title}`,
        ...(r.worktree ? [`  worktree ${r.worktree}`] : []),
        ...(r.sessionId
          ? [`  sesión   ${r.sessionId}${r.worktree ? ` (cd "${r.worktree}" fuera de RADOME)` : ''}`]
          : []),
        `  siguiente: rad analyze ${r.task.id}`,
      ],
      r,
    );
  }
  if (action === 'graph') {
    const limit = parseNumber(flagStr(p, 'limit'), '--limit') ?? 40;
    const r = await c.call('git.graph', { ...scope(env), limit, all: !p.flags['here'] });
    const art = renderGraphText(r.rows, r.lanes);
    const w = Math.max(1, r.lanes * 2 - 1);
    const lines = r.rows.flatMap((row, i) => {
      const refs = row.refs.length ? ` (${row.refs.join(', ')})` : '';
      const a = art[i]!;
      return [
        `${a.node.padEnd(w)}  ${row.short} ${row.subject}${refs}  · ${row.author}, ${row.date.slice(0, 10)}`,
        ...(a.joint && i < r.rows.length - 1 ? [a.joint] : []),
      ];
    });
    return ok([...lines, ...(r.more ? [`… más con --limit ${limit * 2}`] : [])], r);
  }
  if (action !== 'list') throw new UsageError('uso: rad branch list|graph|new');
  const r = await c.call('git.branches', { ...scope(env), remote: Boolean(p.flags['all']) });
  const rows = r.branches.map((b) => [
    b.current ? '▶' : '',
    b.name,
    b.gone
      ? 'remota borrada'
      : b.upstream
        ? `↑${b.ahead ?? 0} ↓${b.behind ?? 0}`
        : b.remote
          ? ''
          : 'sin subir',
    b.mr ? `MR ${b.mr.number}${b.mr.draft ? ' borrador' : ''}` : '',
    b.worktree ?? '',
  ]);
  return ok(
    [
      ...table(['', 'RAMA', 'REMOTA', 'MR', 'WORKTREE'], rows),
      ...(r.mrs
        ? []
        : ['', `${mark('warn', env.style)} sin MR: no se pudo preguntar a la forja (gh o glab con sesión)`]),
    ],
    r,
  );
}

// ---------------------------------------------------------------- rad analyze

export async function analyzeCmd(c: RadClient, p: Parsed, env: WorkEnv): Promise<Outcome> {
  const ref = p.args[0];
  if (!ref)
    throw new UsageError(
      'uso: rad analyze <tarea> [--architect] [--engine motor] [--model modelo] [--detach]',
    );
  const engine = flagStr(p, 'engine');
  if (engine && !Engine.safeParse(engine).success) throw new UsageError(`motor desconocido: ${engine}`);
  const model = flagStr(p, 'model');
  let dir = '';
  const r = await followAgent(
    c,
    async () => {
      const a = await c.call('task.analyze', {
        ...scope(env),
        ref,
        ...(p.flags['architect'] ? { architect: true } : {}),
        ...(engine ? { engine: engine as Engine } : {}),
        ...(model ? { model } : {}),
      });
      dir = a.dir;
      if (!env.json) env.write(`Análisis de ${ref} en ${a.dir}`);
      if (a.cleared && !env.json)
        env.write(
          `${mark('warn', env.style)} la carpeta tenía ficheros de otra tarea con el mismo número (${a.cleared}): quitados, siguen en el historial de git`,
        );
      return a.agents[0]!;
    },
    env,
    Boolean(p.flags['detach']),
  );
  const out = agentOutcome(r.run, env, r.detached);
  if (out.code === 0 && !r.detached)
    out.lines.push(
      `  brief, manifiesto y plan en ${dir}`,
      p.flags['architect']
        ? '  el Architect sigue ahora: rad agents'
        : `  siguiente: implementa y luego rad mr create`,
    );
  return { ...out, data: { agent: r.run, dir } };
}

// ---------------------------------------------------------------- rad mr

function mrLine(mr: MergeRequest): string {
  const ci = mr.checks.length
    ? mr.checks
        .map(
          (c) =>
            `${c.name} ${c.status === 'pass' ? '■' : c.status === 'fail' ? '✕' : c.status === 'pending' ? '…' : '·'}`,
        )
        .join(' ')
    : 'sin checks';
  return `MR ${mr.number} · ${mr.title} · ${mr.head} → ${mr.base} · ${mr.state === 'open' ? (mr.draft ? 'borrador' : 'abierta') : mr.state === 'merged' ? 'fusionada' : 'cerrada'} · CI ${ci}`;
}

const STEP_MARK = { PASS: 'ok', FAIL: 'fail', BLOCKED: 'warn' } as const;

export function stepLines(steps: MrStep[], env: Pick<WorkEnv, 'style'>): string[] {
  return steps.flatMap((s) => [
    `${mark(STEP_MARK[s.status], env.style)} ${s.id.padEnd(10)} ${s.status.padEnd(8)} ${s.detail}`,
    ...(s.action ? [`  ${' '.repeat(10)} → ${s.action}`] : []),
  ]);
}

/** `rad mr create|status|validate|review` (RF-M4-06/07/08). RADOME never merges. */
export async function mrCmd(c: RadClient, p: Parsed, env: WorkEnv): Promise<Outcome> {
  const action = p.action ?? 'status';
  switch (action) {
    case 'create': {
      const base = flagStr(p, 'base');
      const title = flagStr(p, 'title');
      const args = {
        ...scope(env),
        ...(p.args[0] ? { ref: p.args[0] } : {}),
        ...(base ? { base } : {}),
        ...(title ? { title } : {}),
        draft: !p.flags['ready'],
      };
      const preview = await c.call('mr.create', args);
      if (preview.mr && !preview.created)
        return ok(
          [
            `${mark('ok', env.style)} ya hay una MR abierta para ${preview.branch}`,
            `  ${mrLine(preview.mr)}`,
            `  ${preview.mr.url}`,
          ],
          preview,
        );
      const what = `${args.draft ? 'MR en borrador' : 'MR'} «${preview.title}» de ${preview.branch} a ${preview.base}`;
      if (!env.json)
        for (const l of [
          `Se abrirá la ${what}.`,
          ...(preview.push ? [`Antes se sube la rama ${preview.branch} a origin.`] : []),
          '',
          ...preview.body.split('\n'),
          '',
          ...(preview.warnings ?? []).map((warning) => `${mark('warn', env.style)} ${warning}`),
        ])
          env.write(l);
      const answer = await confirmed(
        p,
        env,
        preview.push ? '¿Subir la rama y abrir la MR?' : '¿Abrir la MR?',
      );
      if (answer === undefined)
        return { code: EXIT_APPROVAL, data: preview, lines: ['Necesita tu aprobación: repite con --yes'] };
      if (!answer) return ok(['No se ha publicado nada.'], preview);
      const r = await c.call('mr.create', { ...args, confirm: true });
      return ok(
        [
          `${mark('ok', env.style)} ${r.mr ? mrLine(r.mr) : 'MR creada'}`,
          `  ${r.mr?.url ?? ''}`,
          '  siguiente: rad mr validate',
        ],
        r,
      );
    }
    case 'status': {
      const number = parseNumber(p.args[0], 'la MR');
      const r = await c.call('mr.status', { ...scope(env), ...(number ? { number } : {}) });
      if (!r.mr) return ok([`No hay MR para ${r.branch}. Ábrela con: rad mr create`], r);
      const mr = r.mr;
      return ok(
        [
          mrLine(mr),
          `  ${mr.url}`,
          `  revisión  ${mr.reviewDecision === 'approved' ? 'aprobada' : mr.reviewDecision === 'changes_requested' ? 'cambios pedidos' : mr.reviewDecision === 'review_required' ? 'pendiente' : 'no exigida'} · fusión ${mr.mergeable === 'mergeable' ? 'limpia' : mr.mergeable === 'conflicting' ? 'con conflictos' : 'por calcular'}`,
          ...mr.checks.map(
            (k) =>
              `  ${mark(k.status === 'pass' || k.status === 'skipped' ? 'ok' : k.status === 'fail' ? 'fail' : 'warn', env.style)} ${k.name}${k.url ? ` · ${k.url}` : ''}`,
          ),
        ],
        r,
      );
    }
    case 'validate': {
      const number = parseNumber(p.args[0], 'la MR');
      const r = await c.call('mr.validate', { ...scope(env), ...(number ? { number } : {}) });
      return {
        code: r.ready ? 0 : EXIT_GATE,
        data: r,
        lines: [
          `VALIDACIÓN · ${r.mr ? `MR ${r.mr.number}` : r.branch} · ${r.sha.slice(0, 7)}${r.taskId ? ` · tarea ${r.taskId}` : ''}`,
          ...stepLines(r.steps, env),
          '',
          r.ready
            ? `${mark('ok', env.style)} ${r.result}: lista para que una persona la fusione. RADOME no hace merge.`
            : `${mark(r.next?.status === 'FAIL' ? 'fail' : 'warn', env.style)} siguiente: ${r.next?.id} · ${r.next?.action ?? ''}`,
        ],
      };
    }
    case 'review': {
      const number = parseNumber(p.args[0], 'la MR');
      const engine = flagStr(p, 'engine');
      if (engine && !Engine.safeParse(engine).success) throw new UsageError(`motor desconocido: ${engine}`);
      const model = flagStr(p, 'model');
      let mr: MergeRequest | null = null;
      const r = await followAgent(
        c,
        async () => {
          const x = await c.call('mr.review', {
            ...scope(env),
            ...(number ? { number } : {}),
            ...(engine ? { engine: engine as Engine } : {}),
            ...(model ? { model } : {}),
          });
          mr = x.mr;
          if (!env.json)
            env.write(
              `Revisión independiente de ${x.mr ? `la MR ${x.mr.number}` : 'la rama'} · ~${x.diffTokens} tokens de diff · ${engineModel(x.agent)}`,
            );
          return x.agent;
        },
        env,
        Boolean(p.flags['detach']),
      );
      const out = agentOutcome(r.run, env, r.detached);
      const target = mr as MergeRequest | null;
      if (!p.flags['publish'] || out.code !== 0 || r.detached || !r.text.trim()) return out;
      if (!target) return { ...out, lines: [...out.lines, 'No hay MR donde publicarla.'] };
      const answer = await confirmed(
        p,
        env,
        `¿Publicar la revisión como comentario en la MR ${target.number}?`,
      );
      if (!answer)
        return {
          ...out,
          code: answer === undefined ? EXIT_APPROVAL : 0,
          lines: [
            ...out.lines,
            answer === undefined ? 'Publicar necesita tu aprobación: --yes' : 'No se ha publicado.',
          ],
        };
      const pub = await c.call('mr.comment', {
        ...scope(env),
        number: target.number,
        body: `### Revisión independiente (RADOME · ${engineModel(r.run)})\n\n${r.text.trim()}`,
        confirm: true,
      });
      return { ...out, lines: [...out.lines, `${mark('ok', env.style)} publicada · ${pub.url ?? ''}`] };
    }
  }
  throw new UsageError('uso: rad mr create|status|validate|review');
}

/** `rad run verify [tarea]` (RF-M3-06): the runner verifies HEAD and writes evidence.json. */
export async function runCmd(c: RadClient, p: Parsed, env: WorkEnv): Promise<Outcome> {
  const ref = p.args[0];
  // Each check is a gate.result as it finishes: show them live, the run can take minutes.
  const off = env.json
    ? () => {}
    : c.on('rad.event', (e) => {
        if (e.type === 'gate.result' && e.gate.startsWith('verify.'))
          env.write(`${mark(STEP_MARK[e.status], env.style)} ${e.gate.slice(7).padEnd(16)} ${e.status}`);
      });
  if (!env.json) env.write('Verificando el último commit…');
  let r;
  try {
    r = await c.call('run.verify', { ...scope(env), ...(ref ? { ref } : {}) });
  } finally {
    off();
  }
  const pending = r.checks.filter((k) => k.status !== 'PASS');
  // A pass the runner had to repeat: green, but a person should know the test is intermittent.
  const flaky = r.checks.filter((k) => k.status === 'PASS' && k.reason);
  return {
    code: r.overall === 'PASS' && !r.errors.length ? 0 : EXIT_GATE,
    data: r,
    lines: [
      '',
      `EVIDENCIA · tarea ${r.taskId} · ${r.sha.slice(0, 7)} · ${r.environment}`,
      ...pending.flatMap((k) => [
        `${mark(STEP_MARK[k.status], env.style)} ${k.id.padEnd(16)} ${k.status.padEnd(8)} ${k.reason ?? ''}`,
        ...(k.artifact ? [`  ${' '.repeat(16)} → ${k.artifact}`] : []),
      ]),
      ...flaky.map((k) => `${mark('warn', env.style)} ${k.id.padEnd(16)} PASS     ${k.reason}`),
      r.overall === 'PASS' && !r.errors.length
        ? `${mark('ok', env.style)} ${r.checks.length - pending.length} comprobaciones en verde · ${r.evidence}`
        : `${mark(r.overall === 'FAIL' ? 'fail' : 'warn', env.style)} ${r.overall} · ${r.evidence}${r.errors.length ? ` · ${r.errors.join(', ')}` : ''}`,
    ],
  };
}
