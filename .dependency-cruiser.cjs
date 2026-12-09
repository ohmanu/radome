/** Architecture rules (docs/analysis/02-analisis-tecnico.md §3). Run: pnpm arch */
const pkg = (name) => `^packages/${name}/`;
module.exports = {
  forbidden: [
    {
      name: 'protocol-is-a-leaf',
      comment: 'protocol only defines contracts: it depends on no other RADOME package.',
      severity: 'error',
      from: { path: pkg('protocol') },
      to: { path: '^packages/(?!protocol/)' },
    },
    {
      name: 'core-is-pure',
      comment: 'core holds pure domain logic: only protocol, and no Node IO modules.',
      severity: 'error',
      from: { path: pkg('core'), pathNot: '\.test\.ts$' },
      to: {
        path: '^packages/(?!(core|protocol)/)|^(fs|node:fs|child_process|node:child_process|net|node:net|http|node:http|os|node:os)$',
      },
    },
    {
      name: 'services-do-not-reach-daemon-or-clients',
      severity: 'error',
      from: { path: '^packages/(config|providers|git|knowledge)/' },
      to: { path: '^packages/daemon/|^apps/' },
    },
    {
      name: 'clients-only-talk-protocol',
      comment:
        'desktop and cli never import the daemon or services: they speak protocol over RPC. Tests may run an in-process daemon.',
      severity: 'error',
      from: { path: '^apps/', pathNot: '\.test\.tsx?$' },
      to: { path: '^packages/(?!protocol/)' },
    },
    {
      name: 'no-unresolvable',
      comment:
        'An import that does not resolve is usually a package used without declaring it (pnpm is strict).',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(node_modules|dist|coverage|src-tauri)' },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    preserveSymlinks: false,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'default'],
      extensions: ['.ts', '.tsx', '.js'],
    },
  },
};
