/**
 * `rad reflect` (RF-M3-09, ADR-0014): what keeps going wrong in a project, from what RADOME
 * recorded, turned into proposals. Pure: the daemon reads the events and reviews and applies.
 */
import type { StoredEvent } from '@radome/protocol';

export type SignalKind = 'gate' | 'policy' | 'blocked' | 'review';

/** One thing that went wrong once. */
export interface ReflectSignal {
  kind: SignalKind;
  /** What groups it: `gate:lint`, `policy:no_push_protected`, `blocked:IMPLEMENTING:…`, `review:tests`. */
  key: string;
  taskId?: string | undefined;
  detail: string;
  ts: string;
  /** Workflow state it happened in (BLOCKED transitions). */
  state?: string | undefined;
}

export interface Pattern {
  kind: SignalKind;
  key: string;
  count: number;
  tasks: string[];
  examples: string[];
  first: string;
  last: string;
  state?: string | undefined;
}

export type ProposalKind = 'rule' | 'check' | 'skill';

export interface Proposal {
  /** Stable for the same pattern, so an applied proposal is not proposed again. */
  id: string;
  kind: ProposalKind;
  title: string;
  /** For a rule, the line agents will read; for a check or skill, the task's description. */
  text: string;
  skill?: string | undefined;
  pattern: Pattern;
}

/** Review findings by theme: a small lexicon, so the grouping can be explained. */
export const REVIEW_THEMES: Readonly<Record<string, { words: RegExp; skill: string; gate?: string }>> = {
  tests: {
    words: /\b(tests?|prueba|pruebas|cobertura|coverage|assert)/i,
    skill: 'implement-feature',
    gate: 'tests',
  },
  seguridad: {
    words: /\b(segurid|secret|credencial|token|inyecci|injection|xss|csrf|sanitiz|permis)/i,
    skill: 'security-review',
    gate: 'security',
  },
  errores: {
    words: /\b(excepci|exception|catch|error no (gestionado|controlado)|unhandled|null|undefined)/i,
    skill: 'implement-feature',
  },
  contratos: {
    words: /\b(contrato|contract|api|esquema|schema|interfaz|interface|breaking)/i,
    skill: 'architecture-impact',
    gate: 'architecture',
  },
  datos: { words: /\b(pérdida de datos|data loss|migraci|migration|transacci)/i, skill: 'implement-feature' },
};

const FINDING = /^\s*[-*\d.]*\s*\**\[?(BLOQUEANTE|BLOCKER|IMPORTANTE|IMPORTANT|MAJOR)\]?\**\s*(.*)$/i;

/** Blocking and important findings of a review, by theme (a finding may have none). */
export function reviewSignals(taskId: string, text: string, ts: string): ReflectSignal[] {
  const out: ReflectSignal[] = [];
  for (const line of text.split('\n')) {
    const m = FINDING.exec(line);
    if (!m) continue;
    const finding = (m[2] ?? '').trim();
    for (const [theme, t] of Object.entries(REVIEW_THEMES))
      if (t.words.test(finding)) {
        out.push({ kind: 'review', key: `review:${theme}`, taskId, detail: finding, ts });
        break;
      }
  }
  return out;
}

/**
 * BLOCKED reasons without their particulars, so the same cause groups: what follows «:» stays
 * only when it names gates (`retries exhausted: lint`); ids, numbers and asides go.
 */
export function normalizeReason(reason: string): string {
  const cut = reason.indexOf(':');
  const head = cut < 0 ? reason : reason.slice(0, cut);
  const tail = cut < 0 ? '' : reason.slice(cut + 1).trim();
  const keep = /^[a-z_]+(, [a-z_]+)*$/.test(tail) ? `: ${tail}` : '';
  return `${head}${keep}`
    .replace(/\(.*?\)/g, '')
    .replace(/\b[0-9a-f]{12,40}\b/g, '')
    .replace(/\d+/g, 'N')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Signals in the events of one repository (`repo` = its main checkout). */
export function eventSignals(events: Iterable<StoredEvent>, repo: string): ReflectSignal[] {
  const out: ReflectSignal[] = [];
  for (const e of events) {
    if (e.type === 'gate.result' && e.repo === repo && e.status === 'FAIL') {
      const m = /^verify\.gate:(.+)$/.exec(e.gate);
      if (m)
        out.push({ kind: 'gate', key: `gate:${m[1]}`, taskId: e.taskId, detail: `${m[1]} falló`, ts: e.ts });
    } else if (e.type === 'policy.denied' && e.repo === repo)
      out.push({ kind: 'policy', key: `policy:${e.rule}`, taskId: e.taskId, detail: e.reason, ts: e.ts });
    else if (e.type === 'workflow.transition' && e.repo === repo && e.to === 'BLOCKED') {
      const reason = normalizeReason(e.reason ?? '');
      out.push({
        kind: 'blocked',
        key: `blocked:${e.from}:${reason}`,
        taskId: e.taskId,
        detail: e.reason ?? '',
        ts: e.ts,
        state: e.from,
      });
    }
  }
  return out;
}

/** What happened at least `min` times, in at least two tasks, since `since`. */
export function findPatterns(
  signals: readonly ReflectSignal[],
  o: { min: number; since?: string | undefined },
): Pattern[] {
  const groups = new Map<string, ReflectSignal[]>();
  for (const s of signals) {
    if (o.since && s.ts < o.since) continue;
    groups.set(s.key, [...(groups.get(s.key) ?? []), s]);
  }
  const out: Pattern[] = [];
  for (const [key, list] of groups) {
    const tasks = [...new Set(list.map((s) => s.taskId).filter((t): t is string => Boolean(t)))];
    if (list.length < o.min || tasks.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.ts.localeCompare(b.ts));
    out.push({
      kind: sorted[0]!.kind,
      key,
      count: list.length,
      tasks: tasks.sort(),
      examples: [...new Set(sorted.map((s) => s.detail))].slice(-3),
      first: sorted[0]!.ts,
      last: sorted.at(-1)!.ts,
      state: sorted[0]!.state,
    });
  }
  return out.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** A short stable id: the same pattern always gets the same one. */
export function proposalId(key: string): string {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return `r-${h.toString(16).padStart(8, '0').slice(0, 8)}`;
}

export interface ProposeContext {
  /** Command that runs a gate in this project, if a stack has it. */
  gateCommand(gate: string): string | undefined;
  /** Gates the project's stacks run. */
  gates: readonly string[];
  /** Skill of a workflow state (the first workflow that names one). */
  stateSkill(state: string): string | undefined;
}

/** What to do about a pattern. */
export function propose(p: Pattern, ctx: ProposeContext): Proposal {
  const times = `${p.count} veces en ${p.tasks.length} tareas`;
  const base = { id: proposalId(p.key), pattern: p };
  const name = p.key.slice(p.key.indexOf(':') + 1);
  switch (p.kind) {
    case 'gate': {
      const cmd = ctx.gateCommand(name);
      return {
        ...base,
        kind: 'rule',
        title: `El gate ${name} falla a menudo (${times})`,
        text: `Antes de dar el trabajo por hecho, ejecuta ${cmd ? `\`${cmd}\`` : `el gate ${name}`} y arregla lo que salga: ha fallado ${times}.`,
      };
    }
    case 'policy':
      return {
        ...base,
        kind: 'rule',
        title: `La política deniega ${name} una y otra vez (${times})`,
        text: `La política no permite ${name} (${p.examples.at(-1) ?? name}). No lo intentes: si hace falta, pide a una persona.`,
      };
    case 'blocked': {
      const skill = p.state ? ctx.stateSkill(p.state) : undefined;
      const reason = name.slice(name.indexOf(':') + 1);
      return {
        ...base,
        kind: 'skill',
        skill,
        title: `Tareas BLOCKED en ${p.state ?? '?'}: ${reason} (${times})`,
        text: [
          `${p.tasks.length} tareas (${p.tasks.join(', ')}) quedaron BLOCKED en ${p.state ?? '?'} por «${reason}».`,
          skill
            ? `Revisa la skill ${skill} para que ese estado tenga lo que necesita antes de empezar.`
            : 'Revisa qué le falta a ese estado del workflow para no quedarse sin salida.',
          `Ejemplos: ${p.examples.join(' · ')}`,
        ].join('\n'),
      };
    }
    case 'review': {
      const theme = REVIEW_THEMES[name];
      const missing = theme?.gate && !ctx.gates.includes(theme.gate) ? theme.gate : undefined;
      const examples = p.examples.map((e) => `- ${e}`).join('\n');
      if (missing)
        return {
          ...base,
          kind: 'check',
          title: `Las revisiones encuentran problemas de ${name} y el stack no tiene el gate ${missing} (${times})`,
          text: `Añade el gate ${missing} al perfil de stack del proyecto para que el runner lo compruebe antes de la revisión. Hallazgos:\n${examples}`,
        };
      return {
        ...base,
        kind: 'skill',
        skill: theme?.skill,
        title: `Las revisiones encuentran problemas de ${name} (${times})`,
        text: `Refuerza la skill ${theme?.skill ?? '?'} para que el worker cubra esto antes de entregar. Hallazgos:\n${examples}`,
      };
    }
  }
}
