"""Build the splash images from docs/logos/radome-logo-ink.png (the master logo in ink).

    py splash/make_terminal_logo.py

The splash starts instantly with the standard library only, so the PNG is decoded once here:

  * splash/radome_logo_term.png: the whole splash in one picture: the logo at the master's
    full resolution, laid on the splash paper in the 16 tones of an e-ink panel (ink to
    paper, Floyd-Steinberg dithering), with the motto and the checks below it
    (splash/radome_text.png). RADOME's terminals show it as an inline image (OSC 1337);
    being one image, the terminal can drop it whole when it is resized.
  * splash/radome_eye.bin: the pixels around the eagle's eye, for the glow animation, as
    b"RDE1", region x, y, width, height, eye x, eye y (u16 each), zlib(RGB bytes).
  * apps/desktop/public/radome-splash.png: a copy for the GUI's static splash.

splash/radome_text.png is the motto and the checks in IBM Plex Mono (the terminal's font),
grey on paper, 1248 x 126: a blank line, the motto in graphite, the checks in ink, each line
42 px high. It was drawn once in a browser canvas, since Python has no font rasteriser here.
"""
import shutil
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_logos import crop, on_paper, read_png_rgba, write_png_rgba  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "docs" / "logos" / "radome-logo-ink.png"
HERE = Path(__file__).resolve().parent
TEXT = HERE / "radome_text.png"
IMG = HERE / "radome_logo_term.png"
EYE = HERE / "radome_eye.bin"
WEB = ROOT / "apps" / "desktop" / "public" / "radome-splash.png"
INK, PAPER = (27, 27, 24), (244, 239, 227)    # radome_splash.INK_RGB / PAPER_RGB
LEVELS = 16                                   # grey levels of an e-ink panel
EYE_XY = (789, 631)                           # centre of the eye in radome_logo_term.png
EYE_REGION = 320                              # side of the square kept around it


def eink(w, h, rgb):
    """RGB in LEVELS tones from the splash's ink to its paper, with error diffusion."""
    lo, hi = sum(INK) / 3, sum(PAPER) / 3
    tones = [bytes(round(i + (p - i) * q / (LEVELS - 1)) for i, p in zip(INK, PAPER)) for q in range(LEVELS)]
    v = [((rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2]) / 3 - lo) / (hi - lo) * (LEVELS - 1) for i in range(w * h)]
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


def text_strip():
    """radome_text.png (grey) in the splash's tones: the grey of paper is the paper, of ink the ink."""
    w, h, px = read_png_rgba(TEXT)
    lo, hi = sum(INK) / 3, sum(PAPER) / 3
    out = bytearray(w * h * 3)
    for i in range(w * h):
        q = round(min(1.0, max(0.0, (px[i * 4] - lo) / (hi - lo))) * (LEVELS - 1)) / (LEVELS - 1)
        out[i * 3:i * 3 + 3] = bytes(round(a + (b - a) * q) for a, b in zip(INK, PAPER))
    return w, h, out


def main():
    w, h, px = read_png_rgba(SRC)
    cw, ch, art = crop(w, h, px, pad=12)
    rgb = eink(cw, ch, on_paper(cw, ch, art, PAPER))
    tw, th, text = text_strip()
    assert tw == cw, f"{TEXT.name} is {tw} px wide, the logo {cw}"
    write_png_rgba(IMG, cw, ch + th, rgb + text, channels=3)
    print(f"{IMG.name}: {cw}x{ch + th}, {LEVELS} tones, {IMG.stat().st_size // 1024} KB")
    ex, ey = EYE_XY
    x0, y0 = max(0, ex - EYE_REGION // 2), max(0, ey - EYE_REGION // 2)
    rw, rh = min(EYE_REGION, cw - x0), min(EYE_REGION, ch - y0)
    region = b"".join(rgb[((y0 + y) * cw + x0) * 3:((y0 + y) * cw + x0 + rw) * 3] for y in range(rh))
    EYE.write_bytes(b"RDE1" + struct.pack(">6H", x0, y0, rw, rh, ex, ey) + zlib.compress(region, 9))
    print(f"{EYE.name}: {rw}x{rh} around ({ex}, {ey}), {EYE.stat().st_size // 1024} KB")
    shutil.copyfile(IMG, WEB)
    print(f"{WEB.name}: copy for the GUI")


if __name__ == "__main__":
    sys.exit(main())
