/**
 * Policy enforcer (M3, kit/policy.yaml). Pure: the daemon asks before every privileged action and
 * looks at a branch's diff before it can be merged. A rule applies only while `policy.yaml` lists
 * it; a project without a policy gets every rule (ADR-0010).
 */
import type { Autonomy, PolicyFile } from '@radome/protocol';

/** RADOME never pushes or opens work on these (policy: push_protected_branch, RF-M4-09). */
export function isProtectedBranch(branch: string, defaultBranch: string): boolean {
  return (
    branch === defaultBranch ||
    /^(main|master|develop|development|trunk|production|prod|staging)$/.test(branch) ||
    /^(release|hotfix)\//.test(branch)
  );
}

/** Every prohibition RADOME knows how to enforce. */
export const PROHIBITIONS = [
  'production_access',
  'unauthorized_secret_access',
  'bypass_auth',
  'disable_gates',
  'edit_policy_or_ci',
  'skip_ci',
  'delete_tests',
  'merge_protected_branch',
  'push_protected_branch',
  'deploy',
] as const;

export type PolicyAction =
  /** Publish a branch; `messages` are the full messages of the commits it carries. */
  | { kind: 'push'; branch: string; defaultBranch: string; messages: readonly string[] }
  | { kind: 'merge'; branch: string }
  | { kind: 'deploy'; target: string }
  | { kind: 'production_access'; target: string }
  | { kind: 'mr_create'; confirmed: boolean }
  | { kind: 'mr_comment_publish'; confirmed: boolean }
  /** An agent that may edit files. */
  | { kind: 'agent_write'; role: string; autonomy: Autonomy }
  /** A command the verification runner runs: from the kit's stack profile or from a manifest. */
  | { kind: 'run_command'; command: string; source: 'stack' | 'manifest'; approved: boolean };

export type PolicyDecision =
  { verdict: 'allow' } | { verdict: 'deny' | 'approval'; rule: string; reason: string };

const ALLOW: PolicyDecision = { verdict: 'allow' };

/** Commit messages that ask CI not to run. */
const SKIP_CI = /\[(skip ci|ci skip|no ci|skip actions|actions skip)\]|^skip-checks:\s*true/im;

/** Subjects of commits whose message asks CI not to run. */
export function skipCiCommits(messages: readonly string[]): string[] {
  return messages.filter((message) => SKIP_CI.test(message)).map((message) => message.split(/\r?\n/)[0]!);
}

/** Commands that turn off checks, TLS or auth, skip CI or ship something. */
const COMMAND_RULES: readonly { rule: (typeof PROHIBITIONS)[number]; re: RegExp; why: string }[] = [
  {
    rule: 'disable_gates',
    re: /--no-verify\b|\bHUSKY=0\b|\bSKIP_GATES?\b/i,
    why: 'salta los hooks o los gates',
  },
  {
    rule: 'bypass_auth',
    re: /NODE_TLS_REJECT_UNAUTHORIZED=0|GIT_SSL_NO_VERIFY|sslVerify=false|--insecure\b|--no-check-certificate/i,
    why: 'desactiva la verificación TLS o la autenticación',
  },
  {
    rule: 'skip_ci',
    re: /-o\s*ci\.skip|--push-option[= ]ci\.skip|\[skip ci\]|\[ci skip\]/i,
    why: 'pide a CI que no se ejecute',
  },
  {
    rule: 'deploy',
    re: /\b(npm|pnpm|yarn|changeset)\s+publish\b|\bvercel\b.*--prod|\b(kubectl|helm)\s+(apply|install|upgrade)\b|\bterraform\s+apply\b|\b(fly|flyctl)\s+deploy\b|\bgh\s+release\s+create\b/i,
    why: 'publica o despliega',
  },
];

const active = (policy: PolicyFile | undefined, rule: string) => !policy || policy.prohibited.includes(rule);
const needsHuman = (policy: PolicyFile | undefined, what: string) =>
  !policy || policy.mandatory_human_approval.includes(what);

/** May RADOME do this? `approval` means only with the person's explicit yes. */
export function decide(policy: PolicyFile | undefined, a: PolicyAction): PolicyDecision {
  const deny = (rule: string, reason: string): PolicyDecision =>
    active(policy, rule) ? { verdict: 'deny', rule, reason } : ALLOW;
  switch (a.kind) {
    case 'push': {
      if (isProtectedBranch(a.branch, a.defaultBranch)) {
        const d = deny(
          'push_protected_branch',
          `${a.branch} es una rama protegida: RADOME no publica en ella`,
        );
        if (d.verdict !== 'allow') return d;
      }
      const skip = skipCiCommits(a.messages)[0];
      if (skip !== undefined) return deny('skip_ci', `el commit «${skip}» pide saltarse CI`);
      return ALLOW;
    }
    case 'merge':
      return deny('merge_protected_branch', `RADOME no fusiona ${a.branch}: lo hace una persona`);
    case 'deploy':
      return deny('deploy', `RADOME no despliega (${a.target})`);
    case 'production_access':
      return deny('production_access', `RADOME no accede a producción (${a.target})`);
    case 'mr_create':
    case 'mr_comment_publish':
      return !a.confirmed && needsHuman(policy, a.kind)
        ? {
            verdict: 'approval',
            rule: a.kind,
            reason:
              a.kind === 'mr_create'
                ? 'abrir la MR necesita tu aprobación'
                : 'publicar el comentario necesita tu aprobación',
          }
        : ALLOW;
    case 'agent_write':
      return a.autonomy === 'L0'
        ? {
            verdict: 'deny',
            rule: 'autonomy',
            reason: `la autonomía L0 es solo lectura: el ${a.role} no puede editar`,
          }
        : ALLOW;
    case 'run_command': {
      for (const r of COMMAND_RULES)
        if (r.re.test(a.command)) {
          const d = deny(r.rule, `«${a.command}» ${r.why}`);
          if (d.verdict !== 'allow') return d;
        }
      if (a.source === 'manifest' && !a.approved)
        return {
          verdict: 'approval',
          rule: 'scope_approval',
          reason: 'los comandos del manifiesto solo se ejecutan con el manifiesto aprobado',
        };
      return ALLOW;
    }
  }
}

// ---------------------------------------------------------------- the diff

export interface ChangedFile {
  /** git's name-status letter: A, M, D, R… */
  status: string;
  path: string;
}

export interface PolicyFinding {
  rule: string;
  file: string;
  detail: string;
  /** Hard findings are never fine; the rest need a person to approve the MR. */
  hard: boolean;
}

const POLICY_OR_CI = [
  /^kit\/policy\.ya?ml$/,
  /^\.radome\/radome\.ya?ml$/,
  /^\.github\/workflows\//,
  /^\.gitlab-ci\.ya?ml$/,
  /^(\.github\/|docs\/)?CODEOWNERS$/,
];
const GATE_FILES = [
  /^kit\/workflows\//,
  /^kit\/stacks\//,
  /(^|\/)vitest\.config\.[cm]?[jt]s$/,
  /(^|\/)\.dependency-cruiser\.[cm]?js$/,
  /(^|\/)eslint\.config\.[cm]?[jt]s$/,
  /^\.husky\//,
];
const TEST_FILE =
  /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.(py|go)$/;
const SECRET_FILE =
  /(^|\/)\.env(\.(?!example$|sample$|template$)[^/]+)?$|\.(pem|key|pfx|p12)$|(^|\/)id_(rsa|ed25519|ecdsa)$|(^|\/)credentials\.json$/;

/** What in a branch's diff the policy forbids an agent to do on its own. */
export function diffFindings(policy: PolicyFile | undefined, files: readonly ChangedFile[]): PolicyFinding[] {
  const out: PolicyFinding[] = [];
  const add = (rule: string, file: string, detail: string, hard = false) => {
    if (active(policy, rule)) out.push({ rule, file, detail, hard });
  };
  for (const f of files) {
    const p = f.path.replace(/\\/g, '/');
    const deleted = f.status.startsWith('D');
    if (POLICY_OR_CI.some((re) => re.test(p))) add('edit_policy_or_ci', p, 'cambia la política o CI');
    else if (GATE_FILES.some((re) => re.test(p)))
      add('disable_gates', p, 'cambia cómo se comprueban los gates');
    if (deleted && TEST_FILE.test(p)) add('delete_tests', p, 'borra un test');
    if (!deleted && SECRET_FILE.test(p))
      add('unauthorized_secret_access', p, 'añade un fichero de secretos', true);
  }
  return out;
}

/** `git diff --name-status -z` output → changed files (renames keep the new path). */
export function parseNameStatus(z: string): ChangedFile[] {
  const parts = z.split('\0').filter(Boolean);
  const out: ChangedFile[] = [];
  for (let i = 0; i < parts.length;) {
    const status = parts[i++]!;
    if (/^[RC]/.test(status)) {
      i++; // old path
      out.push({ status, path: parts[i++] ?? '' });
    } else out.push({ status, path: parts[i++] ?? '' });
  }
  return out;
}
