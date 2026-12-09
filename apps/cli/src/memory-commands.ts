import type { MemoryFact, MemoryHit, MemoryStats } from '@radome/protocol';
import { UsageError, flagStr, type Parsed } from './args.ts';
import type { RadClient } from './client.ts';
import { mark, type Style } from './output.ts';

export interface MemoryEnv {
  cwd: string;
  style: Style;
}

interface Outcome {
  code: number;
  data?: unknown;
  lines: string[];
}

const ok = (lines: string[], data?: unknown): Outcome => ({ code: 0, data, lines });

/** 18.000 · 1,2 k: Spanish grouping, and thousands shortened above ten thousand. */
export const fmtTokens = (n: number): string =>
  n >= 10_000 ? `${Math.round(n / 1000)} k` : String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

const ms = (n: number) => `${n.toLocaleString('es-ES', { maximumFractionDigits: 1 })} ms`;

export function hitLines(hits: MemoryHit[]): string[] {
  return hits.flatMap((h, i) => [
    `  ${String(i + 1).padStart(2)}. ${h.ref}  ~${fmtTokens(h.tokens)} t`,
    `      ${h.heading.split(' › ').slice(1).join(' › ') || h.title}${h.summary ? `: ${h.summary}` : ''}`,
  ]);
}

export function factLines(facts: MemoryFact[]): string[] {
  return facts.map((f) => {
    const from = [
      f.scope === 'project' ? 'PROYECTO' : 'SESIÓN',
      f.agentRunId,
      f.sha,
      f.createdAt.slice(0, 10),
    ]
      .filter(Boolean)
      .join(' · ');
    return `  ${f.id.padEnd(5)} ${f.text}${f.evidence ? `  (evidencia: ${f.evidence})` : ''}  — ${from}`;
  });
}

export function statsLines(s: MemoryStats, style: Style): string[] {
  const vectors =
    s.vectors === 'on'
      ? `${s.embedded}/${s.sections} secciones con vector${s.embedded < s.sections ? ' (calculando en segundo plano)' : ''}`
      : s.vectors === 'off'
        ? 'desactivados (memory.embeddings: off): solo búsqueda léxica'
        : 'no disponibles: solo búsqueda léxica';
  return [
    `${mark('ok', style)} MEMORIA · ${s.root}`,
    `  índice      ${s.files} ficheros · ${s.sections} secciones (${s.docs} de docs, ${s.symbols} símbolos) · ~${fmtTokens(s.corpusTokens)} tokens`,
    `  vectores    ${vectors}`,
    `  mapa        ~${fmtTokens(s.mapTokens)} tokens (.radome/memory/INDEX.md)`,
    `  consultas   ${s.queries} · ${s.emptyQueries} sin resultado · ~${fmtTokens(s.tokensServed)} tokens servidos · p50 ${ms(s.p50Ms)} · p95 ${ms(s.p95Ms)}`,
    `  hechos      ${s.facts.session} de sesión · ${s.facts.project} del proyecto`,
    ...(s.gaps.length ? [`  huecos      ${s.gaps.map((g) => `«${g.query}»`).join(', ')}`] : []),
    ...(s.top.length ? [`  más leídas  ${s.top.map((t) => `${t.ref} (${t.reads})`).join(', ')}`] : []),
  ];
}

const limit = (p: Parsed) => {
  const v = flagStr(p, 'limit');
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new UsageError('--limit necesita un número entero positivo');
  return n;
};

/** `rad memory search|show|map|remember|recall|forget|promote|reindex|stats` on the current folder's project. */
export async function memoryCmd(c: RadClient, p: Parsed, env: MemoryEnv): Promise<Outcome> {
  const dir = env.cwd;
  const text = p.args.join(' ').trim();
  switch (p.action ?? 'stats') {
    case 'search': {
      if (!text)
        throw new UsageError(
          'uso: rad memory search "<consulta>" [--limit n] [--scope ruta/] [--kind doc|symbol|file]',
        );
      const kind = flagStr(p, 'kind');
      if (kind && !['doc', 'symbol', 'file'].includes(kind))
        throw new UsageError('--kind es doc, symbol o file');
      const r = await c.call('memory.search', {
        dir,
        query: text,
        ...(limit(p) ? { k: limit(p) } : {}),
        ...(flagStr(p, 'scope') ? { scope: flagStr(p, 'scope') } : {}),
        ...(kind ? { kind: kind as 'doc' | 'symbol' | 'file' } : {}),
      });
      if (!r.hits.length)
        return ok([`Sin resultados para «${text}». Queda anotado como hueco de documentación.`], r);
      return ok(
        [
          `${mark('ok', env.style)} ${r.hits.length} secciones · ~${fmtTokens(r.tokens)} t · búsqueda ${r.mode === 'hybrid' ? 'híbrida' : 'léxica'} · ${ms(r.ms)}`,
          ...hitLines(r.hits),
        ],
        r,
      );
    }
    case 'show': {
      if (!text)
        throw new UsageError('uso: rad memory show <ref>   (ruta#ancla, como la da rad memory search)');
      const { section: s } = await c.call('memory.read', { dir, ref: text });
      return ok(
        [
          `${s.ref} · líneas ${s.startLine}-${s.endLine} · ~${fmtTokens(s.tokens)} t`,
          s.heading,
          '',
          ...s.body.split('\n'),
        ],
        s,
      );
    }
    case 'map': {
      const m = await c.call('memory.map', { dir });
      return ok([...m.text.trimEnd().split('\n'), '', `(~${fmtTokens(m.tokens)} tokens · ${m.path})`], m);
    }
    case 'remember': {
      if (!text)
        throw new UsageError(
          'uso: rad memory remember "<hecho>" [--evidence fuente] [--scope project|session]',
        );
      const scope = flagStr(p, 'scope') ?? 'project';
      if (scope !== 'project' && scope !== 'session') throw new UsageError('--scope es project o session');
      const f = await c.call('memory.remember', {
        dir,
        fact: text,
        scope,
        ...(flagStr(p, 'evidence') ? { evidence: flagStr(p, 'evidence') } : {}),
      });
      return ok(
        [
          `${mark('ok', env.style)} recordado ${f.id} en la memoria ${f.scope === 'project' ? 'del proyecto' : `de la sesión hasta el ${f.expiresAt?.slice(0, 10)}`}`,
        ],
        f,
      );
    }
    case 'recall': {
      const r = await c.call('memory.recall', {
        dir,
        ...(text ? { topic: text } : {}),
        ...(limit(p) ? { limit: limit(p) } : {}),
      });
      return ok(
        r.facts.length
          ? factLines(r.facts)
          : ['No hay hechos recordados' + (text ? ` sobre «${text}».` : '.')],
        r,
      );
    }
    case 'forget':
    case 'promote': {
      const id = p.args[0];
      if (!id)
        throw new UsageError(
          `uso: rad memory ${p.action} <hecho>   (p. ej. f-3; los ves con rad memory recall)`,
        );
      const f = await c.call(p.action === 'forget' ? 'memory.forget' : 'memory.promote', { dir, id });
      return ok(
        [
          `${mark('ok', env.style)} ${p.action === 'forget' ? 'olvidado' : 'aprobado para el proyecto'}: ${f.id} ${f.text}`,
        ],
        f,
      );
    }
    case 'reindex': {
      const r = await c.call('memory.reindex', { dir, full: Boolean(p.flags['force']) });
      return ok(
        [
          `${mark('ok', env.style)} ${r.changed ? `${r.changed} ficheros reindexados` : 'nada que reindexar'} en ${ms(r.ms)}`,
          ...statsLines(r.stats, env.style).slice(1),
        ],
        r,
      );
    }
    case 'stats': {
      const s = await c.call('memory.stats', { dir });
      return ok(statsLines(s, env.style), s);
    }
  }
  throw new UsageError('uso: rad memory search|show|map|remember|recall|forget|promote|reindex|stats');
}
