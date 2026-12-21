import { describe, expect, it } from 'vitest';
import { benchMemory } from './memory.ts';

/**
 * RNF-02 en cada `pnpm check`: 10 000 secciones, búsqueda p95 < 150 ms y reindexado incremental
 * < 2 s por fichero. Hoy da ~17 ms y ~25 ms: el margen es amplio para no fallar por carga de la
 * máquina, y un cambio que multiplique el coste lo detecta. Los vectores reales se miden a mano
 * con `node packages/knowledge/bench/memory.ts --model`.
 */
describe('RNF-02: memoria a escala', () => {
  it('busca en 10 000 secciones con p95 < 150 ms y reindexa un fichero en < 2 s', async () => {
    const r = await benchMemory({ sections: 10_000 });
    expect(r.sections).toBeGreaterThanOrEqual(10_000);
    expect(r.search.p95).toBeLessThan(150);
    expect(r.updateMs.max).toBeLessThan(2000);
  }, 120_000);

  it('en un repositorio de 5 000 ficheros, la mitad código, sigue dentro', async () => {
    const r = await benchMemory({ files: 5000, sections: 10_000 });
    expect(r.files).toBe(5000);
    expect(r.sections).toBeGreaterThanOrEqual(10_000);
    expect(r.search.p95).toBeLessThan(150);
    expect(r.updateMs.max).toBeLessThan(2000);
  }, 180_000);
});
