import type { Engine, Role } from '@radome/protocol';
import { SPOT_LABEL } from './activity.ts';
import {
  DRESS,
  ENGINES,
  ENGINE_FILL,
  FILL_LABEL,
  type Inks,
  type Pixels,
  ROLES,
  skinPixels,
} from './skins.ts';

/** The legend of the office in words (RF-M5-06 and accessibility): who wears what, what each piece of furniture means. */
export function legendLines(): string[] {
  return [
    'ROL → insignia',
    ...ROLES.map((r) => `  ${r.padEnd(17)} ${DRESS[r].insignia}`),
    '',
    'MOTOR → relleno de la chaqueta',
    ...ENGINES.map((e) => `  ${e.padEnd(17)} ${FILL_LABEL[ENGINE_FILL[e]]}`),
    '',
    'MUEBLES',
    ...(['memory', 'docs', 'plan', 'tests'] as const).map((s) => `  ${SPOT_LABEL[s]}`),
  ];
}

const hex = (c: string) => {
  const n = Number.parseInt(c.slice(1), 16);
  return `${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}`;
};

/**
 * A skin for a truecolour terminal: two pixels per character (upper half block), on paper so
 * the ink outline shows on dark terminals too.
 */
export function ansiSprite(px: Pixels, inks: Inks): string[] {
  const out: string[] = [];
  for (let y = 0; y < px.length; y += 2) {
    let line = '';
    for (let x = 0; x < px[y]!.length; x++) {
      const top = inks[px[y]![x] ?? 'paper'];
      const bottom = inks[px[y + 1]?.[x] ?? 'paper'];
      line += `\x1b[38;2;${hex(top)}m\x1b[48;2;${hex(bottom)}m▀`;
    }
    out.push(`${line}\x1b[0m`);
  }
  return out;
}

/** `rad agents --skins` in a terminal: every role × engine, with its legend. */
export function ansiGallery(
  inks: Inks,
  roles: readonly Role[] = ROLES,
  engines: readonly Engine[] = ENGINES,
): string[] {
  const head = engines.map((e) => `${e.toUpperCase()}`.padEnd(18)).join('');
  const lines = [`${''.padEnd(19)}${head}`];
  for (const r of roles) {
    const sprites = engines.map((e) => ansiSprite(skinPixels(r, e), inks));
    sprites[0]!.forEach((_, row) => {
      const name = row === 3 ? r : row === 4 ? DRESS[r].insignia : '';
      lines.push(`${name.padEnd(19).slice(0, 19)}${sprites.map((s) => `${s[row]}  `).join('')}`);
    });
  }
  return [
    ...lines,
    '',
    `Motor por el relleno de la chaqueta: ${engines.map((e) => `${e} ${FILL_LABEL[ENGINE_FILL[e]]}`).join(' · ')}.`,
  ];
}
