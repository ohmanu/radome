import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentState, RAD_COMMANDS, VIEW_CATALOG } from '@radome/protocol';
import { detectLang, EN, setLang, t, varsOf } from '@radome/ui';
import { activityOf, DRESS, FILL_LABEL, layout, ROLES, SPOT_LABEL } from '@radome/viz-office';
import { afterEach, describe, expect, it } from 'vitest';

const ROOTS = ['packages/ui/src', 'packages/viz-office/src', 'apps/desktop/src'].map((d) =>
  join(import.meta.dirname, '../../..', d),
);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? e.name === 'locales'
        ? []
        : sources(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );
}

/** Every `t('…')` with a literal message in the app and the shared components. */
export function usedMessages(): Set<string> {
  const out = new Set<string>();
  const re = /\bt\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`([^`$]*)`)/g;
  for (const f of ROOTS.flatMap(sources))
    for (const m of readFileSync(f, 'utf8').matchAll(re)) {
      const raw = m[1] ?? m[2] ?? m[3] ?? '';
      out.add(raw.replace(/\\(['"\\])/g, '$1').replace(/\\n/g, '\n'));
    }
  return out;
}

/** Messages that reach `t` from data: the shared catalogs and the office's labels. */
function dynamic(): string[] {
  const seen: string[] = [];
  const record = (m: string) => (seen.push(m), m);
  for (const state of AgentState.options)
    for (const lastTool of [
      'Read docs/a.md',
      'mcp__radome-memory__search x',
      'Bash pnpm test',
      'Edit src/a.ts',
    ])
      activityOf({ state, lastTool, role: 'backend' }, record);
  return [
    ...seen,
    ...Object.values(VIEW_CATALOG).flatMap((v) => [v.title, v.summary]),
    ...RAD_COMMANDS.map((c) => c.summary),
    ...Object.values(SPOT_LABEL),
    ...Object.values(FILL_LABEL),
    ...ROLES.map((r) => DRESS[r].insignia),
    ...layout(1).furniture.map((f) => f.label),
  ];
}
const DYNAMIC = dynamic();

afterEach(() => setLang('es'));

describe('i18n (RNF-12)', () => {
  it('picks the stored language, else the system one, else Spanish', () => {
    expect(detectLang('en', ['es-ES'])).toBe('en');
    expect(detectLang(null, ['fr-FR', 'en-GB', 'es'])).toBe('en');
    expect(detectLang('auto', ['de'])).toBe('es');
  });

  it('translates and fills in variables, and falls back to the Spanish text', () => {
    setLang('en');
    expect(t('Nueva sesión')).toBe('New session');
    expect(t('Cerrar la pestaña {title}', { title: 'GIT' })).toBe('Close the GIT tab');
    expect(t('texto sin traducir {x}', { x: 1 })).toBe('texto sin traducir 1');
    setLang('es');
    expect(t('Cerrar la pestaña {title}', { title: 'GIT' })).toBe('Cerrar la pestaña GIT');
  });

  it('has an English text, with the same variables, for every message the interface uses', () => {
    const used = new Set([...usedMessages(), ...DYNAMIC]);
    const missing = [...used].filter((m) => EN[m] === undefined);
    expect(missing).toEqual([]);
    const badVars = [...used].filter(
      (m) => EN[m] !== undefined && varsOf(m).join() !== varsOf(EN[m]!).join(),
    );
    expect(badVars).toEqual([]);
  });

  it('keeps no translation that nothing uses', () => {
    const used = new Set([...usedMessages(), ...DYNAMIC]);
    expect(Object.keys(EN).filter((k) => !used.has(k))).toEqual([]);
  });
});
