import { describe, expect, it } from 'vitest';
import { Scrollback } from './scrollback.ts';

const image = (n: number, end = '\x07') => `\x1b]1337;File=inline=1;size=${n}:${'QUJD'.repeat(n)}${end}`;

const after = (chunks: string[], keep = 1000) => {
  const s = new Scrollback(keep);
  for (const c of chunks) s.append(c);
  return s.toString();
};

describe('Scrollback', () => {
  it('leaves inline images out, however large, and keeps the text around them', () => {
    expect(after([`antes ${image(5000)}después`])).toBe('antes después');
    expect(after([`a${image(3)}b${image(3)}c`])).toBe('abc');
    expect(after(['a\x1bP0;1;q#0;2;0;0;0~~\x1b\\b'])).toBe('a\x1b\\b');
    expect(after([`a${image(3, '\x1b\\')}b`])).toBe('a\x1b\\b');
  });

  it('gives the same wherever the output is split', () => {
    const out = `PS C:\\> \x1b[32mok\x1b[0m\r\n${image(4)}\x1b]0;título\x07fin \x1bP1;q~\x1b\\.`;
    const whole = after([out]);
    expect(whole).not.toContain('QUJD');
    for (let i = 1; i < out.length; i++) expect(after([out.slice(0, i), out.slice(i)])).toBe(whole);
    expect(after([...out])).toBe(whole);
  });

  it('gives the beginning of an image still arriving, so its rest is not read as text', () => {
    expect(after(['a', '\x1b]1337;File=inline=1:QUJD'])).toBe('a\x1b]1337;File=inline=1:QUJD');
    expect(after(['a', '\x1b]13'])).toBe('a\x1b]13');
    const huge = after(['a', image(5000, '')]);
    expect(huge.startsWith('a\x1b]1337;File=')).toBe(true);
    expect(huge.length).toBeLessThanOrEqual(1001);
  });

  it('drops old output up to a line or an escape sequence, never inside one', () => {
    expect(after(['primera línea\nsegunda\n'], 12)).toBe('segunda\n');
    expect(after(['x\x1b]0;un título largo\x07\x1b[32mverde'], 20)).toBe('\x1b[32mverde');
    expect(after(['abcdef'], 3)).toBe('def');
  });
});
