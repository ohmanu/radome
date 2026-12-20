import { describe, expect, it } from 'vitest';
import { renderMarkdown, slug } from './markdown.ts';

describe('renderMarkdown (RF-M7-01)', () => {
  it('renders GFM with anchors, an index and the frontmatter', async () => {
    const r = await renderMarkdown(
      [
        '---',
        'estado: aceptado',
        '---',
        '# Decisión',
        '',
        '## Por qué sí',
        '',
        '## Por qué sí',
        '',
        '| a | b |',
        '|---|---|',
        '| 1 | 2 |',
        '',
        '- [x] hecho',
        '',
        'Ver [ADR](0001-x.md#contexto) y ~~nada~~.',
      ].join('\n'),
    );
    expect(r.frontmatter).toEqual({ estado: 'aceptado' });
    expect(r.title).toBe('Decisión');
    expect(r.toc).toEqual([
      { depth: 1, text: 'Decisión', id: 'decisión' },
      { depth: 2, text: 'Por qué sí', id: 'por-qué-sí' },
      { depth: 2, text: 'Por qué sí', id: 'por-qué-sí-1' },
    ]);
    expect(r.html).toContain('<h2 id="por-qué-sí-1">');
    expect(r.html).toContain('<table>');
    expect(r.html).toContain('type="checkbox"');
    expect(r.html).toContain('<a href="0001-x.md#contexto">ADR</a>');
    expect(r.html).toContain('<del>nada</del>');
    expect(r.html).not.toContain('estado: aceptado');
  }, 20_000); // the first render loads Shiki and its grammars: slow on a busy machine

  it('turns GitHub callouts into boxes and leaves Mermaid to the client', async () => {
    const r = await renderMarkdown(
      '> [!WARNING]\n> Cuidado con **esto**.\n\n```mermaid\ngraph TD; A-->B\n```\n\n> cita',
    );
    expect(r.html).toContain('<div class="callout callout-warning">\n<p class="callout-title">AVISO</p>');
    expect(r.html).toContain('Cuidado con <strong>esto</strong>.');
    expect(r.html).toContain('<div class="mermaid">graph TD; A-->B</div>');
    expect(r.html).toContain('<blockquote>');
    expect(r.diagrams).toBe(1);
  });

  it('highlights code with Shiki, even in an unknown language', async () => {
    const r = await renderMarkdown('```ts\nconst a = 1;\n```\n\n```nadie\nx\n```');
    expect(r.html).toContain('class="shiki min-light"');
    expect(r.html).toMatch(/<span style="color:#[0-9A-Fa-f]{6}">const<\/span>/);
    expect(r.html).not.toContain('background-color');
    expect(r.html).toContain('>x</span>');
  });

  it('is data, not code: raw HTML and script links do not survive', async () => {
    const r = await renderMarkdown(
      '<script>alert(1)</script>\n\n<b onclick="x">b</b> [a](javascript:alert(1))',
    );
    expect(r.html).not.toMatch(/<script|onclick|javascript:/);
  });

  it('makes anchors like GitHub', () => {
    expect(slug(' F7 · Visor gráfico & docs ')).toBe('f7--visor-gráfico--docs');
  });
});
