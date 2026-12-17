import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadProject, RULES_FILE, type Kit } from '@radome/config';
import {
  eventSignals,
  findPatterns,
  GATE_COMMANDS,
  propose,
  reviewSignals,
  type Proposal,
  type ReflectSignal,
} from '@radome/core';
import type { MethodResult, StoredEvent } from '@radome/protocol';
import type { SkillsService } from './skills.ts';
import type { WorkService } from './work.ts';

export interface ReflectHost {
  events(): Iterable<StoredEvent>;
  kit(): Kit;
  now(): number;
}

/** What rad reflect already applied in a project: `.radome/reflect.json`. */
interface Ledger {
  version: 1;
  applied: Record<string, { kind: string; title: string; at: string; task?: string | undefined }>;
}

const LEDGER_FILE = 'reflect.json';
const DAY = 86_400_000;

/**
 * rad reflect (RF-M3-09, ADR-0014): recurring failures of a project become proposals. Rules are
 * applied directly (they only add instructions, which reach the engines through the adapters);
 * checks and skill changes touch the stack or the kit, so they become tasks for a person.
 */
export class ReflectService {
  private readonly host: ReflectHost;
  private readonly work: WorkService;
  private readonly skills: SkillsService;

  constructor(host: ReflectHost, work: WorkService, skills: SkillsService) {
    this.host = host;
    this.work = work;
    this.skills = skills;
  }

  async run(
    dir: string,
    o: {
      days?: number | undefined;
      min?: number | undefined;
      apply?: boolean | undefined;
      ids?: string[] | undefined;
    },
  ): Promise<MethodResult<'reflect.run'>> {
    const repo = await this.work.repo(dir);
    const root = repo.mainRoot;
    const kit = this.host.kit();
    const { composed } = loadProject(root, kit);
    const days = o.days ?? 30;
    const min = o.min ?? 3;
    const since = new Date(this.host.now() - days * DAY).toISOString();

    const events = [...this.host.events()];
    const signals: ReflectSignal[] = eventSignals(events, root);
    // Each review file once, as it is now (a new review of a task overwrites the last one).
    const reviews = new Map<string, { taskId: string; ts: string }>();
    for (const e of events)
      if (e.type === 'artifact.created' && e.kind === 'review' && resolve(e.path).startsWith(resolve(root)))
        reviews.set(resolve(e.path), { taskId: e.taskId, ts: e.ts });
    for (const [path, r] of reviews)
      if (existsSync(path)) signals.push(...reviewSignals(r.taskId, readFileSync(path, 'utf8'), r.ts));

    const proposals = findPatterns(signals, { min, since }).map((p) =>
      propose(p, {
        gates: composed.gates,
        gateCommand: (gate) => {
          for (const name of GATE_COMMANDS[gate] ?? [gate])
            for (const id of composed.stacks) {
              const cmd = composed.commands[id]?.[name];
              if (cmd) return cmd;
            }
          return undefined;
        },
        stateSkill: (state) => {
          for (const wf of Object.values(kit.workflows))
            if ('states' in wf && wf.transitions[state]?.skill) return wf.transitions[state].skill;
          return undefined;
        },
      }),
    );

    const ledger = this.ledger(root);
    const applied: MethodResult<'reflect.run'>['applied'] = [];
    const warnings: string[] = [];
    if (o.apply) {
      const pick = proposals.filter((p) => !ledger.applied[p.id] && (!o.ids?.length || o.ids.includes(p.id)));
      for (const id of o.ids ?? [])
        if (!proposals.some((p) => p.id === id)) warnings.push(`${id} no es una propuesta de esta ventana`);
      let rules = false;
      for (const p of pick) {
        const at = new Date(this.host.now()).toISOString();
        if (p.kind === 'rule') {
          this.addRule(root, p);
          rules = true;
          ledger.applied[p.id] = { kind: p.kind, title: p.title, at };
          applied.push({ id: p.id, kind: p.kind });
        } else {
          const task = await this.work.newTask(root, {
            title: p.title.slice(0, 200),
            body: `${p.text}\n\nPropuesta ${p.id} de rad reflect${p.skill ? ` · skill ${p.skill}` : ''}.`,
            type: 'chore',
            labels: ['reflect', p.kind],
          });
          ledger.applied[p.id] = { kind: p.kind, title: p.title, at, task: task.id };
          applied.push({ id: p.id, kind: p.kind, task: task.id });
        }
      }
      if (pick.length)
        writeFileSync(join(root, '.radome', LEDGER_FILE), `${JSON.stringify(ledger, null, 2)}\n`);
      if (rules)
        try {
          await this.skills.sync(root);
        } catch (e) {
          warnings.push(
            `reglas guardadas en .radome/${RULES_FILE}; los adaptadores no se regeneraron: ${(e as Error).message}`,
          );
        }
    }
    return {
      since,
      min,
      signals: signals.filter((s) => s.ts >= since).length,
      proposals: proposals.map((p) => this.view(p, ledger)),
      applied,
      warnings,
    };
  }

  private view(p: Proposal, ledger: Ledger): MethodResult<'reflect.run'>['proposals'][number] {
    const done = ledger.applied[p.id];
    return {
      id: p.id,
      kind: p.kind,
      title: p.title,
      text: p.text,
      ...(p.skill ? { skill: p.skill } : {}),
      count: p.pattern.count,
      tasks: p.pattern.tasks,
      status: done ? 'applied' : 'new',
      ...(done?.task ? { task: done.task } : {}),
    };
  }

  private ledger(root: string): Ledger {
    const file = join(root, '.radome', LEDGER_FILE);
    if (!existsSync(file)) return { version: 1, applied: {} };
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<Ledger> | null;
    return { version: 1, applied: raw?.applied ?? {} };
  }

  private addRule(root: string, p: Proposal) {
    const file = join(root, '.radome', RULES_FILE);
    const before = existsSync(file)
      ? readFileSync(file, 'utf8')
      : '# Reglas aprendidas\n\nLas añade `rad reflect --apply` a partir de fallos que se repiten. Puedes editarlas o borrarlas;\n`rad skills sync` las lleva a CLAUDE.md, AGENTS.md y copilot-instructions.md.\n\n';
    if (before.includes(`<!-- ${p.id} -->`)) return;
    writeFileSync(file, `${before.trimEnd()}\n- ${p.text} <!-- ${p.id} -->\n`);
  }
}
