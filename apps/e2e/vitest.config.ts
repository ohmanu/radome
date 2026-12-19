import { defineProject } from 'vitest/config';

// Not in the root projects: real processes and a browser take a minute; `pnpm e2e` runs them.
export default defineProject({
  test: {
    name: 'e2e',
    include: ['src/**/*.e2e.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
