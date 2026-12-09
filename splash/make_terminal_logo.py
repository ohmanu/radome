"""Convert docs/logos/radome-terminal.png into splash/radome_logo.bin for the terminal splash.

    py splash/make_terminal_logo.py

The splash must start instantly with the standard library only, so the PNG is decoded
once here (pure Python: zlib + PNG filters), cropped to the artwork, reduced to greyscale
at up to MAX_W pixels wide and stored as: b"RDL1", width (u16), height (u16), zlib(grey
bytes, 0 = ink ... 255 = paper).
"""
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "docs" / "logos" / "radome-terminal.png"
OUT = Path(__file__).resolve().parent / "radome_logo.bin"
MAX_W = 640


def read_png(path):
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    pos, idat, w = 8, [], None
    while pos < len(data):
        n, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + n]
        if kind == b"IHDR":
            w, h, depth, ctype, _, _, inter = struct.unpack(">IIBBBBB", body)
            assert depth == 8 and inter == 0 and ctype in (0, 2, 4, 6), "unsupported PNG format"
            bpp = {0: 1, 2: 3, 4: 2, 6: 4}[ctype]
        elif kind == b"IDAT":
            idat.append(body)
        elif kind == b"IEND":
            break
        pos += 12 + n
    raw = zlib.decompress(b"".join(idat))
    stride = w * bpp
    grey = bytearray(w * h)
    prev = bytearray(stride)
    i = 0
    for y in range(h):
        f = raw[i]
        line = bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
        if f == 1:
            for x in range(bpp, stride):
                line[x] = (line[x] + line[x - bpp]) & 255
        elif f == 2:
            for x in range(stride):
                line[x] = (line[x] + prev[x]) & 255
        elif f == 3:
            for x in range(stride):
                a = line[x - bpp] if x >= bpp else 0
                line[x] = (line[x] + ((a + prev[x]) >> 1)) & 255
        elif f == 4:
            for x in range(stride):
                a = line[x - bpp] if x >= bpp else 0
                b = prev[x]
                c = prev[x - bpp] if x >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        prev = line
        row = y * w
        if bpp >= 3:
            for x in range(w):
                o = x * bpp
                grey[row + x] = (line[o] * 299 + line[o + 1] * 587 + line[o + 2] * 114) // 1000
        else:
            for x in range(w):
                grey[row + x] = line[x * bpp]
    return w, h, grey


def main():
    w, h, g = read_png(SRC)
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
