/**
 * Verification runner plan (RF-M3-06, `rad run verify`). Pure: decides which commands run and
 * turns their results into the evidence report. The commands come from two places only:
 * the stack profiles of the kit (gates) and the `verify` line of each acceptance criterion in
 * an approved manifest. Agents never write evidence: the runner does (ADR-0009).
 */
import type { EvidenceReport, GateStatus, TaskManifest, VerifyCheck } from '@radome/protocol';

/** Which stack command proves each gate, in order of preference. */
export const GATE_COMMANDS: Readonly<Record<string, readonly string[]>> = {
  compile: ['typecheck', 'build'],
  format: ['format', 'format:check'],
  lint: ['lint'],
  tests: ['test'],
  architecture: ['arch', 'architecture'],
  runtime: ['e2e'],
  security: ['security', 'audit'],
};

export interface PlannedCheck {
  id: string;
  source: 'gate' | 'criterion';
  mandatory: boolean;
  /** Shell command to run in the checkout; absent when `skip` says why it cannot run. */
  command?: string;
  skip?: string;
}

export interface VerifyPlanInput {
  /** Gates of the composed stack profiles. */
  gates: readonly string[];
  /** Commands per stack id (composeStacks). */
  commands: Readonly<Record<string, Readonly<Record<string, string>>>>;
  manifest?: Pick<TaskManifest, 'acceptance_criteria' | 'approval'> | undefined;
}

/**
 * What prepares a checkout before its checks: each stack's `install`. A task's worktree starts
 * without dependencies, and without them every gate would fail for the wrong reason.
 */
export function setupCommands(
  commands: Readonly<Record<string, Readonly<Record<string, string>>>>,
): { id: string; command: string }[] {
  return Object.entries(commands)
    .filter(([, c]) => c['install']?.trim())
    .map(([s, c]) => ({ id: `setup:${s}`, command: c['install']!.trim() }));
}

/** Every check the runner will report, gates first, then the manifest's criteria. */
export function planVerification(i: VerifyPlanInput): PlannedCheck[] {
  const out: PlannedCheck[] = [];
  const stacks = Object.keys(i.commands);
  for (const gate of i.gates) {
    const names = GATE_COMMANDS[gate] ?? [gate];
    const found = stacks
      .map((s) => ({ s, cmd: names.map((n) => i.commands[s]?.[n]).find((c) => c?.trim()) }))
      .filter((x): x is { s: string; cmd: string } => x.cmd !== undefined);
    if (!found.length) {
      out.push({
        id: `gate:${gate}`,
        source: 'gate',
        mandatory: true,
        skip: `ningún perfil de stack (${stacks.join(', ') || 'ninguno'}) tiene un comando para ${gate}`,
      });
      continue;
    }
    for (const { s, cmd } of found)
      out.push({
        id: found.length > 1 ? `gate:${gate}:${s}` : `gate:${gate}`,
        source: 'gate',
        mandatory: true,
        command: cmd,
      });
  }
  const m = i.manifest;
  for (const c of m?.acceptance_criteria ?? []) {
    const base = { id: c.id, source: 'criterion' as const, mandatory: c.mandatory };
    if (!c.verify?.trim()) out.push({ ...base, skip: 'el manifiesto no dice cómo verificarlo (verify)' });
    else if (m?.approval !== 'approved')
      out.push({
        ...base,
        skip: `el manifiesto está ${m?.approval ?? 'sin aprobar'}: su comando no se ejecuta`,
      });
    else out.push({ ...base, command: c.verify.trim() });
  }
  return out;
}

/** What one command did: its exit code (124 = timeout, 127 = not found) and where its log is. */
export interface CommandOutcome {
  code: number;
  log: string;
  ms: number;
  timeoutMs?: number;
}

/**
 * Gates whose failure the runner repeats once before reporting it: tests and e2e are where a
 * failure can come from timing on a loaded machine rather than from the change, and a worker
 * sent back for one fixes nothing and spends a retry of the task.
 */
const REPEATED_GATES = new Set(['tests', 'runtime']);

/** Whether a failed run of this check is repeated once (not a timeout or a missing command). */
export function repeatsOnFailure(p: PlannedCheck, r: CommandOutcome): boolean {
  return (
    p.source === 'gate' &&
    REPEATED_GATES.has(p.id.split(':')[1] ?? '') &&
    r.code !== 0 &&
    r.code !== 124 &&
    r.code !== 127
  );
}

/**
 * A planned check with its outcome (or none, when it was skipped). `failedFirst` is the run that
 * failed before a repeat: when the repeat passes, the check passes and says it is intermittent.
 */
export function checkResult(p: PlannedCheck, r?: CommandOutcome, failedFirst?: CommandOutcome): VerifyCheck {
  const base = {
    id: p.id,
    source: p.source,
    mandatory: p.mandatory,
    ...(p.command ? { command: p.command } : {}),
  };
  if (!r) return { ...base, status: 'BLOCKED', reason: p.skip ?? 'no se ejecutó' };
  const timing = { artifact: r.log, ms: r.ms };
  if (r.code === 0)
    return {
      ...base,
      ...timing,
      status: 'PASS',
      ...(failedFirst
        ? {
            reason: `intermitente: falló con código ${failedFirst.code} y pasó al repetirlo (log del fallo: ${failedFirst.log})`,
          }
        : {}),
    };
  const reason =
    r.code === 124
      ? `no terminó en ${Math.round((r.timeoutMs ?? 0) / 60_000)} min`
      : r.code === 127
        ? 'no se encontró el comando'
        : `salió con código ${r.code}`;
  return { ...base, ...timing, status: r.code === 124 || r.code === 127 ? 'BLOCKED' : 'FAIL', reason };
}

/**
 * The evidence report (kit/contracts/evidence.md). Optional criteria that could not run are left
 * out: the report only carries what was verified. Everything else counts, and overall is PASS only
 * when every row passes.
 */
export function buildEvidence(i: {
  taskId: string;
  sha: string;
  environment: string;
  checks: readonly VerifyCheck[];
}): EvidenceReport {
  const rows = i.checks.filter((c) => c.mandatory || c.command !== undefined);
  // A failed command still has its log: the row keeps it next to the reason.
  const criteria = rows.map((c) => ({
    id: c.id,
    status: c.status,
    ...(c.artifact !== undefined || c.status === 'PASS' ? { artifact: c.artifact ?? '' } : {}),
    ...(c.status !== 'PASS' ? { reason: c.reason ?? 'sin motivo' } : c.reason ? { reason: c.reason } : {}),
  }));
  const overall: GateStatus = !criteria.length
    ? 'BLOCKED'
    : criteria.every((c) => c.status === 'PASS')
      ? 'PASS'
      : criteria.some((c) => c.status === 'FAIL')
        ? 'FAIL'
        : 'BLOCKED';
  return {
    task_id: i.taskId,
    commit: i.sha,
    environment: i.environment,
    criteria: criteria.length ? criteria : [{ id: 'none', status: 'BLOCKED', reason: 'nada que verificar' }],
    overall,
  };
}

/** Paths that make a checkout unfit for evidence: anything changed outside `.radome/tasks/`. */
export function dirtyOutsideTasks(porcelain: string): string[] {
  return porcelain
    .split('\0')
    .filter((l) => l.length > 3)
    .map((l) => l.slice(3).replace(/\\/g, '/'))
    .filter((p) => !p.startsWith('.radome/tasks/') && p !== '.radome/tasks');
}
