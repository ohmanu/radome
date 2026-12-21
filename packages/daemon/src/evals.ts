import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { frontmatter, type Kit } from '@radome/config';
import {
  changedFiles,
  evalPrompt,
  evalRole,
  gradeCase,
  isFinished,
  skillBody,
  summarizeRun,
  targetLabel,
} from '@radome/core';
import {
  RpcErrorCode,
  SkillFrontmatter,
  type AgentRun,
  type Engine,
  type EvalCase,
  type EvalCaseResult,
  type EvalRun,
  type EvalTarget,
  type EvalVariant,
  type MethodParams,
  type Role,
  type StoredEvent,
} from '@radome/protocol';
import { RpcFailure } from './errors.ts';

export interface EvalHost {
  kit(): Kit;
  kitDir(): string;
  home: string;
  now(): number;
  /** A session for the run's agents, not focused, and its closing. */
  openSession(name: string, cwd: string): string;
  closeSession(id: string): void;
  ask(a: {
    prompt: string;
    role: Role;
    sessionId: string;
    cwd: string;
    engine?: Engine | undefined;
    model?: string | undefined;
    write: boolean;
  }): Promise<AgentRun>;
  agent(id: string): AgentRun | undefined;
  stopAgent(id: string): void;
  /** How often to look at a running agent (tests make it short). */
  pollMs?: number | undefined;
}

const RUN_FILE = 'run.json';
/** Text files larger than this are hashed but not graded. */
const MAX_TEXT = 256 * 1024;

/** path → content hash of every file under `dir`, and the text of the small ones. */
export function snapshot(dir: string): { hashes: Map<string, string>; texts: Map<string, string> } {
  const hashes = new Map<string, string>();
  const texts = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      // The engines' own folders are not the agent's work.
      if (e.isDirectory()) {
        if (!['.git', '.claude', '.codex', '.copilot'].includes(e.name)) walk(p);
        continue;
      }
      const rel = relative(dir, p).split(sep).join('/');
      const buf = readFileSync(p);
      hashes.set(rel, createHash('sha1').update(buf).digest('hex'));
      if (buf.length <= MAX_TEXT) texts.set(rel, buf.toString('utf8'));
    }
  };
  walk(dir);
  return { hashes, texts };
}

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/**
 * rad eval (RF-M3-08, ADR-0021): runs the kit's skill evals with real agents, one case at a time, each
 * on its own copy of the fixture, and grades them with the deterministic checks of cases.yaml.
 * A run is kept in ~/.radome/evals/<id>/ with the folders the agents worked in.
 */
export class EvalService {
  private readonly host: EvalHost;
  private current: EvalRun | undefined;
  /** What the agents of the current run said, whole (AgentRun.text is cut). */
  private readonly said = new Map<string, string[]>();

  constructor(host: EvalHost) {
    this.host = host;
  }

  private get dir() {
    return join(this.host.home, 'evals');
  }

  onEvent(e: StoredEvent): void {
    if (e.type === 'agent.message') this.said.get(e.agentRunId)?.push(e.text);
  }

  get(id?: string): EvalRun {
    if (this.current && (!id || this.current.id === id)) return this.current;
    const runs = existsSync(this.dir)
      ? readdirSync(this.dir)
          .filter((d) => existsSync(join(this.dir, d, RUN_FILE)))
          .sort()
      : [];
    const pick = id ?? runs.at(-1);
    if (!pick || !runs.includes(pick))
      throw new RpcFailure(
        RpcErrorCode.NotFound,
        id
          ? `no hay ninguna ejecución de evals ${id}`
          : 'todavía no se ha ejecutado ningún eval: rad eval run',
      );
    return JSON.parse(readFileSync(join(this.dir, pick, RUN_FILE), 'utf8')) as EvalRun;
  }

  /** Plans the run, starts it in the background and returns it. */
  start(p: NonNullable<MethodParams<'eval.run'>> = {}): EvalRun {
    if (this.current?.state === 'running')
      throw new RpcFailure(
        RpcErrorCode.FailedPrecondition,
        `ya hay una ejecución de evals en marcha (${this.current.id}): rad eval report`,
      );
    const kit = this.host.kit();
    const suite = kit.evals;
    if (!suite) throw new RpcFailure(RpcErrorCode.FailedPrecondition, 'el kit no tiene evals/cases.yaml');

    let candidate: { dir: string; name: string; body: string } | undefined;
    if (p.candidate) {
      const dir = resolve(p.candidate);
      const file = join(dir, 'SKILL.md');
      if (!existsSync(file))
        throw new RpcFailure(RpcErrorCode.InvalidParams, `${p.candidate} no tiene un SKILL.md`);
      const text = readFileSync(file, 'utf8');
      const fm = SkillFrontmatter.safeParse(frontmatter(text));
      if (!fm.success)
        throw new RpcFailure(RpcErrorCode.InvalidParams, `el frontmatter de ${file} no es válido`);
      candidate = { dir, name: fm.data.name, body: skillBody(text) };
    }
    const skill = candidate?.name ?? p.skill;
    if (p.skill && candidate && p.skill !== candidate.name)
      throw new RpcFailure(
        RpcErrorCode.InvalidParams,
        `la candidata es la skill ${candidate.name}, no ${p.skill}`,
      );
    for (const id of p.cases ?? [])
      if (!suite.cases.some((c) => c.id === id))
        throw new RpcFailure(RpcErrorCode.NotFound, `evals/cases.yaml no tiene el caso ${id}`);
    const cases = suite.cases.filter(
      (c) => (!skill || c.skill === skill) && (!p.cases?.length || p.cases.includes(c.id)),
    );
    if (!cases.length)
      throw new RpcFailure(
        RpcErrorCode.NotFound,
        `ningún caso de evals/cases.yaml coincide${skill ? ` con la skill ${skill}` : ''}`,
      );

    if (p.targets?.length && (p.engine || p.model))
      throw new RpcFailure(RpcErrorCode.InvalidParams, 'usa --models o --engine/--model, no los dos');
    const targets: EvalTarget[] = p.targets?.length
      ? p.targets
      : [{ engine: p.engine!, ...(p.model ? { model: p.model } : {}) }];
    const labels = p.targets?.length ? targets.map(targetLabel) : undefined;
    if (labels && new Set(labels).size !== labels.length)
      throw new RpcFailure(RpcErrorCode.InvalidParams, `--models repite un motor: ${labels.join(', ')}`);
    const variants: EvalVariant[] = candidate ? ['baseline', 'candidate'] : ['baseline'];
    const now = this.host.now();
    let id = `ev-${stamp(now)}`;
    for (let i = 2; existsSync(join(this.dir, id)); i++) id = `ev-${stamp(now)}-${i}`;
    const run: EvalRun = {
      id,
      state: 'running',
      startedAt: new Date(now).toISOString(),
      ...(skill ? { skill } : {}),
      ...(candidate ? { candidate: candidate.dir } : {}),
      ...(p.engine ? { engine: p.engine } : {}),
      ...(p.model ? { model: p.model } : {}),
      ...(labels ? { targets: labels } : {}),
      thresholds: suite.thresholds,
      planned: cases.length * variants.length * targets.length,
      results: [],
    };
    this.current = run;
    mkdirSync(join(this.dir, id), { recursive: true });
    this.save();
    void this.execute(run, cases, variants, targets, candidate?.body, p).catch((e: unknown) => {
      run.state = 'failed';
      run.error = e instanceof Error ? e.message : String(e);
      this.finish(run);
    });
    return run;
  }

  private save() {
    const run = this.current;
    if (run) writeFileSync(join(this.dir, run.id, RUN_FILE), `${JSON.stringify(run, null, 2)}\n`);
  }

  private finish(run: EvalRun) {
    run.finishedAt = new Date(this.host.now()).toISOString();
    run.summary = summarizeRun(run.results, run.thresholds, {
      candidate: run.candidate !== undefined,
      targets: run.targets,
    });
    this.save();
  }

  private async execute(
    run: EvalRun,
    cases: EvalCase[],
    variants: EvalVariant[],
    targets: EvalTarget[],
    candidateBody: string | undefined,
    p: NonNullable<MethodParams<'eval.run'>>,
  ) {
    const kit = this.host.kit();
    const base = join(this.dir, run.id);
    const session = this.host.openSession(`evals ${run.id}`, base);
    try {
      for (const target of targets)
        for (const c of cases)
          for (const variant of variants) {
            const body =
              variant === 'candidate' && candidateBody !== undefined
                ? candidateBody
                : skillBody(readFileSync(join(this.host.kitDir(), 'skills', c.skill, 'SKILL.md'), 'utf8'));
            run.results.push(await this.runCase(run, c, variant, target, body, kit, session, p));
            this.save();
          }
      run.state = 'done';
    } finally {
      this.host.closeSession(session);
    }
    this.finish(run);
  }

  private async runCase(
    run: EvalRun,
    c: EvalCase,
    variant: EvalVariant,
    target: EvalTarget,
    body: string,
    kit: Kit,
    sessionId: string,
    p: NonNullable<MethodParams<'eval.run'>>,
  ): Promise<EvalCaseResult> {
    const role = (evalRole(c, kit.roles) ?? 'verifier') as Role;
    const fixture = join(this.host.kitDir(), 'evals', 'fixtures', c.fixture);
    const label = run.targets ? targetLabel(target) : undefined;
    // One folder per case, variant and engine: `E01-baseline` or `E01-baseline-codex-gpt-6-luna`.
    const cwd = join(
      this.host.home,
      'evals',
      run.id,
      `${c.id}-${variant}${label ? `-${label.replace(/[^\w.-]+/g, '-')}` : ''}`,
    );
    cpSync(join(fixture, 'files'), cwd, { recursive: true });
    const before = snapshot(cwd).hashes;
    const started = this.host.now();
    const result = (o: Partial<EvalCaseResult> & Pick<EvalCaseResult, 'score' | 'critical' | 'checks'>) =>
      ({
        caseId: c.id,
        skill: c.skill,
        role,
        variant,
        ...(label ? { target: label } : {}),
        ...(c.holdout ? { holdout: true } : {}),
        changed: [],
        ms: this.host.now() - started,
        ...o,
      }) satisfies EvalCaseResult;

    let agent: AgentRun;
    try {
      agent = await this.host.ask({
        prompt: evalPrompt({
          skill: c.skill,
          body,
          task: readFileSync(join(fixture, 'task.md'), 'utf8'),
          write: c.write === true,
        }),
        role,
        sessionId,
        cwd,
        engine: target.engine,
        model: target.model,
        write: c.write === true,
      });
    } catch (e) {
      return result({ score: 0, critical: ['sin-terminar'], checks: [], error: (e as Error).message });
    }
    this.said.set(agent.id, []);
    const end = await this.wait(agent.id, (p.timeoutMin ?? 10) * 60_000);
    const after = snapshot(cwd);
    const changed = changedFiles(before, after.hashes);
    const answer = (this.said.get(agent.id) ?? []).join('\n\n');
    this.said.delete(agent.id);
    // Next to its folder, not inside it: what the agent said, to review the grade.
    writeFileSync(`${cwd}.respuesta.md`, answer || '(sin respuesta)\n');
    const grade = gradeCase(c, { answer, files: after.texts, changed, error: end.error });
    return result({
      agentRunId: agent.id,
      changed,
      ...grade,
      ...(end.usage ? { usage: end.usage } : {}),
    });
  }

  /** Waits for the agent to finish; past the timeout it is stopped. */
  private async wait(id: string, timeoutMs: number): Promise<{ error?: string; usage?: AgentRun['usage'] }> {
    const deadline = this.host.now() + timeoutMs;
    const poll = this.host.pollMs ?? 1000;
    for (;;) {
      const a = this.host.agent(id);
      if (!a) return { error: `el agente ${id} ya no existe` };
      if (isFinished(a.state))
        return {
          ...(a.state === 'done' ? {} : { error: a.error ?? `el agente terminó en ${a.state}` }),
          ...(a.usage ? { usage: a.usage } : {}),
        };
      if (this.host.now() > deadline) {
        this.host.stopAgent(id);
        return {
          error: `tiempo agotado: más de ${Math.round(timeoutMs / 60_000)} min`,
          ...(a.usage ? { usage: a.usage } : {}),
        };
      }
      await new Promise((r) => setTimeout(r, poll));
    }
  }
}
