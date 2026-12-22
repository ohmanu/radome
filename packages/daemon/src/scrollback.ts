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
 * Recent output of a terminal, for clients that reattach. Inline images are left out: they are
 * larger than the whole history, and cutting one leaves its base64 on screen as text. For the
 * same reason, old output is dropped up to a safe place, never inside an escape sequence.
 */
export class Scrollback {
  private text = '';
  /** An image (or the start of one) still arriving: whoever attaches now needs its beginning. */
  private open = '';
  private inImage = false;
  private readonly keep: number;

  constructor(keep: number) {
    this.keep = keep;
  }

  append(data: string): void {
    let rest = data;
    while (rest) {
      if (this.inImage) {
        const end = IMAGE_END.exec(rest);
        if (!end) {
          this.open = (this.open + rest).slice(0, this.keep);
          break;
        }
        this.inImage = false;
        this.open = '';
        rest = rest.slice(end.index + (end[0] === '\x1b' ? 0 : 1));
        continue;
      }
      rest = this.open + rest;
      this.open = '';
      const start = IMAGE.exec(rest);
      if (start) {
        this.text += rest.slice(0, start.index);
        this.open = start[0];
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
    return this.text + this.open;
  }

  private trim() {
    if (this.text.length <= this.keep) return;
    const kept = this.text.slice(-this.keep);
    const cut = SAFE_CUT.exec(kept);
    this.text = cut ? kept.slice(cut.index + cut[0].length) : kept;
  }
}
