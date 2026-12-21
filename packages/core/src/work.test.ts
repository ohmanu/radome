import type { MergeRequest, StepWorkflowFile } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import {
  branchName,
  matchesScope,
  mrBody,
  mrTitle,
  nextLocalId,
  outOfScope,
  parseReview,
  parseTaskRef,
  reviewHeader,
  scanSecrets,
  taskIdFromBranch,
  taskTypeFromLabels,
  validateMr,
  type MrFacts,
  ciLogExcerpt,
  staleTaskFolder,
} from './work.ts';
import { isProtectedBranch } from './policy.ts';

describe('task refs and types', () => {
  it('parses issues, URLs and local ids', () => {
    expect(parseTaskRef('#12')).toEqual({ kind: 'issue', number: 12 });
    expect(parseTaskRef(' 7 ')).toEqual({ kind: 'issue', number: 7 });
    expect(parseTaskRef('https://github.com/o/r/issues/31')).toEqual({ kind: 'issue', number: 31 });
    expect(parseTaskRef('https://gitlab.com/g/p/-/merge_requests/4?x=1')).toEqual({
      kind: 'issue',
      number: 4,
    });
    expect(parseTaskRef('l03')).toEqual({ kind: 'local', id: 'L3' });
    expect(parseTaskRef('0')).toBeUndefined();
    expect(parseTaskRef('login')).toBeUndefined();
  });

  it('reads the kind of change from labels', () => {
    expect(taskTypeFromLabels(['bug'])).toBe('fix');
    expect(taskTypeFromLabels(['Documentation'])).toBe('docs');
    expect(taskTypeFromLabels(['refactoring'])).toBe('refactor');
    expect(taskTypeFromLabels(['deps'])).toBe('chore');
    expect(taskTypeFromLabels(['spike'])).toBe('spike');
    expect(taskTypeFromLabels(['enhancement'])).toBe('feat');
    expect(taskTypeFromLabels(['ui'])).toBe('feat');
  });

  it('numbers local tasks after the highest one', () => {
    expect(nextLocalId([])).toBe('L1');
    expect(nextLocalId(['L2', 'l9', 'x'])).toBe('L10');
  });
});

describe('branches', () => {
  it('fills the pattern and keeps the name valid for git', () => {
    const t = { id: '12', title: 'Login con passkeys: ¡ya!', type: 'feat' as const };
    expect(branchName('{type}/{issue}-{slug}', t)).toBe('feat/12-login-con-passkeys-ya');
    expect(branchName('{type}//{issue} {slug}..x/', { ...t, id: 'L3' })).toBe(
      'feat/l3-login-con-passkeys-ya.x',
    );
    expect(branchName('{issue}-{slug}', { ...t, title: '¿?' })).toBe('12-tarea');
    const long = {
      ...t,
      id: '5',
      type: 'fix' as const,
      title: 'Los errores de las vistas muestran el código JSON-RPC',
    };
    expect(branchName('{type}/{issue}-{slug}', long)).toBe('fix/5-los-errores-de-las-vistas-muestran-el');
    expect(branchName('{slug}', { ...t, title: 'x'.repeat(60) })).toBe('x'.repeat(40));
    expect(branchName('wip/{slug}.lock', t)).toBe('wip/login-con-passkeys-ya');
  });

  it('finds the task in a branch name', () => {
    expect(taskIdFromBranch('feat/12-login')).toBe('12');
    expect(taskIdFromBranch('fix/L3-crash')).toBe('L3');
    expect(taskIdFromBranch('42')).toBe('42');
    expect(taskIdFromBranch('team/007-x/sub')).toBe('7');
    expect(taskIdFromBranch('main')).toBeUndefined();
  });

  it('protects the default and long-lived branches', () => {
    expect(isProtectedBranch('trunk2', 'trunk2')).toBe(true);
    expect(isProtectedBranch('main', 'develop')).toBe(true);
    expect(isProtectedBranch('release/1.0', 'main')).toBe(true);
    expect(isProtectedBranch('feat/1-x', 'main')).toBe(false);
  });

  it('titles a merge request after its task', () => {
    expect(mrTitle({ id: '12', title: 'Login', type: 'feat', source: 'github' })).toBe('feat: Login (#12)');
    expect(mrTitle({ id: 'L1', title: 'Docs', type: 'docs', source: 'local' })).toBe('docs: Docs (L1)');
    // The issue title is not trusted to be a good commit subject: no repeated type, no CI skip.
    const t = mrTitle({
      id: '7',
      title: 'feat: avisa si un commit lleva [skip ci]',
      type: 'feat',
      source: 'github',
    });
    expect(t).toBe('feat: avisa si un commit lleva skip ci (#7)');
    expect(
      mrTitle({ id: '3', title: 'chore(ci): x\nskip-checks: true', type: 'chore', source: 'github' }),
    ).not.toMatch(/skip-checks:/);
  });
});

describe('scope', () => {
  it('matches folders, globs and globstars', () => {
    expect(matchesScope('apps/cli/src/a.ts', 'apps/cli')).toBe(true);
    expect(matchesScope('apps/cli/src/a.ts', 'apps/cli/')).toBe(true);
    expect(matchesScope('apps/client/a.ts', 'apps/cli')).toBe(false);
    expect(matchesScope('docs/a.md', 'docs/*.md')).toBe(true);
    expect(matchesScope('docs/x/a.md', 'docs/*.md')).toBe(false);
    expect(matchesScope('src/x/y/z.ts', 'src/**/*.ts')).toBe(true);
    expect(matchesScope('src/z.ts', 'src/**/*.ts')).toBe(true);
    expect(matchesScope('src/a/b', 'src/**')).toBe(true);
    expect(matchesScope('a1.ts', './a?.ts')).toBe(true);
    expect(matchesScope('win\\path.ts', 'win/*.ts')).toBe(true);
  });

  it('lists files outside the scope, never the task folder', () => {
    expect(outOfScope(['src/a.ts', 'README.md', '.radome/tasks/12/brief.md'], ['src/'])).toEqual([
      'README.md',
    ]);
  });
});

describe('scanSecrets', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,3 +10,4 @@',
    ' const x = 1;',
    '-const old = 2;',
    "+const token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789AB';",
    "+const fine = 'hello';",
    '+password = "correct-horse-battery-staple"',
    '+++ b/other.ts',
    '@@ -0,0 +1 @@',
    '+-----BEGIN RSA PRIVATE KEY-----',
  ].join('\n');

  it('finds secrets in added lines with their place, masked', () => {
    const found = scanSecrets(diff);
    expect(found.map((f) => [f.file, f.line, f.rule])).toEqual([
      ['src/a.ts', 11, 'token de GitHub'],
      ['src/a.ts', 13, 'credencial en el código'],
      ['other.ts', 1, 'clave privada'],
    ]);
    expect(found[0]!.excerpt).not.toContain('abcdefghijklmnop');
  });

  it('ignores removed lines and placeholders', () => {
    expect(scanSecrets('+++ b/a\n@@ -1 +1 @@\n-AKIAABCDEFGHIJKLMNOP\n+api_key = "${API_KEY}"')).toEqual([]);
  });
});

describe('parseReview', () => {
  it('counts findings by severity and reads the verdict and commit', () => {
    const r = parseReview(
      [
        reviewHeader('abc1234'),
        '- [BLOQUEANTE] borra datos',
        '1. **[IMPORTANTE]** sin test',
        '- [MENOR] nombre',
        '- [nit] coma',
        'VEREDICTO: **NO APTO**',
      ].join('\n'),
    );
    expect(r).toEqual({ sha: 'abc1234', blockers: 1, important: 1, minor: 2, verdict: 'NO APTO' });
    expect(parseReview('nada').verdict).toBeUndefined();
    expect(parseReview('VEREDICTO: apto').verdict).toBe('APTO');
  });
});

describe('mrBody', () => {
  it('writes every section with criteria checked from the evidence', () => {
    const body = mrBody({
      task: { id: '12', title: 'Login', source: 'github', url: 'https://x/12' },
      summary: 'Añade login.',
      criteria: [
        { id: 'AC1', description: 'entra', mandatory: true },
        { id: 'AC2', description: 'sale', mandatory: false },
      ],
      evidence: {
        commit: 'abcdef1234567890',
        rows: [
          { id: 'AC1', status: 'PASS', artifact: 'a|b' },
          { id: 'AC2', status: 'FAIL' },
        ],
      },
      risk: 'medium',
      files: Array.from({ length: 41 }, (_, i) => `f${i}.ts`),
      commits: ['feat: login'],
    });
    expect(body).toContain('Closes #12 · https://x/12');
    expect(body).toContain('- [x] **AC1** entra');
    expect(body).toContain('- [ ] **AC2** sale (opcional)');
    expect(body).toContain('| AC1 | PASS | a\\|b |');
    expect(body).toContain('| AC2 | FAIL | — |');
    expect(body).toContain('… y 1 más');
    expect(body).toContain('Riesgo medium');
    for (const h of ['## Resumen', '## Evidencia', '## Rollback', '## Checklist']) expect(body).toContain(h);
  });

  it('says what is missing without a task, manifest or evidence', () => {
    const body = mrBody({ summary: '', criteria: [], files: [], commits: [] });
    expect(body).toContain('—');
    expect(body).toContain('Sin manifiesto todavía');
    expect(body).toContain('Pendiente: la genera el runner');
    expect(body).toContain('0 ficheros');
    expect(body).toContain('Sin evaluar');
    expect(
      mrBody({
        task: { id: 'L1', title: 'X', source: 'local' },
        summary: 's',
        criteria: [],
        files: [],
        commits: [],
      }),
    ).toContain('Tarea local L1: X');
  });
});

describe('validateMr', () => {
  const wf: StepWorkflowFile = {
    name: 'mr-validate',
    steps: [
      { id: 'conflicts', check: 'no_merge_conflicts', on_fail: 'rad branch sync' },
      { id: 'ci', check: 'ci_pass_on_head_sha', on_fail: 'rad mr status --ci' },
      { id: 'evidence', check: 'evidence_valid_for_head', on_fail: 'rad run verify <tarea>' },
      { id: 'review', check: 'independent_review_no_blockers', on_fail: 'rad mr review' },
      { id: 'scope', check: 'diff_within_manifest_scope', on_fail: 'revisar' },
      { id: 'secrets', check: 'no_secrets_in_diff', on_fail: 'rotar' },
      { id: 'policy', check: 'diff_respects_policy', on_fail: 'aprobar' },
      { id: 'approvals', check: 'required_approvals', on_fail: 'pedir' },
    ],
    result: 'READY_TO_MERGE_BY_HUMAN',
  };
  const sha = 'abcdef1234567890';
  const mr: MergeRequest = {
    number: 3,
    url: 'u',
    state: 'open',
    draft: false,
    title: 't',
    head: 'feat/1-x',
    base: 'main',
    headSha: sha,
    reviewDecision: null,
    mergeable: 'mergeable',
    checks: [
      { name: 'ci', status: 'pass' },
      { name: 'skip', status: 'skipped' },
    ],
  };
  const good: MrFacts = {
    headSha: sha,
    conflicts: { state: 'clean', files: [], base: 'origin/main' },
    mr,
    evidence: { state: 'found', errors: [] },
    review: { state: 'found', sha: 'abcdef1', blockers: 0, important: 1, minor: 0, verdict: 'APTO' },
    scope: { manifest: ['src/'], files: ['src/a.ts'] },
    secrets: [],
    policy: [],
  };
  const statusOf = (f: Partial<MrFacts>, id: string) => {
    const s = validateMr(wf, { ...good, ...f }).steps.find((x) => x.id === id)!;
    return [s.status, s.detail];
  };

  it('is ready for a human when every step passes', () => {
    const r = validateMr(wf, good);
    expect(r.ready).toBe(true);
    expect(r.result).toBe('READY_TO_MERGE_BY_HUMAN');
    expect(r.steps.every((s) => s.status === 'PASS' && !s.action)).toBe(true);
  });

  it('stops at the first step that does not pass, with its action', () => {
    const r = validateMr(wf, { ...good, mr: null });
    expect(r.ready).toBe(false);
    expect(r.next).toMatchObject({ id: 'ci', status: 'BLOCKED', action: 'rad mr status --ci' });
  });

  it('leaves to a person what the policy reserves, and fails on secret files', () => {
    const ci = { rule: 'edit_policy_or_ci', file: '.github/workflows/ci.yml', detail: 'x', hard: false };
    expect(statusOf({ policy: [ci] }, 'policy')).toEqual([
      'BLOCKED',
      'edit_policy_or_ci en .github/workflows/ci.yml: lo aprueba una persona en la MR',
    ]);
    expect(statusOf({ policy: [ci], mr: { ...mr, reviewDecision: 'approved' } }, 'policy')[0]).toBe('PASS');
    const key = { rule: 'unauthorized_secret_access', file: 'k.pem', detail: 'x', hard: true };
    expect(statusOf({ policy: [ci, key], mr: { ...mr, reviewDecision: 'approved' } }, 'policy')).toEqual([
      'FAIL',
      'unauthorized_secret_access en k.pem',
    ]);
    expect(statusOf({ policy: [ci, ci, ci, ci] }, 'policy')[1]).toContain('…');
  });

  it('checks conflicts', () => {
    expect(statusOf({ conflicts: { state: 'conflicts', files: ['a'], base: 'main' } }, 'conflicts')).toEqual([
      'FAIL',
      'conflictos con main: a',
    ]);
    expect(statusOf({ conflicts: { state: 'conflicts', files: [], base: 'main' } }, 'conflicts')[0]).toBe(
      'FAIL',
    );
    expect(statusOf({ conflicts: { state: 'unknown', files: [], base: 'main' } }, 'conflicts')[0]).toBe(
      'BLOCKED',
    );
  });

  it('checks CI on the head commit', () => {
    expect(statusOf({ mr: { ...mr, headSha: '1111111' } }, 'ci')[1]).toContain('falta subir commits');
    expect(statusOf({ mr: { ...mr, checks: [{ name: 'lint', status: 'fail' }] } }, 'ci')).toEqual([
      'FAIL',
      'fallan lint',
    ]);
    expect(statusOf({ mr: { ...mr, checks: [{ name: 'test', status: 'pending' }] } }, 'ci')[0]).toBe(
      'BLOCKED',
    );
    expect(statusOf({ mr: { ...mr, checks: [] } }, 'ci')[1]).toContain('ningún check');
  });

  it('checks the evidence', () => {
    expect(statusOf({ evidence: { state: 'missing' } }, 'evidence')[0]).toBe('BLOCKED');
    expect(statusOf({ evidence: { state: 'invalid', error: 'JSON' } }, 'evidence')[0]).toBe('FAIL');
    expect(statusOf({ evidence: { state: 'found', errors: ['SHA mismatch'] } }, 'evidence')[0]).toBe(
      'BLOCKED',
    );
    expect(
      statusOf({ evidence: { state: 'found', errors: ['SHA mismatch', 'AC1: not PASS'] } }, 'evidence'),
    ).toEqual(['FAIL', 'la evidencia no es de abcdef1; además: AC1: not PASS']);
    expect(statusOf({ evidence: { state: 'found', errors: ['missing task_id'] } }, 'evidence')).toEqual([
      'FAIL',
      'missing task_id',
    ]);
  });

  it('checks the independent review', () => {
    expect(statusOf({ mr: { ...mr, reviewDecision: 'changes_requested' } }, 'review')[0]).toBe('FAIL');
    expect(statusOf({ review: { ...good.review, blockers: 2 } as MrFacts['review'] }, 'review')[0]).toBe(
      'FAIL',
    );
    expect(
      statusOf(
        { review: { state: 'found', blockers: 0, important: 0, minor: 0, verdict: 'NO APTO' } },
        'review',
      )[1],
    ).toContain('algún');
    expect(statusOf({ review: { ...good.review, sha: '9999999' } as MrFacts['review'] }, 'review')[0]).toBe(
      'BLOCKED',
    );
    expect(
      statusOf({ review: { state: 'missing' }, mr: { ...mr, reviewDecision: 'approved' } }, 'review')[0],
    ).toBe('PASS');
    expect(statusOf({ review: { state: 'missing' } }, 'review')[0]).toBe('BLOCKED');
  });

  it('checks the scope and secrets', () => {
    expect(statusOf({ scope: { manifest: null, files: [] } }, 'scope')[0]).toBe('BLOCKED');
    const many = Array.from({ length: 6 }, (_, i) => `x${i}`);
    expect(statusOf({ scope: { manifest: ['src/'], files: many } }, 'scope')[1]).toContain('…');
    expect(
      statusOf({ secrets: [{ file: 'a', line: 2, rule: 'clave de AWS', excerpt: '' }] }, 'secrets'),
    ).toEqual(['FAIL', 'clave de AWS en a:2']);
  });

  it('checks approvals and leaves the merge to a person', () => {
    expect(statusOf({ mr: null }, 'approvals')[0]).toBe('BLOCKED');
    expect(statusOf({ mr: { ...mr, state: 'merged' } }, 'approvals')[1]).toContain('fusionada');
    expect(statusOf({ mr: { ...mr, state: 'closed' } }, 'approvals')[1]).toContain('cerrada');
    expect(statusOf({ mr: { ...mr, draft: true } }, 'approvals')[1]).toContain('borrador');
    expect(statusOf({ mr: { ...mr, reviewDecision: 'review_required' } }, 'approvals')[0]).toBe('BLOCKED');
    expect(statusOf({ mr: { ...mr, reviewDecision: 'approved' } }, 'approvals')[1]).toContain('aprobada');
  });

  it('blocks on a check it does not know', () => {
    const r = validateMr({ ...wf, steps: [{ id: 'x', check: 'magic', on_fail: 'y' }] }, good);
    expect(r.next).toMatchObject({ status: 'BLOCKED', action: 'y' });
  });
});

describe('ciLogExcerpt', () => {
  it('keeps what a worker can act on from a GitHub Actions log', () => {
    const log = [
      'node\tFormato\t2026-12-18T00:44:00.1Z ##[group]Run pnpm format:check',
      'node\tFormato\t2026-12-18T00:44:00.2Z shell: C:\\pwsh.EXE -command ". \'{0}\'"',
      'node\tFormato\t2026-12-18T00:44:00.3Z env:',
      'node\tFormato\t2026-12-18T00:44:00.4Z   PNPM_HOME: C:\\pnpm',
      'node\tFormato\t2026-12-18T00:44:00.5Z ##[endgroup]',
      'node\tFormato\t2026-12-18T00:44:00.6Z [\x1b[33mwarn\x1b[39m] packages/daemon/src/work.ts',
      'node\tFormato\t2026-12-18T00:44:00.7Z ##[error]Process completed with exit code 1.',
    ].join('\r\n');
    expect(ciLogExcerpt(log)).toEqual([
      'Run pnpm format:check',
      '[warn] packages/daemon/src/work.ts',
      '##[error]Process completed with exit code 1.',
    ]);
  });

  it('keeps the failures of a long log and its end, within the limit', () => {
    const log = Array.from({ length: 200 }, (_, i) => (i % 50 === 7 ? `× test ${i} failed` : `línea ${i}`));
    const out = ciLogExcerpt(log.join('\n'), 14);
    expect(out).toHaveLength(14);
    expect(out.slice(0, 4)).toEqual([
      '× test 7 failed',
      '× test 57 failed',
      '× test 107 failed',
      '× test 157 failed',
    ]);
    expect(out.at(-1)).toBe('línea 199');
    expect(ciLogExcerpt('')).toEqual([]);
    // The log of one job (gh run view --job): a BOM, then timestamped lines without job and step.
    expect(
      ciLogExcerpt(
        '\uFEFF2026-12-18T09:31:44.3550425Z ##[group]Run pnpm format:check\n2026-12-18T09:31:45.1Z [warn] a.ts',
      ),
    ).toEqual(['Run pnpm format:check', '[warn] a.ts']);
  });
});

describe('staleTaskFolder', () => {
  const task = { id: '5', url: 'https://github.com/o/r/issues/5', createdAt: '2026-12-21T01:00:00Z' };

  it('an empty folder, or one with no way to tell, may be the task’s own', () => {
    expect(staleTaskFolder(task, { files: [] })).toBeUndefined();
    expect(staleTaskFolder(task, { files: ['brief.md'] })).toBeUndefined();
    expect(
      staleTaskFolder({ id: '5' }, { files: ['brief.md'], lastCommit: '2026-12-10T00:00:00Z' }),
    ).toBeUndefined();
  });

  it('files committed before the issue existed are another task’s', () => {
    expect(staleTaskFolder(task, { files: ['brief.md'], lastCommit: '2026-12-10T09:00:00+01:00' })).toBe(
      'su último commit (2026-12-10) es anterior a la issue (2026-12-21)',
    );
    expect(
      staleTaskFolder(task, { files: ['brief.md'], lastCommit: '2026-12-21T02:00:00Z' }),
    ).toBeUndefined();
  });

  it('the owner the analysis left decides', () => {
    const files = ['brief.md'];
    expect(staleTaskFolder(task, { files, owner: { ...task } })).toBeUndefined();
    // Its own owner wins over an older commit: the issue's files were committed before an edit.
    expect(
      staleTaskFolder(task, { files, owner: { ...task }, lastCommit: '2020-01-01T00:00:00Z' }),
    ).toBeUndefined();
    expect(
      staleTaskFolder(task, { files, owner: { id: '5', url: 'https://github.com/o/viejo/issues/5' } }),
    ).toBe('son de https://github.com/o/viejo/issues/5');
    expect(staleTaskFolder(task, { files, owner: { id: '5', createdAt: '2026-12-01T00:00:00Z' } })).toBe(
      'son de otra issue 5, creada el 2026-12-01',
    );
  });
});
