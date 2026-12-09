import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkerEmbedder } from './embedder.ts';
import { gitIgnored, listFiles } from './files.ts';
import { watchProject } from './watcher.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'radome-io-'));
  dirs.push(d);
  return d;
};

/** A stand-in for embed-worker.ts: vectors of [index, length], or a crash. */
const FAKE_WORKER = `
process.on('message', (m) => {
  if (m.texts[0] === 'crash') process.exit(3);
  if (m.texts[0] === 'fail') return process.send({ id: m.id, error: 'modelo roto' });
  const data = new Float32Array(m.texts.flatMap((t, i) => [i, t.length]));
  process.send({ id: m.id, data, dim: 2 });
});
process.on('disconnect', () => process.exit(0));
`;

describe('files', () => {
  it('lists what git tracks or would track, and knows what it ignores', () => {
    const root = tmp();
    execFileSync('git', ['init', '-q'], { cwd: root });
    writeFileSync(join(root, '.gitignore'), 'gen/\n');
    mkdirSync(join(root, 'gen'));
    mkdirSync(join(root, 'docs'));
    writeFileSync(join(root, 'gen', 'out.md'), '# generado');
    writeFileSync(join(root, 'docs', 'a.md'), '# a');
    writeFileSync(join(root, 'b.ts'), 'export const b = 1;');
    writeFileSync(join(root, 'c.png'), 'x');
    expect(listFiles(root)).toEqual(['b.ts', 'docs/a.md']);
    expect(gitIgnored(root, 'gen/out.md')).toBe(true);
    expect(gitIgnored(root, 'docs/a.md')).toBe(false);
  });

  it('walks folders outside git, skipping dependencies and hidden folders', () => {
    const root = tmp();
    for (const d of ['docs', 'node_modules/x', '.cache', '.github'])
      mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, 'docs', 'a.md'), '# a');
    writeFileSync(join(root, 'node_modules', 'x', 'r.md'), '# r');
    writeFileSync(join(root, '.cache', 'c.md'), '# c');
    writeFileSync(join(root, '.github', 'ci.yml'), 'on: push');
    expect(listFiles(root)).toEqual(['.github/ci.yml', 'docs/a.md']);
    expect(gitIgnored(root, 'docs/a.md')).toBe(false);
  });
});

describe('watcher', () => {
  it('reports indexable files that change, once things go quiet', async () => {
    const root = tmp();
    mkdirSync(join(root, 'docs'));
    const seen = new Promise<string[]>((resolve) => {
      const w = watchProject(root, {
        debounceMs: 50,
        onChange: (paths) => {
          w.close();
          resolve(paths);
        },
      });
      setTimeout(() => {
        writeFileSync(join(root, 'docs', 'a.md'), '# a');
        writeFileSync(join(root, 'img.png'), 'x');
      }, 50);
    });
    expect(await seen).toEqual(['docs/a.md']);
  });

  it('reports a folder it cannot watch', () => {
    const errors: Error[] = [];
    watchProject(join(tmp(), 'no-existe'), {
      onChange: () => undefined,
      onError: (e) => errors.push(e),
    }).close();
    expect(errors).toHaveLength(1);
  });
});

describe('WorkerEmbedder', () => {
  it('embeds batches in a child process, passes errors through and survives a crash', async () => {
    const dir = tmp();
    const worker = join(dir, 'worker.mjs');
    writeFileSync(worker, FAKE_WORKER);
    const e = new WorkerEmbedder({ cacheDir: dir, workerPath: worker, idleMs: 20 });
    expect(e.model).toBe('Xenova/multilingual-e5-small');
    expect(await e.embed([], 'query')).toEqual([]);
    expect(e.ready()).toBe(false);
    const v = await e.embed(['ab', 'abcd'], 'passage');
    expect(v.map((x) => [...x])).toEqual([
      [0, 2],
      [1, 4],
    ]);
    expect(e.ready()).toBe(true);
    await expect(e.embed(['fail'], 'query')).rejects.toThrow('modelo roto');
    await expect(e.embed(['crash'], 'query')).rejects.toThrow('el proceso de embeddings terminó (3)');
    // A new child starts on the next call.
    expect(e.ready()).toBe(false);
    expect((await e.embed(['x'], 'query'))[0]![1]).toBe(1);
    e.close();
    expect(e.ready()).toBe(false);
  });
});
