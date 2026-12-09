import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/cli', 'apps/desktop'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/cli/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/cli.ts', '**/main.ts', '**/export-schemas.ts'],
      thresholds: {
        'packages/core/src/**': { lines: 90, branches: 90, functions: 90, statements: 90 },
      },
    },
  },
});
