import type { MethodResult } from '@radome/protocol';
import { UsageError, flagStr, type Parsed } from './args.ts';
import { STATE_LABEL, engineModel } from './agents-view.ts';
import type { RadClient } from './client.ts';
import { mark } from './output.ts';
import type { WorkEnv } from './work-commands.ts';

interface Outcome {
  code: number;
  data?: unknown;
  lines: string[];
}

const KIND = { rule: 'regla', check: 'check', skill: 'skill' } as const;

const int = (p: Parsed, name: string): number | undefined => {
  const v = flagStr(p, name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--${name} espera un entero positivo`);
  return n;
};

/** `rad compact [<agente>]` (RF-M0-05): summary to memory and a clean restart. */
export async function compactCmd(c: RadClient, p: Parsed, env: WorkEnv): Promise<Outcome> {
  const id = p.args[0];
  const session = env.env['RADOME_SESSION'];
  const a = await c.call('agent.compact', id ? { id } : session ? { sessionId: session } : {});
  const pct = a.context
    ? ` · contexto ${Math.round((a.context.usedTokens / a.context.windowTokens) * 100)} %`
    : '';
  return {
    code: 0,
    data: a,
    lines: [
      `${mark('ok', env.style)} ${a.id} · ${engineModel(a)} · ${STATE_LABEL[a.state]}${pct}`,
      'Escribe un resumen, que queda en la memoria de la sesión, y sigue con el contexto limpio.',
    ],
  };
}

export function reflectLines(r: MethodResult<'reflect.run'>, env: Pick<WorkEnv, 'style'>): string[] {
  const fresh = r.proposals.filter((p) => p.status === 'new');
  const done = r.proposals.length - fresh.length;
  const head = `REFLEXIÓN · ${r.signals} fallos desde ${r.since.slice(0, 10)} · patrones con ${r.min}+ repeticiones en 2+ tareas`;
  if (!r.proposals.length) return [head, '', 'Nada se repite lo bastante: no hay propuestas.'];
  const lines = [head, ''];
  for (const p of r.proposals) {
    const state =
      p.status === 'applied'
        ? `aplicada${p.task ? ` · tarea ${p.task}` : ''}`
        : p.kind === 'rule'
          ? 'se añade a las reglas'
          : 'se abre como tarea';
    lines.push(
      `${mark(p.status === 'applied' ? 'ok' : 'warn', env.style)} ${p.id}  ${KIND[p.kind].padEnd(6)} ${p.title}`,
    );
    lines.push(...p.text.split('\n').map((l) => `      ${l}`), `      → ${state}`, '');
  }
  for (const a of r.applied)
    lines.push(
      `${mark('ok', env.style)} aplicada ${a.id}${a.task ? ` → tarea ${a.task}` : ' → .radome/rules.md'}`,
    );
  lines.push(...r.warnings.map((w) => `${mark('warn', env.style)} ${w}`));
  if (fresh.length && !r.applied.length)
    lines.push(
      `rad reflect --apply aplica las ${fresh.length} nuevas (o rad reflect --apply <id>…)${done ? ` · ${done} ya aplicadas` : ''}`,
    );
  return lines;
}

/** `rad reflect [--days n] [--min n] [--apply [<id>…]]` (RF-M3-09). */
export async function reflectCmd(c: RadClient, p: Parsed, env: WorkEnv): Promise<Outcome> {
  const apply = Boolean(p.flags['apply']);
  if (p.args.length && !apply)
    throw new UsageError('uso: rad reflect [--days n] [--min n] [--apply [<id>…]]');
  const days = int(p, 'days');
  const min = int(p, 'min');
  if (min === 1) throw new UsageError('--min es 2 o más: una sola vez no es un patrón');
  const r = await c.call('reflect.run', {
    dir: env.cwd,
    ...(days ? { days } : {}),
    ...(min ? { min } : {}),
    ...(apply ? { apply: true } : {}),
    ...(p.args.length ? { ids: p.args } : {}),
  });
  return { code: 0, data: r, lines: reflectLines(r, env) };
}
