import type { FlowStatus } from '@radome/protocol';
import { UsageError, flagStr, type Parsed } from './args.ts';
import type { RadClient } from './client.ts';
import { mark, table } from './output.ts';
import { EXIT_APPROVAL, EXIT_GATE, type WorkEnv } from './work-commands.ts';

interface Outcome {
  code: number;
  data?: unknown;
  lines: string[];
}

const scope = (env: WorkEnv) => ({
  dir: env.cwd,
  ...(env.env['RADOME_SESSION'] ? { sessionId: env.env['RADOME_SESSION'] } : {}),
});

const MARK = { PASS: 'ok', FAIL: 'fail', BLOCKED: 'warn' } as const;

/** The workflow names the implementing state `${manifest.workers}`: the scheduler picks them per task. */
export const agentLabel = (agent: string): string =>
  /^\$\{manifest\.workers\}$/.test(agent) ? 'los workers de la tarea' : agent;

/** A run as text: state, gates of the state and what moves it. */
export function flowLines(s: FlowStatus, env: Pick<WorkEnv, 'style'>): string[] {
  const width = Math.max(10, ...s.gates.map((g) => g.gate.length));
  return [
    `FLUJO · tarea ${s.taskId} · ${s.workflow} · ${s.state}${s.final ? ' (terminado)' : ''}${s.retries ? ` · reintento ${s.retries}/${s.maxRetries}` : ''}`,
    ...(s.agent ? [`  trabaja  ${agentLabel(s.agent)}${s.skill ? ` · skill ${s.skill}` : ''}`] : []),
    ...(s.auto
      ? [
          `  auto     ${s.job ? `${s.job.kind}${s.job.agentId ? ` (${s.job.agentId})` : ''} · ${s.job.why}` : 'el scheduler la mueve'}`,
        ]
      : []),
    ...(s.pending ? [`  ${mark('warn', env.style)} espera a una persona: ${s.pending}`] : []),
    ...s.gates.map(
      (g) =>
        `${mark(MARK[g.status], env.style)} ${g.gate.padEnd(width)} ${g.status.padEnd(8)} ${g.detail}${g.by === 'person' && g.status !== 'PASS' ? ' [persona]' : ''}`,
    ),
    ...(s.next ? ['', `siguiente: ${s.next}`] : []),
  ];
}

/** `rad flow start|status|list|advance|approve|reject` (RF-M3-02, ADR-0011). */
export async function flowCmd(c: RadClient, p: Parsed, env: WorkEnv): Promise<Outcome> {
  const action = p.action ?? 'status';
  const ref = p.args[0];
  const at = { ...scope(env), ...(ref ? { ref } : {}) };
  switch (action) {
    case 'start': {
      const workflow = flagStr(p, 'workflow');
      const s = await c.call('flow.start', { ...at, ...(workflow ? { workflow } : {}) });
      return { code: 0, data: s, lines: flowLines(s, env) };
    }
    case 'run': {
      const workflow = flagStr(p, 'workflow');
      const s = await c.call('flow.run', { ...at, ...(workflow ? { workflow } : {}) });
      return {
        code: 0,
        data: s,
        lines: [
          ...flowLines(s, env),
          '',
          `rad flow stop ${s.taskId} la detiene · rad flow list para seguirla`,
        ],
      };
    }
    case 'stop': {
      const s = await c.call('flow.stop', at);
      return { code: 0, data: s, lines: flowLines(s, env) };
    }
    case 'status': {
      const s = await c.call('flow.status', at);
      return { code: 0, data: s, lines: flowLines(s, env) };
    }
    case 'list': {
      const r = await c.call('flow.list', { dir: env.cwd, ...(p.flags['all'] ? { all: true } : {}) });
      if (!r.runs.length)
        return { code: 0, data: r, lines: ['Ninguna tarea en un workflow: rad flow start <tarea>'] };
      return {
        code: 0,
        data: r,
        lines: table(
          ['TAREA', 'WORKFLOW', 'ESTADO', 'AUTO', 'ESPERA'],
          r.runs.map((x) => [x.taskId, x.workflow, x.state, x.auto ? 'sí' : '', x.pending ?? '']),
        ),
      };
    }
    case 'advance': {
      const alternative = flagStr(p, 'alt');
      const r = await c.call('flow.advance', { ...at, ...(alternative ? { alternative } : {}) });
      const o = r.outcome;
      const head =
        o.kind === 'advanced' || o.kind === 'alternative'
          ? `${mark('ok', env.style)} pasa a ${o.to}`
          : o.kind === 'retry'
            ? `${mark('fail', env.style)} falla ${o.gates?.join(', ')}: vuelve a ${o.to}`
            : o.kind === 'blocked'
              ? `${mark('fail', env.style)} BLOCKED: ${o.reason}`
              : o.kind === 'waiting'
                ? `${mark('warn', env.style)} sigue en ${r.status.state}: falta ${o.gates?.join(', ')}`
                : `${mark('ok', env.style)} terminado en ${r.status.state}`;
      return {
        code:
          o.kind === 'blocked' ? EXIT_APPROVAL : o.kind === 'waiting' || o.kind === 'retry' ? EXIT_GATE : 0,
        data: r,
        lines: [head, '', ...flowLines(r.status, env)],
      };
    }
    case 'approve':
    case 'reject': {
      const gate = flagStr(p, 'gate');
      const note = flagStr(p, 'note');
      const s = await c.call('flow.approve', {
        ...at,
        approved: action === 'approve',
        ...(gate ? { gate } : {}),
        ...(note ? { note } : {}),
      });
      return { code: 0, data: s, lines: flowLines(s, env) };
    }
  }
  throw new UsageError('uso: rad flow start|run|stop|status|list|advance|approve|reject [tarea]');
}
