import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nextLocalId } from '@radome/core';
import { TaskManifest, TaskType, type Task, type TaskArtifact } from '@radome/protocol';
import { parse, stringify } from 'yaml';

/**
 * Local tasks (RF-M4-03): `.radome/tasks/<id>/task.md` in the main checkout, a YAML header and
 * the description in Markdown. The same folder, in the task's worktree, receives what the
 * analysis and verification produce (brief, plan, manifest, evidence, review).
 */
export const taskDir = (root: string, id: string) => join(root, '.radome', 'tasks', id);

const ARTIFACTS: [TaskArtifact['kind'], string][] = [
  ['brief', 'brief.md'],
  ['plan', 'plan.md'],
  ['task-manifest', 'manifest.yaml'],
  ['evidence', 'evidence.json'],
  ['review', 'review.md'],
];

export const artifactFile = (kind: TaskArtifact['kind']) => ARTIFACTS.find(([k]) => k === kind)![1];

export function artifacts(root: string, id: string): TaskArtifact[] {
  return ARTIFACTS.map(([kind, file]) => {
    const path = join(taskDir(root, id), file);
    return { kind, path, exists: existsSync(path) };
  });
}

function readTask(root: string, id: string): Task | undefined {
  const file = join(taskDir(root, id), 'task.md');
  if (!existsSync(file)) return undefined;
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  let head: Record<string, unknown> = {};
  try {
    head = (m ? parse(m[1]!) : {}) ?? {};
  } catch {
    /* a broken header still lists the task, with what can be read */
  }
  const type = TaskType.safeParse(head['type']);
  const labels = Array.isArray(head['labels']) ? head['labels'].map(String) : [];
  const created = head['created'] ? String(head['created']) : undefined;
  return {
    id,
    source: 'local',
    title: String(head['title'] ?? id),
    body: (m ? m[2]! : text).trim(),
    state: head['state'] === 'closed' ? 'closed' : 'open',
    type: type.success ? type.data : 'feat',
    labels,
    assignees: [],
    ...(created ? { createdAt: created } : {}),
  };
}

export function listLocalTasks(mainRoot: string): Task[] {
  const dir = join(mainRoot, '.radome', 'tasks');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^L\d+$/.test(e.name))
    .map((e) => readTask(mainRoot, e.name))
    .filter((t): t is Task => t !== undefined)
    .sort((a, b) => Number(b.id.slice(1)) - Number(a.id.slice(1)));
}

export function readLocalTask(mainRoot: string, id: string): Task | undefined {
  return readTask(mainRoot, id);
}

export function createLocalTask(
  mainRoot: string,
  t: {
    title: string;
    body?: string | undefined;
    type?: TaskType | undefined;
    labels?: readonly string[] | undefined;
  },
  now: Date = new Date(),
): Task {
  const dir = join(mainRoot, '.radome', 'tasks');
  const taken = existsSync(dir) ? readdirSync(dir) : [];
  const id = nextLocalId(taken);
  mkdirSync(taskDir(mainRoot, id), { recursive: true });
  const head = {
    title: t.title.trim(),
    type: t.type ?? 'feat',
    labels: [...(t.labels ?? [])],
    state: 'open',
    created: now.toISOString(),
  };
  writeFileSync(
    join(taskDir(mainRoot, id), 'task.md'),
    `---\n${stringify(head).trimEnd()}\n---\n\n${(t.body ?? '').trim()}\n`,
  );
  return readTask(mainRoot, id)!;
}

/** What a task's folder holds, parsed: the MR template and `rad mr validate` read it. */
export interface TaskFiles {
  brief?: string;
  plan?: string;
  manifest?: { ok: true; value: TaskManifest } | { ok: false; error: string };
  evidence?: { ok: true; value: unknown } | { ok: false; error: string };
  review?: string;
}

export function readTaskFiles(root: string, id: string): TaskFiles {
  const dir = taskDir(root, id);
  const text = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : undefined);
  const out: TaskFiles = {};
  const brief = text('brief.md');
  if (brief !== undefined) out.brief = brief;
  const plan = text('plan.md');
  if (plan !== undefined) out.plan = plan;
  const review = text('review.md');
  if (review !== undefined) out.review = review;
  const manifest = text('manifest.yaml');
  if (manifest !== undefined) {
    try {
      const r = TaskManifest.safeParse(parse(manifest));
      out.manifest = r.success
        ? { ok: true, value: r.data }
        : {
            ok: false,
            error: r.error.issues.map((i) => `${i.path.join('.') || '·'}: ${i.message}`).join('; '),
          };
    } catch (e) {
      out.manifest = { ok: false, error: (e as Error).message.split('\n')[0] ?? 'YAML no válido' };
    }
  }
  const evidence = text('evidence.json');
  if (evidence !== undefined) {
    try {
      out.evidence = { ok: true, value: JSON.parse(evidence) };
    } catch (e) {
      out.evidence = { ok: false, error: (e as Error).message };
    }
  }
  return out;
}

/** The brief's first paragraph that is not a heading: the MR summary. */
export function briefSummary(brief: string): string {
  const paras = brief
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith('#') && !p.startsWith('<!--'));
  return (paras[0] ?? '').slice(0, 1500);
}
