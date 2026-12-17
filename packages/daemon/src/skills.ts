import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  installPack,
  KIT_PACK,
  licenseOf,
  loadProject,
  packName,
  projectPacks,
  readRules,
  readLock,
  removePackFiles,
  renderInstructions,
  setConfigValue,
  SkillsError,
  skillUsers,
  splitRef,
  verifyPack,
  writeAdapters,
  writeLock,
  findSkills,
  type InstalledSkill,
  type Kit,
  type PackChange,
  type PackSpec,
} from '@radome/config';
import { realExec, type Exec } from '@radome/git';
import { PackSource, type MethodResult, type PolicyFile, type RadomeConfig } from '@radome/protocol';

export interface SkillsHost {
  kit(): Kit;
  kitDir(): string;
  policy(): PolicyFile | undefined;
  /** ~/.radome: the packs' git cache lives in cache/skills/. */
  home: string;
  version: string;
  exec?: Exec | undefined;
}

type ConfigPack = NonNullable<RadomeConfig['skills']>['packs'][number];

/** git URL of a pack source. */
export function gitUrl(source: string): string {
  if (source.startsWith('github:')) return `https://github.com/${source.slice('github:'.length)}.git`;
  if (source.startsWith('git:')) return source.slice('git:'.length);
  throw new SkillsError('invalid', `${source} no es un repositorio git`);
}

/**
 * `rad skills` (RF-M8-03/04/05, ADR-0013): packs pinned to a commit, installed into the project,
 * verified by hash, and the engines' instruction files generated from them.
 */
export class SkillsService {
  private readonly host: SkillsHost;
  private readonly exec: Exec;

  constructor(host: SkillsHost) {
    this.host = host;
    this.exec = host.exec ?? realExec;
  }

  private project(dir: string) {
    return loadProject(dir, this.host.kit());
  }

  private async git(cwd: string, ...args: string[]): Promise<string> {
    const r = await this.exec('git', args, { cwd, timeoutMs: 120_000 });
    if (r.code !== 0)
      throw new SkillsError('not_found', `git ${args[0]}: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
    return r.stdout.trim();
  }

  /** The pack's repository at `ref` (default: its default branch), in the cache. */
  private async checkout(source: string, ref?: string): Promise<{ repo: string; commit: string }> {
    const url = gitUrl(source);
    const repo = join(
      this.host.home,
      'cache',
      'skills',
      createHash('sha1').update(url).digest('hex').slice(0, 16),
    );
    if (!existsSync(join(repo, '.git'))) {
      mkdirSync(join(this.host.home, 'cache', 'skills'), { recursive: true });
      await this.git(this.host.home, 'clone', '-q', '--no-checkout', url, repo);
    } else await this.git(repo, 'fetch', '-q', '--tags', '--force', 'origin');
    const resolve = async (r: string) => {
      const out = await this.exec('git', ['rev-parse', '--verify', '-q', `${r}^{commit}`], { cwd: repo });
      return out.code === 0 ? out.stdout.trim() : undefined;
    };
    let commit = ref
      ? ((await resolve(`origin/${ref}`)) ?? (await resolve(ref)))
      : await resolve('origin/HEAD');
    if (!commit && ref) {
      // A commit no branch points to any more: ask for it by name.
      await this.git(repo, 'fetch', '-q', 'origin', ref).catch(() => undefined);
      commit = await resolve('FETCH_HEAD');
      if (commit && !commit.startsWith(ref) && !/^[0-9a-f]{7,40}$/.test(ref)) commit = undefined;
    }
    if (!commit) throw new SkillsError('not_found', `${source} no tiene ${ref ?? 'rama por defecto'}`);
    await this.git(repo, 'checkout', '-q', '-f', '--detach', commit);
    return { repo, commit };
  }

  async list(dir: string): Promise<MethodResult<'skills.list'>> {
    const kit = this.host.kit();
    const { root, config, composed } = this.project(dir);
    const lock = readLock(root);
    const specs = projectPacks(this.host.kitDir(), kit, config, composed);
    const users = skillUsers(kit, composed);
    const skills: MethodResult<'skills.list'>['skills'] = [];
    const seen = new Set<string>();
    for (const spec of specs) {
      const status = new Map(verifyPack(root, spec.name, lock).map((v) => [v.skill, v.status]));
      for (const s of findSkills(join(root, '.radome', 'skills', spec.name))) {
        const ref = `${spec.name}:${s.name}`;
        seen.add(ref);
        skills.push({
          ref: spec.name === KIT_PACK ? s.name : ref,
          pack: spec.name,
          name: s.name,
          ...(s.description ? { description: s.description } : {}),
          users: users.get(ref) ?? [],
          status: status.get(s.name) ?? 'modified',
        });
      }
      for (const [skill] of status)
        if (!seen.has(`${spec.name}:${skill}`)) {
          seen.add(`${spec.name}:${skill}`);
          skills.push({
            ref: `${spec.name}:${skill}`,
            pack: spec.name,
            name: skill,
            users: users.get(`${spec.name}:${skill}`) ?? [],
            status: 'missing',
          });
        }
    }
    for (const [ref, who] of users) {
      if (seen.has(ref)) continue;
      const { pack, name } = splitRef(ref);
      skills.push({ ref: pack === KIT_PACK ? name : ref, pack, name, users: who, status: 'not_installed' });
    }
    return {
      packs: specs.map((s) => {
        const l = lock.packs[s.name];
        return {
          name: s.name,
          source: s.source,
          ...(s.ref ? { ref: s.ref } : {}),
          ...(l ? { commit: l.commit } : {}),
          ...(l?.license ? { license: l.license } : {}),
          installed: Boolean(l),
        };
      }),
      skills: skills.sort((a, b) => a.ref.localeCompare(b.ref)),
    };
  }

  /**
   * Install what the config asks for and regenerate the adapters. Packs already at their commit
   * and intact are not fetched again. A skill edited by hand stops it, unless `force`.
   */
  async sync(dir: string, o: { force?: boolean | undefined } = {}): Promise<MethodResult<'skills.sync'>> {
    const kit = this.host.kit();
    const { root, config, composed } = this.project(dir);
    const lock = readLock(root);
    const specs = projectPacks(this.host.kitDir(), kit, config, composed);
    const changes: PackChange[] = [];
    const missing: string[] = [];
    const warnings: string[] = [];

    const touched = specs.flatMap((s) =>
      verifyPack(root, s.name, lock)
        .filter((v) => v.status === 'modified')
        .map((v) => `${s.name}:${v.skill}`),
    );
    if (touched.length && !o.force)
      throw new SkillsError(
        'modified',
        `skills modificadas a mano: ${touched.join(', ')}. Cambia la fuente o usa rad skills sync --force para restaurarlas al commit fijado`,
      );

    for (const spec of specs) {
      const prev = lock.packs[spec.name];
      const install = (from: string, commit: string, license?: string) => {
        const r = installPack(root, spec, from, { commit, license, previous: prev });
        lock.packs[spec.name] = r.entry;
        changes.push(...r.changes);
        missing.push(...r.missing.map((m) => `${spec.name}:${m}`));
      };
      if (spec.name === KIT_PACK) {
        install(spec.path, `radome@${this.host.version}`);
        continue;
      }
      const intact = verifyPack(root, spec.name, lock).every((v) => v.status === 'ok');
      const sameSkills =
        !spec.include ||
        [...spec.include].sort().join() ===
          Object.keys(prev?.skills ?? {})
            .sort()
            .join();
      if (prev && spec.ref && prev.commit.startsWith(spec.ref) && intact && sameSkills) continue;
      const { repo, commit } = await this.checkout(spec.source, spec.ref);
      const license = licenseOf(repo);
      if (!license)
        warnings.push(`${spec.name}: el repositorio no tiene LICENSE; revisa la licencia antes de usarlo`);
      install(join(repo, spec.path), commit, license);
    }
    for (const name of Object.keys(lock.packs))
      if (!specs.some((s) => s.name === name)) {
        for (const skill of Object.keys(lock.packs[name]!.skills))
          changes.push({ pack: name, skill, change: 'removed' });
        removePackFiles(root, name);
        delete lock.packs[name];
      }

    const users = skillUsers(kit, composed);
    const installed: InstalledSkill[] = [];
    for (const spec of specs)
      for (const s of findSkills(join(root, '.radome', 'skills', spec.name))) {
        const ref = `${spec.name}:${s.name}`;
        installed.push({
          ref: spec.name === KIT_PACK ? s.name : ref,
          pack: spec.name,
          name: s.name,
          description: s.description,
          users: users.get(ref) ?? [],
        });
      }
    for (const [ref, who] of users) {
      const { pack } = splitRef(ref);
      if (!installed.some((s) => `${s.pack}:${s.name}` === ref) && !specs.some((s) => s.name === pack))
        warnings.push(
          `${ref} la usan ${who.join(', ')} pero el pack ${pack} no está instalado (rad skills add)`,
        );
    }
    const generated = writeAdapters(
      root,
      renderInstructions({
        project: config.project,
        composed,
        policy: this.host.policy(),
        skills: installed,
        rules: readRules(root),
      }),
      installed,
      lock.generated,
    );
    lock.generated = generated;
    writeLock(root, lock);
    return {
      packs: Object.entries(lock.packs).map(([name, p]) => ({
        name,
        source: p.source,
        commit: p.commit,
        skills: Object.keys(p.skills).length,
        ...(p.license ? { license: p.license } : {}),
      })),
      changes,
      missing: [...new Set(missing)],
      warnings,
      generated,
    };
  }

  async add(
    dir: string,
    o: {
      source: string;
      name?: string | undefined;
      ref?: string | undefined;
      include?: string[] | undefined;
      path?: string | undefined;
    },
  ): Promise<MethodResult<'skills.sync'>> {
    if (!PackSource.safeParse(o.source).success || o.source.startsWith('local:'))
      throw new SkillsError('invalid', `fuente no válida: ${o.source} (github:dueño/repo o git:<url>)`);
    const kit = this.host.kit();
    const { config } = this.project(dir);
    const name = o.name ?? packName(o.source, kit);
    const packs = config.skills?.packs ?? [];
    if (name === KIT_PACK || packs.some((p) => (p.name ?? packName(p.source, kit)) === name))
      throw new SkillsError(
        'exists',
        `el pack ${name} ya está en el proyecto (rad skills pin para cambiar de commit)`,
      );
    const { commit } = await this.checkout(o.source, o.ref);
    const entry: ConfigPack = {
      name,
      source: o.source,
      ref: commit,
      ...(o.path ? { path: o.path } : {}),
      ...(o.include?.length ? { include: o.include } : {}),
    };
    this.setPacks(dir, [...packs, entry]);
    return this.sync(dir);
  }

  /** Move a pack to another commit (default: its branch's latest); the result lists what changed. */
  async pin(
    dir: string,
    o: { pack: string; ref?: string | undefined },
  ): Promise<MethodResult<'skills.sync'>> {
    const { config } = this.project(dir);
    const { packs, i } = this.find(config, o.pack);
    const { commit } = await this.checkout(packs[i]!.source, o.ref);
    packs[i] = { ...packs[i]!, name: o.pack, ref: commit };
    this.setPacks(dir, packs);
    return this.sync(dir);
  }

  async remove(dir: string, o: { pack: string }): Promise<MethodResult<'skills.sync'>> {
    const { config } = this.project(dir);
    const { packs, i } = this.find(config, o.pack);
    packs.splice(i, 1);
    this.setPacks(dir, packs);
    return this.sync(dir);
  }

  private find(config: RadomeConfig, pack: string) {
    if (pack === KIT_PACK)
      throw new SkillsError('invalid', 'el pack radome es el del kit: no se fija ni se quita');
    const kit = this.host.kit();
    const packs = [...(config.skills?.packs ?? [])];
    const i = packs.findIndex((p) => (p.name ?? packName(p.source, kit)) === pack);
    if (i < 0) throw new SkillsError('not_found', `el proyecto no tiene el pack ${pack} (rad skills list)`);
    return { packs, i };
  }

  private setPacks(dir: string, packs: ConfigPack[]) {
    setConfigValue(dir, this.host.kit(), 'skills.packs', JSON.stringify(packs));
  }
}

export type { PackSpec };
