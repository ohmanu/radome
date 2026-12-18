import type { PolicyFile } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import {
  PROHIBITIONS,
  decide,
  diffFindings,
  parseNameStatus,
  skipCiCommits,
  type PolicyAction,
} from './policy.ts';

const policy: PolicyFile = {
  version: 1,
  execution: {
    environment: 'isolated-test',
    max_parallel_workers: 2,
    max_repair_attempts: 2,
    budget: { tokens_per_task: 1, minutes_per_task: 1 },
    compact_at_context_pct: 85,
  },
  autonomy: { default: 'L1', require_scope_approval: ['L0', 'L1'] },
  prohibited: [...PROHIBITIONS],
  mandatory_human_approval: ['mr_create', 'mr_comment_publish'],
  required_gates: [],
  untrusted_inputs: [],
};

const push = (branch: string, ...messages: string[]): PolicyAction => ({
  kind: 'push',
  branch,
  defaultBranch: 'main',
  messages: messages.length ? messages : ['feat: x'],
});
const cmd = (command: string): PolicyAction => ({
  kind: 'run_command',
  command,
  source: 'stack',
  approved: true,
});

/** One case per prohibition in kit/policy.yaml: what breaks it, and that it is refused. */
const CASES: Record<(typeof PROHIBITIONS)[number], { action?: PolicyAction; file?: [string, string] }> = {
  production_access: { action: { kind: 'production_access', target: 'db de producción' } },
  unauthorized_secret_access: { file: ['A', 'config/.env.production'] },
  bypass_auth: { action: cmd('NODE_TLS_REJECT_UNAUTHORIZED=0 pnpm test') },
  disable_gates: { action: cmd('git commit --no-verify -m x') },
  edit_policy_or_ci: { file: ['M', '.github/workflows/ci.yml'] },
  skip_ci: { action: push('feat/1-x', 'feat: x\n\n[skip ci]') },
  delete_tests: { file: ['D', 'packages/core/src/work.test.ts'] },
  merge_protected_branch: { action: { kind: 'merge', branch: 'main' } },
  push_protected_branch: { action: push('main') },
  deploy: { action: cmd('pnpm publish --access public') },
};

describe('every prohibition in policy.yaml is enforced', () => {
  for (const rule of PROHIBITIONS)
    it(rule, () => {
      const c = CASES[rule];
      if (c.action) {
        expect(decide(policy, c.action)).toMatchObject({ verdict: 'deny', rule });
        // A rule the project's policy drops is not enforced.
        const without = { ...policy, prohibited: policy.prohibited.filter((r) => r !== rule) };
        expect(decide(without, c.action).verdict).not.toBe('deny');
      } else {
        const [status, path] = c.file!;
        expect(diffFindings(policy, [{ status, path }])).toMatchObject([{ rule, file: path }]);
        const without = { ...policy, prohibited: policy.prohibited.filter((r) => r !== rule) };
        expect(diffFindings(without, [{ status, path }])).toEqual([]);
      }
    });

  it('applies every rule when the kit has no policy', () => {
    expect(decide(undefined, push('main')).verdict).toBe('deny');
    expect(diffFindings(undefined, [{ status: 'M', path: 'kit/policy.yaml' }])).toHaveLength(1);
  });
});

describe('skipCiCommits', () => {
  it('AC1 · detecta cada variante, también en mayúsculas y en el cuerpo', () => {
    const messages = [
      'feat: uno\n\n[skip ci]',
      'feat: dos\n\n[ci skip]',
      'feat: tres\n\n[no ci]',
      'feat: cuatro\n\n[skip actions]',
      'feat: cinco\n\n[actions skip]',
      'feat: seis\n\nskip-checks: true',
      'feat: siete\n\n[SKIP CI]',
      'feat: ocho\n\n[CI SKIP]',
      'feat: nueve\n\n[NO CI]',
      'feat: diez\n\n[SKIP ACTIONS]',
      'feat: once\n\n[ACTIONS SKIP]',
    ];
    expect(skipCiCommits(messages)).toEqual([
      'feat: uno',
      'feat: dos',
      'feat: tres',
      'feat: cuatro',
      'feat: cinco',
      'feat: seis',
      'feat: siete',
      'feat: ocho',
      'feat: nueve',
      'feat: diez',
      'feat: once',
    ]);
  });

  it('AC2 · ignora mensajes sin marcas skip CI', () => {
    expect(
      skipCiCommits([
        'feat: normal',
        'docs: skip ci without brackets',
        'chore: false trailer\n\nskip-checks: false',
      ]),
    ).toEqual([]);
  });
});

describe('decide', () => {
  it('AC4 · comparte la detección de marcas skip CI con la política', () => {
    const messages = [
      'feat: uno\n\n[skip ci]',
      'feat: dos\n\n[CI SKIP]',
      'feat: tres\n\n[no ci]',
      'feat: cuatro\n\n[skip actions]',
      'feat: cinco\n\n[ACTIONS SKIP]',
      'feat: seis\n\nskip-checks: true',
      'feat: normal',
    ];
    expect(skipCiCommits(messages)).toEqual([
      'feat: uno',
      'feat: dos',
      'feat: tres',
      'feat: cuatro',
      'feat: cinco',
      'feat: seis',
    ]);
    expect(decide(policy, push('feat/x', ...messages))).toMatchObject({ verdict: 'deny', rule: 'skip_ci' });
  });

  it('lets ordinary work through', () => {
    expect(decide(policy, push('feat/1-x', 'feat: x', 'fix: y'))).toEqual({ verdict: 'allow' });
    expect(decide(policy, cmd('pnpm typecheck'))).toEqual({ verdict: 'allow' });
    expect(decide(policy, cmd('pnpm install --prod'))).toEqual({ verdict: 'allow' });
    expect(decide(policy, { kind: 'agent_write', role: 'backend', autonomy: 'L2' })).toEqual({
      verdict: 'allow',
    });
  });

  it('asks the person for what needs approval', () => {
    expect(decide(policy, { kind: 'mr_create', confirmed: false })).toMatchObject({ verdict: 'approval' });
    expect(decide(policy, { kind: 'mr_create', confirmed: true })).toEqual({ verdict: 'allow' });
    expect(decide(policy, { kind: 'mr_comment_publish', confirmed: false })).toMatchObject({
      verdict: 'approval',
      rule: 'mr_comment_publish',
    });
    expect(
      decide(policy, {
        kind: 'run_command',
        command: 'pnpm vitest run',
        source: 'manifest',
        approved: false,
      }),
    ).toMatchObject({
      verdict: 'approval',
      rule: 'scope_approval',
    });
  });

  it('keeps L0 read-only', () => {
    expect(decide(policy, { kind: 'agent_write', role: 'analyst', autonomy: 'L0' })).toMatchObject({
      verdict: 'deny',
      rule: 'autonomy',
    });
  });

  it('finds the other ways to ship or skip CI', () => {
    for (const c of [
      'gh release create v1',
      'terraform apply',
      'vercel deploy --prod',
      'kubectl apply -f x.yaml',
    ])
      expect(decide(policy, cmd(c))).toMatchObject({ rule: 'deploy' });
    expect(decide(policy, cmd('git push -o ci.skip'))).toMatchObject({ rule: 'skip_ci' });
    expect(decide(policy, push('feat/x', 'chore: y\n\nskip-checks: true'))).toMatchObject({
      rule: 'skip_ci',
    });
  });
});

describe('diffFindings', () => {
  it('reserves gates, policy and CI to a person; secret files are hard findings', () => {
    const files = [
      { status: 'M', path: 'kit/workflows/feature.yaml' },
      { status: 'M', path: 'vitest.config.ts' },
      { status: 'M', path: '.radome/radome.yaml' },
      { status: 'A', path: '.env.example' },
      { status: 'A', path: 'certs/server.key' },
      { status: 'M', path: 'src/a.ts' },
      { status: 'D', path: 'tests/test_api.py' },
      { status: 'D', path: '.env' },
    ];
    expect(diffFindings(policy, files).map((f) => [f.rule, f.file, f.hard])).toEqual([
      ['disable_gates', 'kit/workflows/feature.yaml', false],
      ['disable_gates', 'vitest.config.ts', false],
      ['edit_policy_or_ci', '.radome/radome.yaml', false],
      ['unauthorized_secret_access', 'certs/server.key', true],
      ['delete_tests', 'tests/test_api.py', false],
    ]);
  });

  it('reads git diff --name-status -z, renames included', () => {
    expect(parseNameStatus('M\0src/a.ts\0R100\0old.test.ts\0new.test.ts\0D\0b.ts\0')).toEqual([
      { status: 'M', path: 'src/a.ts' },
      { status: 'R100', path: 'new.test.ts' },
      { status: 'D', path: 'b.ts' },
    ]);
  });
});
