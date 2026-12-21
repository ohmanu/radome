import { ACTIONS } from './args.ts';

export const RESOURCES = [
  'init',
  'doctor',
  'session',
  'status',
  'open',
  'config',
  'ask',
  'agents',
  'agent',
  'engine',
  'memory',
  'docs',
  'task',
  'branch',
  'analyze',
  'mr',
  'run',
  'flow',
  'skills',
  'compact',
  'reflect',
  'eval',
  'daemon',
  'splash',
  'completion',
  'help',
];
export const FLAGS: Record<string, string[]> = {
  init: ['--stack', '--engine', '--project', '--force'],
  session: ['--all', '--cwd', '--name'],
  ask: ['--engine', '--model', '--role', '--write', '--detach'],
  agent: ['--engine', '--model', '--all'],
  engine: ['--role', '--model'],
  agents: ['--graphic', '--cute', '--skins'],
  memory: ['--limit', '--scope', '--kind', '--evidence', '--force'],
  task: [
    '--label',
    '--milestone',
    '--assignee',
    '--state',
    '--source',
    '--search',
    '--limit',
    '--type',
    '--body',
  ],
  branch: ['--all', '--limit', '--base', '--here', '--no-session'],
  analyze: ['--architect', '--engine', '--model', '--detach'],
  mr: ['--base', '--title', '--ready', '--yes', '--engine', '--model', '--publish', '--detach'],
  open: ['terminal', 'agents', 'tasks', 'git', 'mr', 'docs', 'memory', '--session', '--title'],
  flow: ['--workflow', '--alt', '--gate', '--note', '--all'],
  skills: ['--name', '--ref', '--path', '--include', '--force'],
  reflect: ['--days', '--min', '--apply'],
  eval: ['--skill', '--case', '--candidate', '--engine', '--model', '--models', '--timeout', '--detach'],
  splash: ['--static'],
  doctor: ['--export'],
};
export const GLOBAL = ['--json', '--help', '--version'];

/** PowerShell argument completer for `rad` (Windows only, RNF-08). */
export function completionScript(): string {
  const actions = Object.entries(ACTIONS)
    .map(([r, a]) => `    '${r}' = @(${a.map((x) => `'${x}'`).join(', ')})`)
    .join('\n');
  const flags = Object.entries(FLAGS)
    .map(([r, f]) => `    '${r}' = @(${f.map((x) => `'${x}'`).join(', ')})`)
    .join('\n');
  return `# rad · autocompletado para PowerShell. Instálalo con:
#   rad completion powershell | Out-String | Invoke-Expression
# o añade esa línea a tu $PROFILE.
Register-ArgumentCompleter -Native -CommandName rad -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $resources = @(${RESOURCES.map((r) => `'${r}'`).join(', ')})
  $actions = @{
${actions}
  }
  $flags = @{
${flags}
  }
  $global = @(${GLOBAL.map((g) => `'${g}'`).join(', ')})
  $words = @($commandAst.CommandElements | Select-Object -Skip 1 | ForEach-Object { $_.ToString() })
  if ($wordToComplete) { $words = @($words | Select-Object -SkipLast 1) }
  $positional = @($words | Where-Object { -not $_.StartsWith('-') })
  if ($positional.Count -eq 0) { $candidates = $resources + $global }
  elseif ($positional.Count -eq 1 -and $actions.ContainsKey($positional[0])) { $candidates = $actions[$positional[0]] + $global }
  else { $candidates = @($flags[$positional[0]]) + $global }
  $candidates | Where-Object { $_ -and $_ -like "$wordToComplete*" } | ForEach-Object {
    [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
  }
}`;
}
