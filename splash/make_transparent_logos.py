"""Make transparent versions of the RADOME logos (standard library only).

    py splash/make_transparent_logos.py

docs/logos/radome-app.png      -> docs/logos/radome-app-alpha.png
    The colour engraving keeps its own whites (head, tail, claws). Only the paper is
    removed: everything paper-coloured that touches the border, plus the enclosed paper
    of the letter counters (R, A, D, O). Edge pixels are un-blended from the paper so
    there is no white halo on cream or dark backgrounds.

docs/logos/radome-terminal.png -> docs/logos/radome-ink-alpha.png
    Pure ink: alpha = darkness, colour = ink #1B1B18. The white head and tail become the
    surface they sit on, as on an e-ink screen.

Both are cropped to the artwork with a small margin.
"""
import struct
import zlib
from collections import deque
from pathlib import Path

LOGOS = Path(__file__).resolve().parents[1] / "docs" / "logos"
INK = (27, 27, 24)
PAD = 16


def read_png_rgb(path):
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    pos, idat = 8, []
    while pos < len(data):
        n, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + n]
        if kind == b"IHDR":
            w, h, depth, ctype, _, _, inter = struct.unpack(">IIBBBBB", body)
            assert depth == 8 and inter == 0 and ctype in (2, 6)
            bpp = 3 if ctype == 2 else 4
        elif kind == b"IDAT":
            idat.append(body)
        elif kind == b"IEND":
            break
        pos += 12 + n
    raw = zlib.decompress(b"".join(idat))
    stride = w * bpp
    out = bytearray(w * h * 3)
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
        if bpp == 3:
            out[y * w * 3:(y + 1) * w * 3] = line
        else:
            o = y * w * 3
            for x in range(w):
                out[o + x * 3:o + x * 3 + 3] = line[x * 4:x * 4 + 3]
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


def paper_colour(w, h, px):
    border = [i for i in range(w)] + [(h - 1) * w + i for i in range(w)] + \
             [y * w for y in range(h)] + [y * w + w - 1 for y in range(h)]
    return tuple(sorted(px[i * 3 + c] for i in border)[len(border) // 2] for c in range(3))


def crop(w, h, rgba):
    xs0, ys0, xs1, ys1 = w, h, 0, 0
    for y in range(h):
        row = rgba[y * w * 4 + 3:(y + 1) * w * 4:4]
        if max(row) > 24:
            ys0, ys1 = min(ys0, y), y
            xs = [x for x, a in enumerate(row) if a > 24]
            xs0, xs1 = min(xs0, xs[0]), max(xs1, xs[-1])
    x0, y0 = max(0, xs0 - PAD), max(0, ys0 - PAD)
    x1, y1 = min(w, xs1 + PAD + 1), min(h, ys1 + PAD + 1)
    cw, ch = x1 - x0, y1 - y0
    out = bytearray(cw * ch * 4)
    for y in range(ch):
        s = ((y0 + y) * w + x0) * 4
        out[y * cw * 4:(y + 1) * cw * 4] = rgba[s:s + cw * 4]
    return cw, ch, out


def colour_logo():
    w, h, px = read_png_rgb(LOGOS / "radome-app.png")
    bg = paper_colour(w, h, px)
    n = w * h
    dist = bytearray(n)
    for i in range(n):
        o = i * 3
        dist[i] = min(255, max(abs(px[o] - bg[0]), abs(px[o + 1] - bg[1]), abs(px[o + 2] - bg[2])))

    clear = bytearray(n)                      # 1 = paper, becomes transparent
    # 1) paper connected to the border
    near = 22
    q = deque(i for i in list(range(w)) + list(range(n - w, n)) + list(range(0, n, w)) + list(range(w - 1, n, w))
              if dist[i] < near)
    for i in q:
        clear[i] = 1
    while q:
        i = q.popleft()
        x = i % w
        for j in (i - w, i + w, i - 1 if x else -1, i + 1 if x < w - 1 else -1):
            if 0 <= j < n and not clear[j] and dist[j] < near:
                clear[j] = 1
                q.append(j)
    # 2) enclosed paper (letter counters): large flat components very close to the paper
    seen = bytearray(clear)
    for s in range(n):
        if seen[s] or dist[s] >= 9:
            continue
        comp, q = [s], deque([s])
        seen[s] = 1
        while q:
            i = q.popleft()
            x = i % w
            for j in (i - w, i + w, i - 1 if x else -1, i + 1 if x < w - 1 else -1):
                if 0 <= j < n and not seen[j] and dist[j] < 9:
                    seen[j] = 1
                    q.append(j)
                    comp.append(j)
        if len(comp) > 600:
            for i in comp:
                clear[i] = 1

    # alpha: 0 on paper; edge pixels next to paper are un-blended from the paper colour
    rgba = bytearray(n * 4)
    for i in range(n):
        o, p = i * 3, i * 4
        if clear[i]:
            continue
        x = i % w
        edge = any(0 <= j < n and clear[j] for j in (i - w, i + w, i - 1 if x else -1, i + 1 if x < w - 1 else -1,
                                                     i - 2 * w, i + 2 * w, i - 2 if x > 1 else -1, i + 2 if x < w - 2 else -1))
        if edge:
            a = min(1.0, dist[i] / 70)
            if a < 0.04:
                continue
            for c in range(3):
                v = (px[o + c] - (1 - a) * bg[c]) / a
                rgba[p + c] = 0 if v < 0 else 255 if v > 255 else int(v)
            rgba[p + 3] = int(a * 255)
        else:
            rgba[p:p + 3] = px[o:o + 3]
            rgba[p + 3] = 255
    cw, ch, out = crop(w, h, rgba)
    write_png_rgba(LOGOS / "radome-app-alpha.png", cw, ch, out)
    print(f"radome-app-alpha.png  {cw}x{ch}  paper={bg}")


def ink_logo():
    w, h, px = read_png_rgb(LOGOS / "radome-terminal.png")
    bg = paper_colour(w, h, px)
    paper = sum(bg) / 3
    ink = 30
    rgba = bytearray(w * h * 4)
    for i in range(w * h):
        o, p = i * 3, i * 4
        lum = (px[o] * 299 + px[o + 1] * 587 + px[o + 2] * 114) / 1000
        a = (paper - lum) / (paper - ink)
        a = 0.0 if a < 0.06 else 1.0 if a > 0.94 else a
        rgba[p:p + 3] = bytes(INK)
        rgba[p + 3] = int(a * 255)
    cw, ch, out = crop(w, h, rgba)
    write_png_rgba(LOGOS / "radome-ink-alpha.png", cw, ch, out)
    print(f"radome-ink-alpha.png  {cw}x{ch}  paper={bg}")


if __name__ == "__main__":
    colour_logo()
    ink_logo()
