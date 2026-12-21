import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { SectionKind } from '@radome/protocol';

/** The unit of the index: a Markdown section or a code symbol. */
export interface Section {
  path: string;
  /** Unique in the file. Empty for a Markdown file's preamble. */
  anchor: string;
  title: string;
  heading: string;
  kind: SectionKind;
  summary: string;
  body: string;
  startLine: number;
  endLine: number;
  tokens: number;
  hash: string;
  /** Repo paths (with `#anchor` when given) this section links to. */
  links: string[];
}

/**
 * Estimated tokens. ~4 characters per token is what the spike measured for this mix of
 * Spanish prose and code; it is shown as an estimate («~») everywhere.
 */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export const sha = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

export const refOf = (path: string, anchor: string): string => (anchor ? `${path}#${anchor}` : path);

export function parseRef(ref: string): { path: string; anchor: string } {
  const i = ref.indexOf('#');
  return i < 0 ? { path: ref, anchor: '' } : { path: ref.slice(0, i), anchor: ref.slice(i + 1) };
}

/** GitHub's heading anchors: lower case, punctuation out, spaces to dashes. */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');
}

/** Markdown to plain text, for summaries. */
export function plain(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*]/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** First sentence of the first paragraph, at most `max` characters. */
export function firstSentence(text: string, max = 160): string {
  const t = plain(text);
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  const s = m ? m[1]! : t;
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

const FENCE = /^\s*(```|~~~)/;

/** Lines that open a summary: prose, not tables, lists of links, code or quotes. */
function summaryOf(lines: string[]): string {
  let fenced = false;
  const para: string[] = [];
  for (const line of lines) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      if (para.length) break;
      continue;
    }
    if (fenced) continue;
    const t = line.trim();
    if (!t) {
      if (para.length) break;
      continue;
    }
    if (/^(#|\||<|>|-{3,}|={3,})/.test(t) || /^[-*+]\s+\[[^\]]*\]\([^)]*\)$/.test(t)) {
      if (para.length) break;
      continue;
    }
    para.push(t.replace(/^([-*+]|\d+\.)\s+/, ''));
  }
  return firstSentence(para.join(' '));
}

/** Internal links of a Markdown text, resolved against the file's folder. */
export function markdownLinks(path: string, text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = m[1]!;
    if (/^[a-z]+:/i.test(target) || target.startsWith('//')) continue;
    const [file, anchor] = target.split('#') as [string, string | undefined];
    const resolved = file ? posix.normalize(posix.join(posix.dirname(path), decodeURI(file))) : path;
    if (resolved.startsWith('..')) continue;
    out.add(anchor ? `${resolved}#${anchor.toLowerCase()}` : resolved);
  }
  return [...out];
}

/**
 * One section per heading (levels 1 to 4), headings inside code fences ignored. The text before
 * the first heading is the file's preamble (empty anchor). Sections with nothing but a heading
 * are left out; their title still shows in the breadcrumbs below them.
 */
export function chunkMarkdown(path: string, text: string): Section[] {
  const lines = text.split(/\r?\n/);
  const out: Section[] = [];
  const used = new Map<string, number>();
  const trail: string[] = [];
  const fileTitle = posix.basename(path);
  let fenced = false;
  let cur = { anchor: '', title: fileTitle, heading: path, start: 0, lines: [] as string[] };

  const flush = (end: number) => {
    const content = cur.lines
      .slice(cur.anchor ? 1 : 0)
      .join('\n')
      .trim();
    // Only a heading (or a rule, or blank): nothing to find. A short line is content all the same.
    if (!/[\p{L}\p{N}]/u.test(content)) return;
    const body = cur.lines.join('\n').trim();
    out.push({
      path,
      anchor: cur.anchor,
      title: cur.title,
      heading: cur.heading,
      kind: 'doc',
      summary: summaryOf(cur.lines.slice(cur.anchor ? 1 : 0)),
      body,
      startLine: cur.start + 1,
      endLine: end,
      tokens: estimateTokens(body),
      hash: sha(body),
      links: markdownLinks(path, body),
    });
  };

  lines.forEach((line, i) => {
    if (FENCE.test(line)) fenced = !fenced;
    const h = fenced ? null : /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!h) {
      cur.lines.push(line);
      return;
    }
    flush(i);
    const level = h[1]!.length;
    const title = plain(h[2]!);
    trail.length = level - 1;
    trail[level - 1] = title;
    const base = slugify(h[2]!) || 'seccion';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    cur = {
      anchor: n ? `${base}-${n}` : base,
      title,
      heading: [path, ...trail.filter(Boolean)].join(' › '),
      start: i,
      lines: [line],
    };
  });
  flush(lines.length);
  return out;
}

/** A whole small file as one section (configuration, scripts without symbols). */
export function fileSection(path: string, text: string, maxChars = 24_000): Section {
  const body = text.length > maxChars ? `${text.slice(0, maxChars)}\n…` : text;
  const lines = text.split(/\r?\n/).length;
  const comment = /^\s*(#|\/\/)\s?(.+)$/m.exec(text);
  return {
    path,
    anchor: '',
    title: posix.basename(path),
    heading: path,
    kind: 'file',
    summary: comment ? firstSentence(comment[2]!) : posix.basename(path),
    body,
    startLine: 1,
    endLine: lines,
    tokens: estimateTokens(body),
    hash: sha(body),
    links: [],
  };
}
