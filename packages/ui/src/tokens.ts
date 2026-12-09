import type { Engine } from '@radome/protocol';

/**
 * Brand tokens (docs/brand/04-identidad-marca.md §3–§7). The CSS in eink.css mirrors them;
 * tokens.test.ts keeps both in step.
 */
export const COLORS = {
  paper: '#F4EFE3',
  paper2: '#EBE5D6',
  ash: '#D6CFBE',
  rule: '#B9B2A1',
  graphite: '#7A776E',
  ink: '#1B1B18',
  olive: '#4E5531',
  navy: '#1F2E4A',
  signal: '#A3271C',
} as const;
export type ColorToken = keyof typeof COLORS;

/** High contrast (RNF-11): pure paper and ink, darker inks, so every text pair reaches 7:1. */
export const HIGH_CONTRAST: Record<ColorToken, string> = {
  paper: '#FFFFFF',
  paper2: '#E9E9E9',
  ash: '#BDBDBD',
  rule: '#000000',
  graphite: '#333333',
  ink: '#000000',
  olive: '#2B3510',
  navy: '#0B1A3A',
  signal: '#9A0000',
};

export const THEMES = ['radome-eink', 'radome-eink-hc'] as const;
export type ThemeId = (typeof THEMES)[number];

export const palette = (theme: ThemeId): Record<ColorToken, string> =>
  theme === 'radome-eink-hc' ? HIGH_CONTRAST : COLORS;

/** Type scale (px) and motion: e-ink has no interpolation, only instant, partial and full refresh. */
export const TYPE_SCALE = [11, 12, 13, 14, 20, 40, 68] as const;
export const MOTION = { instant: 0, partial: 70, fullStep: 80, full: 400 } as const;

/** Engines are told apart by fill, never by colour or third-party logos (§3). */
export const ENGINE_FILL: Record<Engine, 'solid' | 'dither' | 'outline'> = {
  claude: 'solid',
  codex: 'dither',
  copilot: 'outline',
};
export const ENGINE_LABEL: Record<Engine, string> = { claude: 'CLAUDE', codex: 'CODEX', copilot: 'COPILOT' };

/** xterm.js theme: ink on paper, colour kept for meaning (olive OK, navy info, signal FAIL). */
export function terminalTheme(theme: ThemeId): Record<string, string> {
  const c = palette(theme);
  const hc = theme === 'radome-eink-hc';
  return {
    background: c.paper,
    foreground: c.ink,
    cursor: c.ink,
    cursorAccent: c.paper,
    selectionBackground: c.ink,
    selectionForeground: c.paper,
    black: c.ink,
    red: c.signal,
    green: c.olive,
    yellow: hc ? '#4A3D00' : '#6E5E28',
    blue: c.navy,
    magenta: hc ? '#3D1F30' : '#5C3F4F',
    cyan: hc ? '#1F3632' : '#3F5652',
    white: c.graphite,
    brightBlack: hc ? '#333333' : '#7A776E',
    brightRed: c.signal,
    brightGreen: c.olive,
    brightYellow: hc ? '#4A3D00' : '#6E5E28',
    brightBlue: c.navy,
    brightMagenta: hc ? '#3D1F30' : '#5C3F4F',
    brightCyan: hc ? '#1F3632' : '#3F5652',
    brightWhite: hc ? '#333333' : '#7A776E',
  };
}

/** WCAG contrast ratio between two #RRGGBB colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
