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

  describe('while the splash plays', () => {
    const start = '\x1b]12;#f4efe3\x07\x1b[6 q\x1b[2J';
    const logo = image(900);
    const tile = image(5);
    const whole = `PS> ${start}${logo}${tile}`;

    it('gives its images, so whoever attaches sees the logo and not only the tile of the eye', () => {
      const s = new Scrollback(1000);
      s.append(whole);
      expect(s.playing).toBe(true);
      expect(s.toString()).toBe(whole);
      s.append(`${tile}\x1b[0 qPS> `);
      expect(s.playing).toBe(false);
      expect(s.toString()).toBe(`PS> ${start}${logo}\x1b[0 qPS> `);
    });

    it('once it ends, gives its logo alone, as drawn the last time, until the size changes', () => {
      const s = new Scrollback(1000);
      expect(s.hasLogo).toBe(false);
      const last = image(900, '\x1b\\');
      s.append(`${whole}\x1b[2;2H${last}\x1b[9;1H`);
      expect(s.hasLogo).toBe(false);
      s.resized();
      s.append(`\x1b[0 qPS> ${image(2000)}`);
      expect(s.hasLogo).toBe(true);
      const text = (img: string) => `PS> ${start}\x1b[2;2H${img}\x1b[9;1H\x1b[0 qPS> `;
      expect(s.toString()).toBe(text(last));
      s.resized();
      expect(s.hasLogo).toBe(false);
      expect(s.toString()).toBe(text('\x1b\\'));
    });

    it('keeps the logo in its place while old output goes, and drops it with its splash', () => {
      const s = new Scrollback(60);
      s.append(`${'viejo\n'.repeat(5)}${start}\x1b[2;2H${logo}\x1b[0 q`);
      s.append('nuevo\n'.repeat(3));
      expect(s.toString()).toMatch(new RegExp(`^(viejo\n)*\x1b\\]12;`));
      expect(s.toString()).toContain(`\x1b[2;2H${logo}\x1b[0 q`);
      s.append('nuevo\n'.repeat(8));
      expect(s.hasLogo).toBe(false);
      expect(s.toString()).not.toContain('QUJD');
    });

    it('gives the same wherever the output is split', () => {
      const short = `PS> ${start}${image(4)}${tile}`;
      for (let i = 1; i < short.length; i++) expect(after([short.slice(0, i), short.slice(i)])).toBe(short);
      expect(after([...short])).toBe(short);
      const ended = `${short}\x1b[0 q.`;
      const kept = after([ended]);
      expect(kept).toBe(`PS> ${start}${tile}\x1b[0 q.`);
      for (let i = 1; i < ended.length; i++) expect(after([ended.slice(0, i), ended.slice(i)])).toBe(kept);
      expect(after([...ended])).toBe(kept);
    });

    it('starts over when the splash redraws itself at another size', () => {
      expect(after([whole, start, tile])).toBe(`PS> ${start}\x1b]12;#f4efe3\x07\x1b[6 q\x1b[2J${tile}`);
    });

    it('stops keeping one that never ends', () => {
      const s = new Scrollback(1000);
      s.append(start + image(1_000_000));
      expect(s.playing).toBe(true);
      s.append(image(1_100_000));
      expect(s.playing).toBe(false);
      expect(s.toString()).toBe(start);
    });
  });

  it('drops old output up to a line or an escape sequence, never inside one', () => {
    expect(after(['primera línea\nsegunda\n'], 12)).toBe('segunda\n');
    expect(after(['x\x1b]0;un título largo\x07\x1b[32mverde'], 20)).toBe('\x1b[32mverde');
    expect(after(['abcdef'], 3)).toBe('def');
  });
});
