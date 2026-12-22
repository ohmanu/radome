#!/usr/bin/env python3
"""RADOME splash: the eagle in ink on paper, the motto and the checks, and a glow that
pulses in the eagle's eye.

RADOME's terminals (xterm.js with the image addon, which radomed marks with RADOME=1) show
the splash as one inline image (iTerm2 protocol, OSC 1337) at the screen's resolution: the
logo with the motto and the checks drawn in. The glow redraws only a small tile around the
eye. Being images only, the window can drop the splash whole when the terminal is resized
(Terminal.tsx); while it plays, the splash redraws itself at the new size. Other terminals
get the motto in one line.

Images: splash/radome_logo_term.png and splash/radome_eye.bin, built by
`py splash/make_terminal_logo.py`. Standard library only. Any key skips the animation.

    python radome_splash.py [--static] [--cell-ratio R]
"""
from __future__ import annotations

import argparse
import base64
import math
import os
import shutil
import struct
import sys
import time
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOGO = HERE / "radome_logo_term.png"
EYE = HERE / "radome_eye.bin"

PAPER = (244, 239, 227)
GLOW = (255, 252, 240)               # the light of the glow, a little warmer than white
MOTTO = "COMMAND THE SWARM"

# Height / width of the terminal's cells: radomed passes the one RADOME's window measured;
# else IBM Plex Mono (0.6 em wide) with line height 1.25, as RADOME's terminal uses.
try:
    CELL_RATIO = float(os.environ.get("RADOME_CELL_RATIO") or 1.25 / 0.6)
except ValueError:
    CELL_RATIO = 1.25 / 0.6

# Glow: intensity over time (seconds) and its shape around the eye (source pixels).
PULSES = [(0.0, 0.9, 1.0), (0.9, 1.7, 0.55)]   # (start, end, peak)
CORE, HALO = 15.0, 42.0                        # gaussian radii: bright core, soft halo
REACH = 64                                     # pixels around the eye the tile covers
FPS = 15


def png(w, h, rgb):
    """RGB bytes as a PNG (no filter: the tiles are small)."""
    rows = b"".join(b"\x00" + rgb[y * w * 3:(y + 1) * w * 3] for y in range(h))

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, 6)) + chunk(b"IEND", b""))


def image(data, cols, rows):
    """OSC 1337: the image stretched to exactly cols x rows cells, at the cursor."""
    return (f"\x1b]1337;File=inline=1;size={len(data)};width={cols};height={rows};preserveAspectRatio=0:"
            + base64.b64encode(data).decode("ascii") + "\x07")


def intensity(t):
    for start, end, peak in PULSES:
        if start <= t < end:
            return peak * math.sin(math.pi * (t - start) / (end - start)) ** 2
    return 0.0


class Layout:
    """Where the splash goes: as large as fits, centred, with a row of margin around it."""

    def __init__(self, cols, rows, ratio, iw, ih):
        self.cols, self.rows = cols, rows
        aspect = iw / ih
        h = max(4, rows - 2)
        w = round(h * ratio * aspect)
        if w > cols - 4:
            w = cols - 4
            h = max(4, round(w / (ratio * aspect)))
        self.w, self.h = w, h
        self.top = max(0, (rows - h) // 2)
        self.left = (cols - w) // 2
        self.sx, self.sy = iw / w, ih / h                  # source pixels per cell
        # Where the cursor waits between images: on the paper right of the splash's last row.
        self.park = (self.top + h - 1, min(cols - 1, self.left + w + 1))


class Eye:
    """The tile of cells around the eye, redrawn with the glow."""

    def __init__(self, lay):
        data = EYE.read_bytes()
        assert data[:4] == b"RDE1", "radome_eye.bin: bad header"
        x0, y0, rw, rh, ex, ey = struct.unpack(">6H", data[4:16])
        region = zlib.decompress(data[16:])
        c0, c1 = math.floor((ex - REACH) / lay.sx), math.ceil((ex + REACH) / lay.sx)
        r0, r1 = math.floor((ey - REACH) / lay.sy), math.ceil((ey + REACH) / lay.sy)
        py0, py1 = round(r0 * lay.sy), round(r1 * lay.sy)

        def light(c):
            """How light the tile's last pixel column would be with its right edge at cell c."""
            x = round(c * lay.sx) - 1
            if not (x0 <= x < x0 + rw and y0 <= py0 and py1 <= y0 + rh):
                return -1
            return sum(sum(region[((y - y0) * rw + x - x0) * 3:((y - y0) * rw + x - x0) * 3 + 3]) for y in range(py0, py1))

        # A cell is not a whole number of pixels: the tile's right edge blends with the paper
        # behind it. Put that edge on the lightest column within reach, where it cannot show.
        c1 = max(range(c1, c1 + 6), key=light)
        px0, px1 = round(c0 * lay.sx), round(c1 * lay.sx)
        self.ok = x0 <= px0 and px1 <= x0 + rw and y0 <= py0 and py1 <= y0 + rh
        if not self.ok:                                    # a tiny terminal: no glow
            return
        self.col, self.row = lay.left + c0, lay.top + r0   # 0-based cells
        self.cols, self.rows = c1 - c0, r1 - r0
        self.w, self.h = px1 - px0, py1 - py0
        self.base = bytearray(self.w * self.h * 3)
        self.mask = [0.0] * (self.w * self.h)
        for y in range(self.h):
            s = ((py0 + y - y0) * rw + px0 - x0) * 3
            self.base[y * self.w * 3:(y + 1) * self.w * 3] = region[s:s + self.w * 3]
            for x in range(self.w):
                d2 = (px0 + x - ex) ** 2 + (py0 + y - ey) ** 2
                self.mask[y * self.w + x] = 0.9 * math.exp(-d2 / CORE ** 2) + 0.35 * math.exp(-d2 / HALO ** 2)

    def frame(self, a):
        if a <= 0.004:
            return png(self.w, self.h, bytes(self.base))
        out = bytearray(self.base)
        for i, m in enumerate(self.mask):
            k = a * m
            if k > 0.004:
                for c in range(3):
                    v = out[i * 3 + c]
                    out[i * 3 + c] = min(255, int(v + (GLOW[c] - v) * min(1.0, k)))
        return png(self.w, self.h, bytes(out))


class Keys:
    """Any key ends the animation (Windows console or a POSIX tty)."""

    def __init__(self):
        self.win = os.name == "nt"

    def pressed(self):
        try:
            if self.win:
                import msvcrt
                hit = False
                while msvcrt.kbhit():
                    msvcrt.getwch()
                    hit = True
                return hit
            import select
            return bool(select.select([sys.stdin], [], [], 0)[0]) and bool(os.read(sys.stdin.fileno(), 64))
        except Exception:
            return False


def wait(seconds, keys):
    end = time.perf_counter() + seconds
    while time.perf_counter() < end:
        if keys.pressed():
            return True
        time.sleep(0.01)
    return False


def place(out, row, col, seq, park):
    """Send an image at a cell (0-based) through ConPTY.

    ConPTY repaints text at its own pace but passes images straight through, and only sends
    a cursor move when the cursor is visible and its position changed: so the cursor stays
    visible (painted the colour of the paper) and goes back to `park` after each image.
    """
    out.write(f"\x1b[{row + 1};{col + 1}H")
    out.flush()
    time.sleep(0.025)
    out.write(seq + f"\x1b[{park[0] + 1};{park[1] + 1}H")
    out.flush()


def size():
    ts = shutil.get_terminal_size((100, 32))
    return min(ts.columns, 400), ts.lines - 1


def draw(out, data, ratio):
    """Paper, then the splash at the current size. Returns its layout and the eye's tile."""
    cols, rows = size()
    lay = Layout(cols, rows, ratio, *struct.unpack(">II", data[16:24]))
    # The cursor painted as paper, a thin bar, visible until the end (see place()).
    out.write("\x1b[?25l\x1b[48;2;{};{};{}m\x1b[2J\x1b[H\x1b[0m".format(*PAPER))
    out.write("\x1b]12;#{:02x}{:02x}{:02x}\x07\x1b[6 q\x1b[?25h".format(*PAPER))
    out.flush()
    time.sleep(0.12)
    place(out, lay.top, lay.left, image(data, lay.w, lay.h), lay.park)
    return lay, Eye(lay)


def main(argv=None):
    ap = argparse.ArgumentParser(description="RADOME splash")
    ap.add_argument("--static", action="store_true", help="no glow animation")
    ap.add_argument("--cell-ratio", type=float, default=CELL_RATIO, help="terminal cell height / width")
    a = ap.parse_args(argv)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    cols, rows = size()
    if os.environ.get("RADOME") != "1" or not sys.stdout.isatty() or not LOGO.exists() or cols < 30 or rows < 12:
        print(f"RADOME // {MOTTO}")
        return 0

    out, keys = sys.stdout, Keys()
    data = LOGO.read_bytes()
    try:
        lay, eye = draw(out, data, a.cell_ratio)
        if eye.ok and not a.static:
            time.sleep(0.15)
            start, skipped = time.perf_counter(), False
            end = PULSES[-1][1]
            while not skipped:
                t = time.perf_counter() - start
                if t >= end:
                    break
                if size() != (lay.cols, lay.rows):         # the window resized: start over at the new size
                    lay, eye = draw(out, data, a.cell_ratio)
                    if not eye.ok:
                        break
                place(out, eye.row, eye.col, image(eye.frame(intensity(t)), eye.cols, eye.rows), lay.park)
                skipped = wait(max(0.0, 1 / FPS - (time.perf_counter() - start - t)), keys)
            if eye.ok:                                     # the whole picture again: no trace of the tile's edge
                place(out, lay.top, lay.left, image(data, lay.w, lay.h), lay.park)
            if not skipped:
                wait(0.6, keys)
        if size() != (lay.cols, lay.rows):
            draw(out, data, a.cell_ratio)
    except KeyboardInterrupt:
        pass
    finally:
        # The user's cursor back, below everything.
        out.write(f"\x1b]112\x07\x1b[0 q\x1b[{size()[1]};1H\x1b[0m\n")
        out.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
