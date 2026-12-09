"""Build the terminal splash logos, e-ink style, from the master logo.

    py splash/make_terminal_logo.py

The source is docs/logos/radome-logo-ink.png (the master as pure ink, see make_logos.py)
laid on the splash paper, so the splash shows ink on paper, never colour. The splash must
start instantly with the standard library only, so the PNG is decoded and resized once here:

  * splash/radome_logo.bin: MAX_W pixels wide, as b"RDL2", width (u16), height (u16),
    zlib(RGB bytes): the tones between ink and paper. Half blocks and braille are drawn from
    it in any terminal.
  * splash/radome_logo_term.png: the same crop at the master's full resolution, in the 16
    tones of an e-ink panel, from the splash's ink to its paper (Floyd-Steinberg dithering). RADOME's own terminals (xterm.js with the image addon) show it as an
    inline image (OSC 1337), at the screen's real resolution.
"""
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_logos import crop, on_paper, read_png_rgba, resize, write_png_rgba  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "docs" / "logos" / "radome-logo-ink.png"
HERE = Path(__file__).resolve().parent
OUT = HERE / "radome_logo.bin"
IMG = HERE / "radome_logo_term.png"
INK, PAPER = (27, 27, 24), (244, 239, 227)    # radome_splash.INK_RGB / PAPER_RGB
MAX_W = 480
LEVELS = 16                                   # grey levels of an e-ink panel


def eink(w, h, rgb):
    """RGB in LEVELS tones from the splash's ink to its paper, with error diffusion."""
    lo = sum(INK) / 3
    hi = sum(PAPER) / 3
    v = [((rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2]) / 3 - lo) / (hi - lo) * (LEVELS - 1) for i in range(w * h)]
    tones = [bytes(round(i + (p - i) * q / (LEVELS - 1)) for i, p in zip(INK, PAPER)) for q in range(LEVELS)]
    out = bytearray(w * h * 3)
    for y in range(h):
        for x in range(w):
            i = y * w + x
            old = min(LEVELS - 1.0, max(0.0, v[i]))
            q = round(old)
            out[i * 3:i * 3 + 3] = tones[q]
            e = old - q
            if x + 1 < w:
                v[i + 1] += e * 7 / 16
            if y + 1 < h:
                if x:
                    v[i + w - 1] += e * 3 / 16
                v[i + w] += e * 5 / 16
                if x + 1 < w:
                    v[i + w + 1] += e / 16
    return out


def main():
    w, h, px = read_png_rgba(SRC)
    cw, ch, art = crop(w, h, px, pad=12)
    ow, oh = MAX_W, round(ch * MAX_W / cw)
    rgb = on_paper(ow, oh, resize(cw, ch, art, ow, oh), PAPER)
    OUT.write_bytes(b"RDL2" + struct.pack(">HH", ow, oh) + zlib.compress(bytes(rgb), 9))
    print(f"{OUT.name}: {ow}x{oh}, {OUT.stat().st_size // 1024} KB")
    full = on_paper(cw, ch, art, PAPER)
    write_png_rgba(IMG, cw, ch, eink(cw, ch, full), channels=3)
    print(f"{IMG.name}: {cw}x{ch}, {LEVELS} greys, {IMG.stat().st_size // 1024} KB")


if __name__ == "__main__":
    sys.exit(main())
