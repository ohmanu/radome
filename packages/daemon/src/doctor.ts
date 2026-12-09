import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { DoctorCheck } from '@radome/protocol';
import { launchCommand, which } from '@radome/providers';

/** Runs `cmd args` and returns the first line of its output, or undefined if it is missing or fails. */
export type VersionProbe = (cmd: string, args: string[]) => Promise<string | undefined>;

export const probe: VersionProbe = (cmd, args) =>
  new Promise((resolve) => {
    const path = isAbsolute(cmd) ? cmd : which(cmd, process.env);
    if (!path) return resolve(undefined);
    let file: string;
    let argv: string[];
    let verbatim = false;
    try {
      const [c, pre] = launchCommand(path);
      [file, argv] = [c, [...pre, ...args]];
    } catch {
      // A .cmd shim that is not npm's: run it through cmd.exe. Only fixed arguments (--version) get here.
      [file, argv, verbatim] = ['cmd.exe', ['/d', '/s', '/c', `""${path}" ${args.join(' ')}"`], true];
    }
    execFile(
      file,
      argv,
      { timeout: 8000, windowsHide: true, windowsVerbatimArguments: verbatim },
      (err, stdout, stderr) => {
        const line = `${stdout}${stderr}`.split(/\r?\n/).find((l) => l.trim());
        resolve(err ? undefined : line?.trim());
      },
    );
  });

interface ToolSpec {
  id: string;
  label: string;
  cmd: string;
  args?: string[];
  required: boolean;
  why: string;
  min?: number;
  /** Where the official installer puts it when it is not on PATH. */
  alt?: string[];
}

const TOOLS: ToolSpec[] = [
  { id: 'node', label: 'Node.js', cmd: 'node', required: true, why: 'daemon y CLI', min: 24 },
  { id: 'git', label: 'Git', cmd: 'git', required: true, why: 'ramas, worktrees y MR' },
  { id: 'pnpm', label: 'pnpm', cmd: 'pnpm', required: false, why: 'desarrollo de RADOME' },
  { id: 'gh', label: 'GitHub CLI', cmd: 'gh', required: false, why: 'issues y MR en GitHub' },
  { id: 'python', label: 'Python', cmd: 'python', required: false, why: 'animación de arranque' },
  {
    id: 'cargo',
    label: 'Rust (cargo)',
    cmd: 'cargo',
    required: false,
    why: 'compilar la ventana de escritorio',
  },
];

const ENGINES: ToolSpec[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    cmd: 'claude',
    required: false,
    why: 'motor',
    alt: [join(homedir(), '.local', 'bin', 'claude.exe')],
  },
  { id: 'codex', label: 'Codex CLI', cmd: 'codex', required: false, why: 'motor' },
  { id: 'copilot', label: 'Copilot CLI', cmd: 'copilot', required: false, why: 'motor' },
];

const major = (v: string) => Number(/(\d+)\./.exec(v)?.[1] ?? NaN);

/** `rad doctor`: what RADOME needs on this machine, and what is missing. */
export async function runDoctor(
  p: VersionProbe,
  extra: DoctorCheck[] = [],
  exists: (path: string) => boolean = existsSync,
): Promise<DoctorCheck[]> {
  const check = async (t: ToolSpec): Promise<DoctorCheck> => {
    let v = await p(t.cmd, t.args ?? ['--version']);
    for (const alt of t.alt ?? []) if (!v && exists(alt)) v = await p(alt, t.args ?? ['--version']);
    const base = { id: t.id, label: t.label, required: t.required };
    if (!v) return { ...base, status: t.required ? 'fail' : 'warn', detail: `no encontrado (${t.why})` };
    if (t.min !== undefined && !(major(v) >= t.min))
      return { ...base, status: 'fail', detail: `${v}: hace falta ${t.min} o superior` };
    return { ...base, status: 'ok', detail: v };
  };
  const tools = await Promise.all(TOOLS.map(check));
  const engines = await Promise.all(ENGINES.map(check));
  const any = engines.some((e) => e.status === 'ok');
  const summary: DoctorCheck = {
    id: 'engines',
    label: 'Motores de IA',
    required: true,
    status: any ? 'ok' : 'fail',
    detail: any
      ? `${engines.filter((e) => e.status === 'ok').length} de ${engines.length} instalados`
      : 'ninguno instalado: instala Claude Code, Codex CLI o Copilot CLI e inicia sesión',
  };
  return [...tools, summary, ...engines, ...extra];
}
