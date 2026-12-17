import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RadomeConfig, type Engine } from '@radome/protocol';
import { parse as parseYaml, parseDocument } from 'yaml';
import type { Kit } from './kit.ts';

/** The canonical kit shipped with RADOME ($RADOME_KIT overrides it). */
export function defaultKitDir(env: Record<string, string | undefined> = process.env): string {
  return env['RADOME_KIT'] ?? fileURLToPath(new URL('../../../kit', import.meta.url));
}

export const RADOME_DIR = '.radome';
export const CONFIG_FILE = 'radome.yaml';

export type ProjectErrorKind = 'exists' | 'not_found' | 'invalid' | 'unknown_stack' | 'no_stack';
export class ProjectError extends Error {
  readonly kind: ProjectErrorKind;
  constructor(kind: ProjectErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Stacks whose `detect` markers exist in `dir` (any marker matches; `*` globs a file name). */
export function detectStacks(dir: string, kit: Kit): string[] {
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const has = (pattern: string) => {
    if (!pattern.includes('*')) return names.includes(pattern);
    const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    return names.some((n) => re.test(n));
  };
  return Object.values(kit.stacks)
    .filter((s) => s.detect.some(has))
    .map((s) => s.id)
    .sort();
}

export interface ComposedStacks {
  stacks: string[];
  commands: Record<string, Record<string, string>>;
  gates: string[];
  skills: string[];
  hasUi: boolean;
}

/** Compose stack profiles: commands stay per stack (workers only see their scope); gates and skills merge. */
export function composeStacks(kit: Kit, ids: string[]): ComposedStacks {
  const unknown = ids.filter((id) => !kit.stacks[id]);
  if (unknown.length)
    throw new ProjectError(
      'unknown_stack',
      `perfil de stack desconocido: ${unknown.join(', ')} (disponibles: ${Object.keys(kit.stacks).sort().join(', ')})`,
    );
  const profiles = ids.map((id) => kit.stacks[id]!);
  return {
    stacks: ids,
    commands: Object.fromEntries(profiles.map((p) => [p.id, p.commands])),
    gates: [...new Set(profiles.flatMap((p) => p.gates))],
    skills: [...new Set(profiles.flatMap((p) => p.skills))],
    hasUi: profiles.some((p) => p.has_ui === true),
  };
}

/** Nearest directory at or above `start` that contains `.radome/radome.yaml`. */
export function findProjectRoot(start: string): string | undefined {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, RADOME_DIR, CONFIG_FILE))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export interface InitOptions {
  stack?: string[] | undefined;
  engine?: Engine | undefined;
  project?: string | undefined;
  force?: boolean | undefined;
}

export interface InitResult {
  dir: string;
  files: string[];
  stack: string[];
  detected: boolean;
}

/** `rad init`: write a valid `.radome/` for the repository in `dir`. */
export function initProject(dir: string, kit: Kit, o: InitOptions = {}): InitResult {
  const root = resolve(dir);
  const cfgPath = join(root, RADOME_DIR, CONFIG_FILE);
  if (existsSync(cfgPath) && !o.force)
    throw new ProjectError('exists', `${RADOME_DIR}/${CONFIG_FILE} ya existe (usa --force para regenerarlo)`);
  const detected = !o.stack?.length;
  const stack = detected ? detectStacks(root, kit) : o.stack!;
  if (!stack.length)
    throw new ProjectError(
      'no_stack',
      'no se reconoce ningún stack: indícalo con --stack (p. ej. --stack node-ts)',
    );
  composeStacks(kit, stack);
  const project = o.project ?? basename(root);
  const yaml = [
    '# RADOME · configuración del proyecto. Referencia: docs/analysis/02-analisis-tecnico.md (M8).',
    'version: 1',
    `project: ${JSON.stringify(project)}`,
    '# Perfiles de kit/stacks que se componen para este repositorio.',
    `stack: [${stack.join(', ')}]`,
    'engines:',
    `  default: ${o.engine ?? 'claude'}`,
    '# Autonomía: L0 solo lectura · L1 propone · L2 edita con aprobación · L3 edita y verifica · L4 autónomo.',
    'autonomy: L1',
    'ui:',
    '  splash: true',
    '  theme: radome-eink',
    '  locale: es',
    '',
  ].join('\n');
  validate(parseYaml(yaml), cfgPath);
  mkdirSync(join(root, RADOME_DIR), { recursive: true });
  writeFileSync(cfgPath, yaml);
  const ignore = join(root, RADOME_DIR, '.gitignore');
  writeFileSync(
    ignore,
    '# Datos locales de RADOME: no se versionan.\nworktrees/\nmemory/*.db*\nlocal/\n# Evidencia y logs del runner: van atados a un commit, no se commitean.\ntasks/*/evidence.json\ntasks/*/runs/\n',
  );
  return { dir: root, files: [cfgPath, ignore], stack, detected };
}

function validate(raw: unknown, file: string): RadomeConfig {
  const r = RadomeConfig.safeParse(raw);
  if (!r.success)
    throw new ProjectError(
      'invalid',
      `${file}: ${r.error.issues.map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`).join('; ')}`,
    );
  return r.data;
}

export interface LoadedProject {
  root: string;
  path: string;
  config: RadomeConfig;
  composed: ComposedStacks;
}

/** Load, validate and compose the project configuration found at or above `dir`. */
export function loadProject(dir: string, kit: Kit): LoadedProject {
  const root = findProjectRoot(dir);
  if (!root)
    throw new ProjectError('not_found', `no hay ${RADOME_DIR}/ en ${resolve(dir)} ni encima (usa rad init)`);
  const path = join(root, RADOME_DIR, CONFIG_FILE);
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new ProjectError('invalid', `${path}: YAML inválido: ${(e as Error).message}`);
  }
  const config = validate(raw, path);
  return { root, path, config, composed: composeStacks(kit, config.stack) };
}

/** `rad config set a.b value`: edit one key keeping comments; the result must still validate. */
export function setConfigValue(dir: string, kit: Kit, key: string, value: string): LoadedProject {
  const { path } = loadProject(dir, kit);
  const doc = parseDocument(readFileSync(path, 'utf8'));
  doc.setIn(key.split('.'), parseYaml(value) as unknown);
  const config = validate(doc.toJS(), path);
  composeStacks(kit, config.stack);
  writeFileSync(path, doc.toString());
  return loadProject(dir, kit);
}
