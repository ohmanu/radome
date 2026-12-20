import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACTIONS } from './args.ts';
import { FLAGS, GLOBAL, RESOURCES } from './completion.ts';

/** The user guide (docs/guia, docs/guide) only shows commands and links that exist. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const GUIDES = ['docs/guia', 'docs/guide'];
const pages = (dir: string) =>
  readdirSync(join(ROOT, dir))
    .filter((f) => f.endsWith('.md'))
    .sort();

/** Every `rad …` the page shows: lines of code blocks and inline code. */
function radCommands(md: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of md.split(/\r?\n/)) {
    if (line.startsWith('```')) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      const m = /^\s*(rad\s.*)$/.exec(line);
      if (m) out.push(m[1]!);
    } else for (const m of line.matchAll(/`(rad\s[^`]+)`/g)) out.push(m[1]!);
  }
  return out.map((c) =>
    c
      .replace(/\s+#\s.*$/, '')
      .replace(/\s*>>.*$/, '')
      .trim(),
  );
}

/** Words of a command, with quotes, placeholders and `…` taken out. */
function words(cmd: string): string[] {
  return [...cmd.matchAll(/'[^']*'|"[^"]*"|\S+/g)]
    .map((m) => m[0])
    .filter((w) => !/^['"<]/.test(w) && !w.includes('…'));
}

function problems(cmd: string): string[] {
  const [, resource, ...rest] = words(cmd);
  if (!resource || resource.startsWith('-')) return [];
  if (!RESOURCES.includes(resource)) return [`recurso desconocido «${resource}»`];
  const out: string[] = [];
  const actions = ACTIONS[resource];
  const first = rest[0];
  if (actions && first && !first.startsWith('-') && /^[a-z|]+$/.test(first))
    for (const a of first.split('|'))
      if (!actions.includes(a)) out.push(`acción desconocida «${resource} ${a}»`);
  for (const w of rest.filter((x) => x.startsWith('--'))) {
    const flag = w.split('=')[0]!;
    if (!GLOBAL.includes(flag) && !(FLAGS[resource] ?? []).includes(flag))
      out.push(`opción desconocida ${flag}`);
  }
  return out.map((p) => `${cmd}: ${p}`);
}

/** GitHub's heading anchor: lower case, punctuation out, spaces to dashes. */
const slug = (h: string) =>
  h
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-');

describe('la guía de usuario', () => {
  it('tiene las mismas páginas en español y en inglés, con los mismos comandos', () => {
    const [es, en] = GUIDES.map(pages) as [string[], string[]];
    expect(es.length).toBe(en.length);
    es.forEach((page, i) => {
      const shape = (dir: string, file: string) =>
        radCommands(readFileSync(join(ROOT, dir, file), 'utf8'))
          .map((c) =>
            words(c)
              .filter((w) => /^(rad|[a-z|-]+|--[a-z-]+(=.*)?)$/.test(w) && !/^\d/.test(w))
              .slice(0, 3)
              .join(' '),
          )
          .sort();
      expect(shape('docs/guide', en[i]!), `${page} ↔ ${en[i]}`).toEqual(shape('docs/guia', page));
    });
  });

  it.each(GUIDES)('%s solo usa comandos y opciones que existen', (dir) => {
    const bad = pages(dir).flatMap((f) =>
      radCommands(readFileSync(join(ROOT, dir, f), 'utf8')).flatMap((c) =>
        problems(c).map((p) => `${f}: ${p}`),
      ),
    );
    expect(bad).toEqual([]);
  });

  it.each(GUIDES)('%s no tiene enlaces rotos', (dir) => {
    const bad: string[] = [];
    for (const f of pages(dir)) {
      const md = readFileSync(join(ROOT, dir, f), 'utf8');
      for (const [, target] of md.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^[a-z]+:/.test(target!)) continue;
        const [path, anchor] = target!.split('#') as [string, string | undefined];
        const file = path ? resolve(ROOT, dir, path) : join(ROOT, dir, f);
        if (!existsSync(file)) {
          bad.push(`${f}: ${target}`);
          continue;
        }
        if (anchor && file.endsWith('.md')) {
          const heads = [...readFileSync(file, 'utf8').matchAll(/^#+\s+(.+)$/gm)].map((m) => slug(m[1]!));
          if (!heads.includes(anchor)) bad.push(`${f}: ${target} (no hay ese apartado)`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
