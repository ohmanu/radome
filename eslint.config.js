import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Dependency rules from docs/analysis/02-analisis-tecnico.md §3, enforced in the editor.
// dependency-cruiser (.dependency-cruiser.cjs) enforces the same rules in CI.
export default tseslint.config(
  {
    ignores: [
      '.dependency-cruiser.cjs',
      'eslint.config.js',
      '**/dist/**',
      '**/coverage/**',
      '**/src-tauri/**',
      'docs/**',
      // Task worktrees are whole copies of the repository; each lints itself.
      '.radome/**',
      'kit/**',
      'splash/**',
      '**/*.config.*',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['apps/desktop/src/**', 'packages/ui/src/**'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['packages/**/src/**', 'apps/**/src/**'],
    plugins: { boundaries },
    settings: {
      'boundaries/elements': [
        { type: 'protocol', pattern: 'packages/protocol/*' },
        { type: 'core', pattern: 'packages/core/*' },
        { type: 'ui', pattern: 'packages/ui/*' },
        { type: 'service', pattern: 'packages/(config|providers|git|knowledge)/*', capture: ['name'] },
        { type: 'daemon', pattern: 'packages/daemon/*' },
        // radome-memory runs inside each engine's process and reaches radomed over RPC.
        { type: 'mcp', pattern: 'packages/mcp-memory/*' },
        { type: 'client', pattern: 'apps/*/*', capture: ['app'] },
      ],
      'import/resolver': { node: { extensions: ['.ts', '.tsx'] } },
    },
    rules: {
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            ['protocol', ['protocol']],
            ['core', ['protocol', 'core']],
            ['service', ['protocol', 'core', 'service']],
            ['daemon', ['protocol', 'core', 'service', 'daemon']],
            ['ui', ['protocol', 'ui']],
            ['client', ['protocol', 'ui', 'client']],
            ['mcp', ['protocol', 'mcp']],
          ].map(([from, to]) => ({
            from: { element: { type: from } },
            allow: to.map((t) => ({ to: { element: { type: t } } })),
          })),
        },
      ],
    },
  },
);
