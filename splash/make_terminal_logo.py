"""Convert docs/logos/radome-logo.png (the master logo) into splash/radome_logo.bin for the terminal splash.

    py splash/make_terminal_logo.py

The splash must start instantly with the standard library only, so the PNG is decoded
once here (pure Python: zlib + PNG filters), composited on paper, cropped to the artwork, reduced to greyscale
at up to MAX_W pixels wide and stored as: b"RDL1", width (u16), height (u16), zlib(grey
bytes, 0 = ink ... 255 = paper).
"""
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_logos import read_png_rgba  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "docs" / "logos" / "radome-logo.png"
OUT = Path(__file__).resolve().parent / "radome_logo.bin"
MAX_W = 640


def read_grey(path):
    """Master logo composited on white paper, as greyscale (0 = ink ... 255 = paper)."""
    w, h, px = read_png_rgba(path)
    grey = bytearray(w * h)
    for i in range(w * h):
        p = i * 4
        a = px[p + 3]
        lum = (px[p] * 299 + px[p + 1] * 587 + px[p + 2] * 114) // 1000
        grey[i] = (lum * a + 255 * (255 - a)) // 255
    return w, h, grey


def main():
    w, h, g = read_grey(SRC)
    paper = sorted(g[::97])[len(g[::97]) * 9 // 10]          # background level
    ink = sorted(g[::97])[len(g[::97]) // 50]                # darkest ink level
    thr = (paper + ink) // 2
    xs = [x for x in range(w) if any(g[y * w + x] < thr for y in range(0, h, 3))]
    ys = [y for y in range(h) if any(g[y * w + x] < thr for x in range(0, w, 3))]
    pad = 12
    x0, x1 = max(0, xs[0] - pad), min(w, xs[-1] + pad + 1)
    y0, y1 = max(0, ys[0] - pad), min(h, ys[-1] + pad + 1)
    cw, ch = x1 - x0, y1 - y0
    k = max(1.0, cw / MAX_W)
    ow, oh = int(cw / k), int(ch / k)
    out = bytearray(ow * oh)
    for oy in range(oh):
        sy0, sy1 = y0 + int(oy * k), y0 + max(int(oy * k) + 1, int((oy + 1) * k))
        for ox in range(ow):
            sx0, sx1 = x0 + int(ox * k), x0 + max(int(ox * k) + 1, int((ox + 1) * k))
            s = n = 0
            for yy in range(sy0, sy1):
                base = yy * w
                for xx in range(sx0, sx1):
                    s += g[base + xx]
                    n += 1
            v = (s / n - ink) / max(1, paper - ink)               # normalise: ink 0, paper 1
            out[oy * ow + ox] = max(0, min(255, int(v * 255 + 0.5)))
    OUT.write_bytes(b"RDL1" + struct.pack(">HH", ow, oh) + zlib.compress(bytes(out), 9))
    print(f"{SRC.name}: {w}x{h} -> crop {cw}x{ch} -> {ow}x{oh}, ink={ink} paper={paper}, {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    sys.exit(main())
