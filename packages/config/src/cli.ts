#!/usr/bin/env node
import { resolve } from 'node:path';
import { loadKit } from './kit.ts';

/** `radome-config kit [dir]`: validate the orchestration kit. Exit 0 OK, 1 usage, 3 FAIL. */
const [cmd = 'kit', dir = 'kit'] = process.argv.slice(2);
if (cmd !== 'kit') {
  console.error('usage: radome-config kit [dir]');
  process.exit(1);
}
const { kit, problems, ok } = loadKit(resolve(dir));
for (const p of problems) console.log(`${p.level === 'error' ? 'FAIL' : 'WARN'}  ${p.file}  ${p.message}`);
const count = (o: object) => Object.keys(o).length;
console.log(
  `${ok ? 'PASS' : 'FAIL'}  kit: ${count(kit.roles?.roles ?? {})} roles · ${count(kit.workflows)} workflows · ` +
    `${count(kit.stacks)} stacks · ${count(kit.skills)} skills · ${kit.evals?.cases.length ?? 0} evals${kit.evals?.cases.some((c) => c.holdout) ? ` (${kit.evals.cases.filter((c) => c.holdout).length} holdout)` : ''} · ${problems.filter((p) => p.level === 'warning').length} avisos`,
);
process.exit(ok ? 0 : 3);
