import { estimateTokens } from './sections.ts';

export interface MapFile {
  path: string;
  kind: 'doc' | 'code' | 'config';
  /** H1 of a document, file name otherwise. */
  title: string;
  summary: string;
  /** Symbol names of a source file, documented ones first. */
  symbols: string[];
}

export interface MapInput {
  project: string;
  date: string;
  files: MapFile[];
  sections: number;
  corpusTokens: number;
  projectFacts: number;
}

export const MAP_BUDGET = 2000;

/** Areas: the first folder, or the first two when the first one holds several projects. */
export function areaOf(path: string, twoLevel: Set<string>): string {
  const seg = path.split('/');
  if (seg.length === 1) return '(raíz)';
  if (twoLevel.has(seg[0]!) && seg.length > 2) return `${seg[0]}/${seg[1]}`;
  return seg[0]!;
}

function twoLevelDirs(files: MapFile[]): Set<string> {
  const subdirs = new Map<string, Set<string>>();
  const count = new Map<string, number>();
  for (const f of files) {
    const seg = f.path.split('/');
    if (seg.length < 3) continue;
    const s = subdirs.get(seg[0]!) ?? new Set();
    s.add(seg[1]!);
    subdirs.set(seg[0]!, s);
    count.set(seg[0]!, (count.get(seg[0]!) ?? 0) + 1);
  }
  return new Set([...subdirs].filter(([d, s]) => s.size > 1 && (count.get(d) ?? 0) > 8).map(([d]) => d));
}

const rank = (f: MapFile) => (/(^|\/)readme\.md$/i.test(f.path) ? 0 : f.path.split('/').length);

interface Level {
  docs: number;
  summaries: boolean;
  symbols: number;
  code: number;
}
const LEVELS: Level[] = [
  { docs: 10, summaries: true, symbols: 8, code: 6 },
  { docs: 6, summaries: true, symbols: 5, code: 4 },
  { docs: 6, summaries: false, symbols: 4, code: 3 },
  { docs: 3, summaries: false, symbols: 0, code: 2 },
  { docs: 0, summaries: false, symbols: 0, code: 0 },
];

/**
 * The knowledge map (RF-M6-03): what exists and where, within ~2 k tokens. It is the only
 * memory an agent gets for free; everything else it asks for. Detail drops level by level
 * until it fits.
 */
export function buildMap(input: MapInput, budget = MAP_BUDGET): string {
  const two = twoLevelDirs(input.files);
  const areas = new Map<string, MapFile[]>();
  for (const f of input.files) {
    const a = areaOf(f.path, two);
    areas.set(a, [...(areas.get(a) ?? []), f]);
  }
  const ordered = [...areas].sort(([a], [b]) =>
    a === '(raíz)' ? -1 : b === '(raíz)' ? 1 : a.localeCompare(b),
  );
  const head = [
    `# Mapa de conocimiento · ${input.project}`,
    '',
    `Generado por RADOME (${input.date}): ${input.files.length} ficheros, ${input.sections} secciones, ~${Math.round(input.corpusTokens / 1000)} k tokens en total. Se regenera solo; no lo edites.`,
    '',
    'Busca antes de abrir ficheros enteros: `search` devuelve secciones con su coste en tokens, `read_section` lee solo la que necesitas, `related` da las enlazadas y vecinas, y `recall` los hechos que el equipo ha recordado.',
    ...(input.projectFacts
      ? [
          '',
          `Hay ${input.projectFacts} hechos aprobados en la memoria del proyecto: consúltalos con \`recall\`.`,
        ]
      : []),
  ];
  let text = '';
  for (const lv of LEVELS) {
    const lines = [...head];
    for (const [area, files] of ordered) {
      const docs = files
        .filter((f) => f.kind === 'doc')
        .sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
      const code = files.filter((f) => f.kind === 'code');
      const config = files.filter((f) => f.kind === 'config');
      const counts = [
        docs.length ? `${docs.length} docs` : '',
        code.length ? `${code.length} de código` : '',
        config.length ? `${config.length} de configuración` : '',
      ].filter(Boolean);
      lines.push('', `## ${area === '(raíz)' ? '(raíz)' : `${area}/`} · ${counts.join(', ')}`);
      const prefix = area === '(raíz)' ? '' : `${area}/`;
      for (const d of docs.slice(0, lv.docs)) {
        const rel = d.path.slice(prefix.length);
        const sum = lv.summaries && d.summary && d.summary !== d.title ? `: ${d.summary}` : '';
        lines.push(`- ${rel} — ${d.title}${sum}`);
      }
      if (docs.length > lv.docs && lv.docs) lines.push(`- … y ${docs.length - lv.docs} docs más`);
      if (code.length && lv.code) {
        const names = code
          .slice()
          .sort((a, b) => b.symbols.length - a.symbols.length)
          .slice(0, lv.code)
          .map((f) => {
            const syms = f.symbols.slice(0, lv.symbols).join(', ');
            return `${f.path.slice(prefix.length)}${syms ? ` (${syms})` : ''}`;
          });
        lines.push(
          `- código: ${names.join('; ')}${code.length > lv.code ? `; … ${code.length - lv.code} más` : ''}`,
        );
      }
    }
    text = `${lines.join('\n')}\n`;
    if (estimateTokens(text) <= budget) return text;
  }
  // Even the bare list of areas is too long: cut it.
  return `${text.slice(0, budget * 4 - 40).trimEnd()}\n\n(… mapa recortado: usa search)\n`;
}
