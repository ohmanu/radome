import { EN } from './locales/en.ts';

/**
 * RNF-12: the interface in Spanish and English. Spanish is the source: each message's key is its
 * Spanish text, `t('Nueva sesión')`, and `locales/en.ts` translates it. Variables go in braces,
 * `t('Cerrar la pestaña {title}', { title })`. A test checks that every `t('…')` in the app has
 * its translation with the same variables, and that none is left over.
 *
 * The language is chosen when this module loads (before any component, so labels in module
 * constants are translated too): `radome.lang` in localStorage (`es`, `en` or `auto`), else the
 * system's. Changing it reloads the window; sessions and terminals live in radomed.
 */
export type Lang = 'es' | 'en';
export type LangChoice = Lang | 'auto';
export const LANG_KEY = 'radome.lang';

export const CATALOGS: Record<Lang, Readonly<Record<string, string>>> = { es: {}, en: EN };

/** The stored choice wins; `auto` follows the first system language we have. */
export function detectLang(choice: string | null | undefined, system: readonly string[] = []): Lang {
  if (choice === 'es' || choice === 'en') return choice;
  for (const l of system) {
    const base = l.toLowerCase().split('-')[0];
    if (base === 'es' || base === 'en') return base;
  }
  return 'es';
}

const storage = (): Storage | undefined => {
  // Node has a localStorage that warns when touched: outside a page there is no stored choice.
  if (typeof document === 'undefined') return undefined;
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

// Only a page follows the system language: Node also has `navigator`, and tests and tools
// must not change language with the machine they run on.
const systemLangs = (): readonly string[] =>
  typeof document === 'undefined'
    ? []
    : (globalThis.navigator?.languages ?? [globalThis.navigator?.language ?? '']);

let current: Lang = detectLang(storage()?.getItem(LANG_KEY), systemLangs());

export const lang = (): Lang => current;

export function langChoice(): LangChoice {
  const v = storage()?.getItem(LANG_KEY);
  return v === 'es' || v === 'en' ? v : 'auto';
}

/** For tests; the app changes language with `chooseLang`. */
export function setLang(l: Lang) {
  current = l;
  if (typeof document !== 'undefined') document.documentElement.lang = l;
}

/** Set for the reload a language change makes: the window comes back without its splash. */
export const QUIET_RELOAD_KEY = 'radome.quietReload';

const session = (): Storage | undefined => {
  if (typeof document === 'undefined') return undefined;
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};

/** Whether this window was reloaded by a language change (read once: it clears the mark). */
export function takeQuietReload(
  store: Pick<Storage, 'getItem' | 'removeItem'> | undefined = session(),
): boolean {
  const quiet = store?.getItem(QUIET_RELOAD_KEY) === '1';
  if (quiet) store?.removeItem(QUIET_RELOAD_KEY);
  return quiet;
}

/**
 * Stores the choice and reloads, so every label (also those in constants) is in the new language.
 * The reload is quiet: no splash, the same session and tab (they live in radomed).
 */
export function chooseLang(c: LangChoice, quiet: Pick<Storage, 'setItem'> | undefined = session()) {
  if (c === 'auto') storage()?.removeItem(LANG_KEY);
  else storage()?.setItem(LANG_KEY, c);
  quiet?.setItem(QUIET_RELOAD_KEY, '1');
  globalThis.location?.reload();
}

/** The message in the current language, with `{name}` replaced by `vars.name`. */
export function t(msg: string, vars?: Readonly<Record<string, string | number>>): string {
  const text = CATALOGS[current][msg] ?? msg;
  return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}

/** Variables a message uses, for the catalog test. */
export const varsOf = (msg: string) => [...msg.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

if (typeof document !== 'undefined') document.documentElement.lang = current;
