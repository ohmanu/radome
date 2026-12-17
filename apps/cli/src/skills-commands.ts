import type { MethodResult, SkillsSyncResult } from '@radome/protocol';
import { UsageError, flagStr, type Parsed } from './args.ts';
import type { RadClient } from './client.ts';
import { mark, table } from './output.ts';
import type { WorkEnv } from './work-commands.ts';

interface Outcome {
  code: number;
  data?: unknown;
  lines: string[];
}

/** Exit code when a skill is not as pinned (edited by hand, missing). */
export const EXIT_SKILLS_DRIFT = 3;

const scope = (env: WorkEnv) => ({
  dir: env.cwd,
  ...(env.env['RADOME_SESSION'] ? { sessionId: env.env['RADOME_SESSION'] } : {}),
});

const short = (commit: string) => (/^[0-9a-f]{40}$/.test(commit) ? commit.slice(0, 12) : commit);
const CHANGE = { added: '+', changed: '~', removed: '-' } as const;
const STATUS = { ok: 'ok', modified: 'fail', missing: 'fail', not_installed: 'warn' } as const;
const STATUS_TEXT = {
  ok: 'ok',
  modified: 'modificada',
  missing: 'falta',
  not_installed: 'sin instalar',
} as const;

/** What a sync did: packs at their commit, skills that changed, files generated, warnings. */
export function syncLines(r: SkillsSyncResult, env: Pick<WorkEnv, 'style'>): string[] {
  const adapters = r.generated.filter((f) => !f.startsWith('.claude/skills/'));
  const claude = r.generated.length - adapters.length;
  return [
    ...table(
      ['PACK', 'COMMIT', 'SKILLS', 'LICENCIA'],
      r.packs.map((p) => [p.name, short(p.commit), String(p.skills), p.license ?? '—']),
    ),
    ...(r.changes.length
      ? ['', 'Cambios:', ...r.changes.map((c) => `  ${CHANGE[c.change]} ${c.pack}:${c.skill}`)]
      : []),
    '',
    `Generados: ${adapters.join(', ')}${claude ? ` y ${claude} skills en .claude/skills/` : ''}`,
    ...r.missing.map((m) => `${mark('warn', env.style)} ${m} no está en el pack`),
    ...r.warnings.map((w) => `${mark('warn', env.style)} ${w}`),
  ];
}

export function listLines(r: MethodResult<'skills.list'>, env: Pick<WorkEnv, 'style'>): string[] {
  return [
    ...table(
      ['PACK', 'FUENTE', 'COMMIT', 'LICENCIA'],
      r.packs.map((p) => [
        p.name,
        p.source,
        p.commit ? short(p.commit) : p.installed ? '—' : 'sin instalar',
        p.license ?? '—',
      ]),
    ),
    '',
    ...table(
      ['', 'SKILL', 'ESTADO', 'LA USAN'],
      r.skills.map((s) => [
        mark(STATUS[s.status], env.style),
        s.ref,
        STATUS_TEXT[s.status],
        s.users.join(', ') || '—',
      ]),
    ),
  ];
}

/** `rad skills list|add|sync|pin|remove` (RF-M8-03/04/05, ADR-0013). */
export async function skillsCmd(c: RadClient, p: Parsed, env: WorkEnv): Promise<Outcome> {
  const at = scope(env);
  const sync = (r: SkillsSyncResult): Outcome => ({ code: 0, data: r, lines: syncLines(r, env) });
  switch (p.action ?? 'list') {
    case 'list': {
      const r = await c.call('skills.list', at);
      const drift = r.skills.some((s) => s.status === 'modified' || s.status === 'missing');
      return { code: drift ? EXIT_SKILLS_DRIFT : 0, data: r, lines: listLines(r, env) };
    }
    case 'sync':
      return sync(await c.call('skills.sync', { ...at, ...(p.flags['force'] ? { force: true } : {}) }));
    case 'add': {
      const source = p.args[0];
      if (!source)
        throw new UsageError(
          'uso: rad skills add <github:dueño/repo|git:url> [--name n] [--ref commit] [--include a,b]',
        );
      const name = flagStr(p, 'name');
      const ref = flagStr(p, 'ref');
      const path = flagStr(p, 'path');
      const include = flagStr(p, 'include');
      return sync(
        await c.call('skills.add', {
          ...at,
          source,
          ...(name ? { name } : {}),
          ...(ref ? { ref } : {}),
          ...(path ? { path } : {}),
          ...(include
            ? {
                include: include
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              }
            : {}),
        }),
      );
    }
    case 'pin': {
      const pack = p.args[0];
      if (!pack) throw new UsageError('uso: rad skills pin <pack> [--ref commit|rama|tag]');
      const ref = flagStr(p, 'ref');
      return sync(await c.call('skills.pin', { ...at, pack, ...(ref ? { ref } : {}) }));
    }
    case 'remove': {
      const pack = p.args[0];
      if (!pack) throw new UsageError('uso: rad skills remove <pack>');
      return sync(await c.call('skills.remove', { ...at, pack }));
    }
    default:
      throw new UsageError('uso: rad skills list|add|sync|pin|remove');
  }
}
