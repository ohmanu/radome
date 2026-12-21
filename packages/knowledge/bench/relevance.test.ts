import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Knowledge } from '../src/knowledge.ts';
import { benchRelevance, grid, harvest, manualCases } from './relevance.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'radome-rel-'));
  dirs.push(root);
  mkdirSync(join(root, 'docs'));
  writeFileSync(
    join(root, 'docs', 'a.md'),
    '# Arranque\n\nCómo arranca el daemon y su token.\n\n## Puerto\n\nEl puerto 47400.\n',
  );
  writeFileSync(join(root, 'docs', 'b.md'), '# Paleta\n\nLa paleta abre pestañas.\n');
  return root;
}

describe('relevancia de la memoria', () => {
  it('saca los casos de las búsquedas de agentes seguidas de lo que leyeron', () => {
    const root = project();
    const k = new Knowledge({ root, git: () => undefined });
    const log = (tool: 'search' | 'read_section', query: string, agentRunId?: string) =>
      k.logQuery({ tool, query, hits: 1, tokens: 1, ms: 1, agentRunId });
    log('search', 'puerto del daemon', 'analyst-1');
    log('read_section', 'docs/a.md#puerto', 'analyst-1');
    log('read_section', 'docs/a.md#arranque', 'analyst-1');
    log('search', 'sin lectura', 'analyst-1');
    log('search', 'de una persona');
    log('read_section', 'docs/b.md#paleta');
    log('search', 'paleta', 'worker-2');
    log('read_section', 'docs/b.md#paleta', 'worker-2');
    k.close();
    expect(harvest(join(root, '.radome', 'memory', 'index.db'))).toEqual([
      { query: 'puerto del daemon', relevant: ['docs/a.md#puerto', 'docs/a.md#arranque'], source: 'agents' },
      { query: 'paleta', relevant: ['docs/b.md#paleta'], source: 'agents' },
    ]);
    expect(harvest(join(root, 'no-existe.db'))).toEqual([]);
  });

  it('mide recall@5 y MRR, y un fichero entero vale por cualquiera de sus secciones', async () => {
    const root = project();
    const [r] = await benchRelevance(root, [
      { query: 'puerto', relevant: ['docs/a.md#puerto'], source: 'manual' },
      { query: 'paleta pestañas', relevant: ['docs/b.md'], source: 'manual' },
      { query: 'nada que ver', relevant: ['docs/c.md'], source: 'manual' },
    ]);
    expect(r).toMatchObject({ cases: 3, recallAt5: 0.667, mrr: 0.667 });
    expect(r!.misses.map((m) => m.query)).toEqual(['nada que ver']);
  });

  it('los casos a mano y la rejilla de pesos están bien formados', () => {
    const cases = manualCases();
    expect(cases.length).toBeGreaterThanOrEqual(15);
    expect(cases.every((c) => c.query && c.relevant.length && c.source === 'manual')).toBe(true);
    expect(grid()).toHaveLength(36);
  });
});
