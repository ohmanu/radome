/* eslint-disable no-control-regex -- terminal escape sequences are made of control characters */

/** Start of an inline image: iTerm2's OSC 1337 (the splash's logo) or a sixel DCS. */
const IMAGE = /\x1b(?:\]1337;File=|P[\d;]*q)/;
/** A chunk may end halfway through that start. */
const HALF_START = /\x1b(?:\](?:1(?:3(?:3(?:7(?:;(?:F(?:i(?:l(?:e)?)?)?)?)?)?)?)?)?|P[\d;]*)?$/;
/** What ends an image. An ESC is left in place: it starts the terminator (ESC \) or something else. */
const IMAGE_END = /[\x07\x18\x1a\x1b]/;
/** Where the text can be cut without leaving half an escape sequence: before an ESC, after a line. */
const SAFE_CUT = /\n|(?=\x1b)/;
/**
 * The splash (splash/radome_splash.py) paints the cursor as paper before it clears the screen and
 * draws, and gives the cursor its shape back when it ends.
 */
const SPLASH_START = /\x1b\]12;#f4efe3(?:\x07|\x1b\\)/i;
const SPLASH_END = /\x1b\[0 q/;
/** Longer than either mark: what is kept of a chunk to find one split in two. */
const MARK = 32;
/** A splash that never ends (its process was killed) stops being kept here. It takes about 1.5 M. */
const SPLASH_MAX = 8_000_000;

/**
 * Recent output of a terminal, for clients that reattach. Inline images are left out: they are
 * larger than the whole history, and cutting one leaves its base64 on screen as text. For the
 * same reason, old output is dropped up to a safe place, never inside an escape sequence.
 *
 * The exception is the splash. While it plays it draws the logo once and then only the tile around
 * the eye, so whoever attaches meanwhile gets its images too, or would see the tile alone. Once it
 * ends, its logo alone stays in its place in the history, so a window opened again still shows it.
 */
export class Scrollback {
  private text = '';
  /** An image (or the start of one) still arriving: whoever attaches now needs its beginning. */
  private open = '';
  private inImage = false;
  /** The splash playing now: the history before it, and its output whole. */
  private splash: { before: string; output: string } | undefined;
  /** The logo of the last splash: its image, where it goes in `text` and where its splash starts. */
  private logo: { from: number; at: number; image: string; end: string } | undefined;
  /** The splash's image arriving now, whole. */
  private image = '';
  /** End of the last chunk, where a mark may have begun. */
  private tail = '';
  private readonly keep: number;

  constructor(keep: number) {
    this.keep = keep;
  }

  /** Is a splash on screen, still playing? */
  get playing(): boolean {
    return this.splash !== undefined;
  }

  /** Does the history bring the logo of a splash that ended? */
  get hasLogo(): boolean {
    return !this.splash && this.logo !== undefined;
  }

  /** The terminal changed size: images do not survive it. A splash still playing redraws itself. */
  resized(): void {
    if (!this.splash) this.logo = undefined;
  }

  append(data: string): void {
    let rest = data;
    while (rest) {
      const seen = this.tail + rest;
      const start = SPLASH_START.exec(seen);
      const end = this.splash && SPLASH_END.exec(seen);
      const mark = start && end ? (start.index < end.index ? start : end) : (start ?? end);
      // Up to the end of the mark, which is always in this chunk: an earlier one was found then.
      const cut = mark ? mark.index + mark[0].length - this.tail.length : rest.length;
      const part = rest.slice(0, cut);
      this.add(part);
      if (mark) {
        this.splash = mark === start ? { before: this.text, output: '' } : undefined;
        if (mark === start) this.logo = undefined;
      } else if (this.splash) {
        this.splash.output += part;
        if (this.splash.output.length > SPLASH_MAX) this.splash = this.logo = undefined;
      }
      this.tail = mark ? '' : seen.slice(-MARK);
      rest = rest.slice(cut);
    }
  }

  /** Adds to the history, without images. */
  private add(data: string): void {
    let rest = data;
    while (rest) {
      if (this.inImage) {
        const end = IMAGE_END.exec(rest);
        if (this.splash) this.image += end ? rest.slice(0, end.index) : rest;
        if (!end) {
          this.open = (this.open + rest).slice(0, this.keep);
          break;
        }
        this.inImage = false;
        this.open = '';
        // The logo is its largest image; drawn again at the end, the last one counts.
        if (this.splash && this.image.length >= (this.logo?.image.length ?? 0))
          this.logo = {
            from: this.splash.before.length,
            at: this.text.length,
            image: this.image,
            end: end[0] === '\x1b' ? '' : end[0], // the rest of an ESC \ stays in the text
          };
        this.image = '';
        rest = rest.slice(end.index + (end[0] === '\x1b' ? 0 : 1));
        continue;
      }
      rest = this.open + rest;
      this.open = '';
      const start = IMAGE.exec(rest);
      if (start) {
        this.text += rest.slice(0, start.index);
        this.open = start[0];
        this.image = this.splash ? start[0] : '';
        this.inImage = true;
        rest = rest.slice(start.index + start[0].length);
        continue;
      }
      const half = HALF_START.exec(rest)?.index ?? rest.length;
      this.text += rest.slice(0, half);
      this.open = rest.slice(half);
      break;
    }
    this.trim();
  }

  toString(): string {
    if (this.splash) return this.splash.before + this.splash.output;
    if (!this.logo) return this.text + this.open;
    const { at, image, end } = this.logo;
    return this.text.slice(0, at) + image + end + this.text.slice(at) + this.open;
  }

  private trim() {
    if (this.text.length <= this.keep) return;
    const kept = this.text.slice(-this.keep);
    const cut = SAFE_CUT.exec(kept);
    const before = this.text.length;
    this.text = cut ? kept.slice(cut.index + cut[0].length) : kept;
    if (!this.logo) return;
    // Without the start of its splash, which clears the screen and places it, it has no place.
    const gone = before - this.text.length;
    const { from, at } = this.logo;
    this.logo = gone > from ? undefined : { ...this.logo, from: from - gone, at: at - gone };
  }
}
