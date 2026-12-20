/**
 * Diagnostic export without sensitive data (RNF-10). Events keep only an allowlist of fields
 * that say what happened, never what was said: no prompts, messages, queries, paths, names or
 * reasons. Free text (the daemon log, check details) goes through `redactText`.
 */

/** Event fields that are safe to share: ids, states, kinds, counters. Only primitive values. */
export const SAFE_EVENT_FIELDS: ReadonlySet<string> = new Set([
  'seq',
  'ts',
  'type',
  'sessionId',
  'agentRunId',
  'viewId',
  'kind',
  'state',
  'engine',
  'role',
  'model',
  'tool',
  'mode',
  'window',
  'utilization',
  'usedTokens',
  'windowTokens',
  'estimated',
  'exitCode',
  'code',
  'signal',
  'rule',
  'action',
  'workflow',
  'step',
  'gate',
  'status',
  'verdict',
  'durationMs',
  'ms',
]);

export interface ScrubbedEvent {
  type: string;
  [field: string]: string | number | boolean | null;
}

/**
 * An event with only its safe primitive fields; `dropped` collects the names of the rest.
 * Session ids are made from session names (often a task's title), so with `sessions` each one
 * becomes a stable alias: `sesión-1`, `sesión-2`…
 */
export function scrubEvent(
  e: Record<string, unknown>,
  dropped?: Set<string>,
  sessions?: Map<string, string>,
): ScrubbedEvent {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(e)) {
    const primitive = v === null || ['string', 'number', 'boolean'].includes(typeof v);
    if (!SAFE_EVENT_FIELDS.has(k) || !primitive) {
      dropped?.add(k);
      continue;
    }
    if (k === 'sessionId' && typeof v === 'string' && sessions) {
      if (!sessions.has(v)) sessions.set(v, `sesión-${sessions.size + 1}`);
      out[k] = sessions.get(v)!;
    } else out[k] = v as string | number | boolean | null;
  }
  return { ...out, type: String(e['type'] ?? '') } as ScrubbedEvent;
}

const MASK = '[redactado]';

const RULES: { name: string; re: RegExp; to: string | ((m: string, ...g: string[]) => string) }[] = [
  {
    name: 'cabecera Authorization',
    re: /\b(authorization\s*[:=]\s*)(bearer|basic|token)?\s*[^\s"',]+/gi,
    to: `$1${MASK}`,
  },
  { name: 'token Bearer', re: /\bBearer\s+[A-Za-z0-9._~+/=-]+/g, to: `Bearer ${MASK}` },
  {
    name: 'clave=valor sensible',
    re: /\b([A-Za-z_]*(?:token|secret|password|passwd|api[_-]?key|credential)[A-Za-z_]*)("?\s*[:=]\s*"?)([^\s"',}]+)/gi,
    to: (_m, key: string, sep: string) => `${key}${sep}${MASK}`,
  },
  {
    name: 'token de GitHub',
    re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    to: MASK,
  },
  { name: 'token de GitLab', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g, to: MASK },
  { name: 'clave sk-', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g, to: MASK },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, to: MASK },
  {
    // Random tokens (the daemon's, agent credentials): long, with upper case, lower case and
    // digits. Git SHAs (lower-case hex) and ordinary words do not match.
    name: 'cadena aleatoria larga',
    re: /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])/g,
    to: MASK,
  },
  { name: 'correo electrónico', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, to: '[correo]' },
];

/** What `redactText` hides, for the bundle's own description. */
export const REDACTION_RULES: readonly string[] = [...RULES.map((r) => r.name), 'carpeta de usuario → ~'];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Free text without secrets, e-mail addresses or the user's home folder (shown as `~`). */
export function redactText(text: string, o: { home?: string | undefined } = {}): string {
  let out = text;
  if (o.home) {
    // Both slash styles, also doubled backslashes from JSON, any case.
    const parts = o.home
      .split(/[\\/]+/)
      .filter(Boolean)
      .map(escape);
    out = out.replace(new RegExp(parts.join('(?:\\\\{1,2}|/)'), 'gi'), '~');
  }
  for (const r of RULES) out = out.replace(r.re, r.to as string);
  return out;
}
