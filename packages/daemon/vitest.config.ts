import { defineProject } from 'vitest/config';
export default defineProject({
  test: {
    name: 'daemon',
    // Lanzan git y procesos de verdad: en el runner de Windows, sin caché, pasan de los 5 s.
    testTimeout: 30_000,
  },
});
