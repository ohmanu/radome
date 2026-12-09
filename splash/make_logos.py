"""Build the RADOME logo set from the master artwork (standard library only).

    py splash/make_logos.py

docs/logos/radome-logo.png (master: colour engraving on transparent, from the designer)
    -> docs/logos/radome-logo.png      cropped to the artwork with a small margin
    -> docs/logos/radome-logo-ink.png  pure ink: colour = ink #1B1B18, alpha = darkness,
                                       so the white head and tail become the surface they
                                       sit on, as on an e-ink screen

The terminal map (splash/radome_logo.bin) is built from the same master by
make_terminal_logo.py.
"""
import struct
import zlib
from pathlib import Path

LOGOS = Path(__file__).resolve().parents[1] / "docs" / "logos"
MASTER = LOGOS / "radome-logo.png"
INK = (27, 27, 24)
PAD = 16


def read_png_rgba(path):
    """Decode an 8-bit, non-interlaced PNG (grey, RGB, grey+alpha or RGBA) to RGBA bytes."""
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    pos, idat = 8, []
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
    out = bytearray(w * h * 4)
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
        o = y * w * 4
        if bpp == 4:
            out[o:o + w * 4] = line
        else:
            for x in range(w):
                s = line[x * bpp:(x + 1) * bpp]
                rgb = s[:3] if bpp >= 3 else bytes((s[0],)) * 3
                alpha = s[3] if bpp == 4 else s[1] if bpp == 2 else 255
                out[o + x * 4:o + x * 4 + 4] = bytes(rgb) + bytes((alpha,))
    return w, h, out


def write_png_rgba(path, w, h, rgba):
    rows = bytearray()
    stride = w * 4
    for y in range(h):
        rows.append(0)
        rows += rgba[y * stride:(y + 1) * stride]

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)

    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b""))


def crop(w, h, rgba, pad=PAD):
    xs0, ys0, xs1, ys1 = w, h, 0, 0
    for y in range(h):
        row = rgba[y * w * 4 + 3:(y + 1) * w * 4:4]
        if max(row) > 24:
            ys0, ys1 = min(ys0, y), y
            xs = [x for x, a in enumerate(row) if a > 24]
            xs0, xs1 = min(xs0, xs[0]), max(xs1, xs[-1])
    x0, y0 = max(0, xs0 - pad), max(0, ys0 - pad)
    x1, y1 = min(w, xs1 + pad + 1), min(h, ys1 + pad + 1)
    cw, ch = x1 - x0, y1 - y0
    out = bytearray(cw * ch * 4)
    for y in range(ch):
        s = ((y0 + y) * w + x0) * 4
        out[y * cw * 4:(y + 1) * cw * 4] = rgba[s:s + cw * 4]
    return cw, ch, out


def ink_version(w, h, rgba, paper=242, ink=30):
    out = bytearray(w * h * 4)
    for i in range(w * h):
        p = i * 4
        lum = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000
        a = (paper - lum) / (paper - ink)
        a = 0.0 if a < 0.06 else 1.0 if a > 0.94 else a
        out[p:p + 3] = bytes(INK)
        out[p + 3] = int(a * rgba[p + 3])
    return out


def main():
    w, h, px = read_png_rgba(MASTER)
    cw, ch, colour = crop(w, h, px)
    if (cw, ch) != (w, h):
        write_png_rgba(MASTER, cw, ch, colour)
    print(f"radome-logo.png      {cw}x{ch}")
    write_png_rgba(LOGOS / "radome-logo-ink.png", cw, ch, ink_version(cw, ch, colour))
    print(f"radome-logo-ink.png  {cw}x{ch}")


if __name__ == "__main__":
    main()
