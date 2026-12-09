#!/usr/bin/env python3
"""RADOME splash: an e-ink panel wakes up and prints the RADOME logo.

The logo is docs/logos/radome-terminal.png, pre-converted to a compact greyscale map
(splash/radome_logo.bin, regenerate with `py splash/make_terminal_logo.py`). It is
resampled to the terminal size with area averaging and a light unsharp mask, then
printed at the terminal's highest useful resolution:

  * half blocks (default with colour): one square pixel per half cell, each in its own
    truecolor grey between ink and cream paper;
  * braille (--braille, and the fallback without colour): 2x4 dots per cell, ordered
    dither, the finest line work a terminal can show;
  * ASCII (--ascii): a ten-step density ramp.

Sequence (about 3 s): full-refresh flashes, header, the logo printed in partial-refresh
bands (each band flashes inverted before settling), motto, system checks, a last
cleaning flash. Any key skips to the final frame.

Standard library only. Python 3.9+.

    python radome_splash.py [--fast] [--static] [--braille] [--no-color] [--ascii] [--size CxR]
"""
from __future__ import annotations

import argparse
import os
import shutil
import sys
import struct
import time
import zlib
from array import array
from datetime import datetime, timezone
from pathlib import Path

LOGO = Path(__file__).resolve().parent / "radome_logo.bin"


def load_logo():
    data = LOGO.read_bytes()
    assert data[:4] == b"RDL1", "radome_logo.bin: bad header"
    w, h = struct.unpack(">HH", data[4:8])
    return w, h, zlib.decompress(data[8:])


LOGO_W, LOGO_H, LOGO_PX = load_logo()

# --------------------------------------------------------------------------- palette
INK_RGB, PAPER_RGB = (27, 27, 24), (244, 239, 227)
INK, GRAPHITE, ASH, PAPER = 0.0, 0.42, 0.72, 1.0


def rgb(t):
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    return tuple(int(i + (p - i) * t) for i, p in zip(INK_RGB, PAPER_RGB))


CHECKS = [("COMMS", "OK"), ("AGENT MESH", "OK"), ("MEMORY", "OK"), ("KIT", "OK")]
MOTTO = "COMMAND THE SWARM"
RAMP = " .:-=+*#%@"[::-1]          # dark -> light
BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
BRAILLE_BITS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]]


# --------------------------------------------------------------------------- raster
class Raster:
    """The logo resampled to pw x ph square pixels (0 ink .. 1 paper), centred."""

    def __init__(self, pw, ph):
        self.pw, self.ph = pw, ph
        sw, sh, src = LOGO_W, LOGO_H, LOGO_PX
        k = max(sw / pw, sh / ph)                      # source pixels per output pixel
        ox, oy = (pw * k - sw) / 2, (ph * k - sh) / 2
        px = array("f", [1.0]) * (pw * ph)
        for y in range(ph):
            fy0, fy1 = y * k - oy, (y + 1) * k - oy
            y0, y1 = max(0, int(fy0)), min(sh, max(int(fy0) + 1, int(fy1 + 0.999)))
            if y1 <= y0:
                continue
            for x in range(pw):
                fx0, fx1 = x * k - ox, (x + 1) * k - ox
                x0, x1 = max(0, int(fx0)), min(sw, max(int(fx0) + 1, int(fx1 + 0.999)))
                if x1 <= x0:
                    continue
                s = 0
                for yy in range(y0, y1):
                    row = src[yy * sw + x0:yy * sw + x1]
                    s += sum(row)
                v = s / ((y1 - y0) * (x1 - x0) * 255)
                px[y * pw + x] = 1.0 if v > 0.9 else v / 0.9   # the PNG's paper becomes pure paper
        # unsharp mask: keeps outlines and feather strokes crisp once averaged into pixels
        sharp = array("f", px)
        for y in range(ph):
            for x in range(pw):
                acc, n = 0.0, 0
                for yy in (y - 1, y, y + 1):
                    if 0 <= yy < ph:
                        for xx in (x - 1, x, x + 1):
                            if 0 <= xx < pw:
                                acc += px[yy * pw + xx]
                                n += 1
                v = px[y * pw + x]
                v += 0.6 * (v - acc / n)
                sharp[y * pw + x] = 0.0 if v < 0 else 1.0 if v > 1 else v
        self.px = sharp

    def at(self, x, y):
        return self.px[y * self.pw + x]


class Insignia:
    """The raster turned into terminal cells: (char, fg_tone, bg_tone)."""

    def __init__(self, cols, rows, mode):
        self.cols, self.rows, self.mode = cols, rows, mode
        if mode == "half":
            r = Raster(cols, rows * 2)
            self.cells = [[("▀", r.at(c, 2 * y), r.at(c, 2 * y + 1)) for c in range(cols)] for y in range(rows)]
        elif mode == "braille":
            r = Raster(cols * 2, rows * 4)
            self.cells = []
            for y in range(rows):
                line = []
                for c in range(cols):
                    bits = 0
                    for dy in range(4):
                        for dx in range(2):
                            v = r.at(2 * c + dx, 4 * y + dy)
                            if v < (BAYER[(4 * y + dy) % 4][(2 * c + dx) % 4] + 0.5) / 16:
                                bits |= BRAILLE_BITS[dy][dx]
                    line.append((chr(0x2800 + bits) if bits else " ", INK, PAPER))
                self.cells.append(line)
        else:                                           # ascii ramp
            r = Raster(cols, rows)
            self.cells = [[(RAMP[min(9, int(r.at(c, y) * 10))], INK, PAPER) for c in range(cols)] for y in range(rows)]



# --------------------------------------------------------------------------- scene
class Panel:
    """Composes the e-ink screen: header, insignia, motto, checks, footer."""

    def __init__(self, cols, rows, color=True, mode="half"):
        self.cols, self.rows = cols, rows
        self.color, self.mode = color, mode
        self.ascii = mode == "ascii"
        avail_r = rows - 8                         # header(2) + gap + motto + checks + gap + footer(2)
        aspect = LOGO_W / LOGO_H
        er = avail_r
        ec = int(er * 2 * aspect + 0.5)            # a cell is ~2x as tall as wide
        if ec > cols - 4:
            ec = cols - 4
            er = int(ec / (2 * aspect) + 0.5)
        self.ins = Insignia(ec, er, mode)
        self.ec, self.er = ec, er
        self.ex = (cols - ec) // 2
        self.ey = 2 + max(0, (avail_r - er) // 2)
        self.motto_r = self.ey + er + 1
        self.check_r = self.motto_r + 1
        now = datetime.now(timezone.utc)
        self.dtg = f"{now:%d%H%M}Z {now:%b}".upper() + f" {now:%y}"

    def blank(self, tone=PAPER):
        return [[(" ", INK, tone, False) for _ in range(self.cols)] for _ in range(self.rows)]

    def put(self, buf, r, c, text, fg=INK, bg=PAPER, bold=False, inv=False):
        if not 0 <= r < self.rows:
            return
        if inv:
            fg, bg = 1 - fg, 1 - bg
        for i, ch in enumerate(text):
            if 0 <= c + i < self.cols:
                buf[r][c + i] = (ch, fg, bg, bold)

    def header(self, buf, inv=False):
        label = " RADOME C2 "
        self.put(buf, 0, 1, label, PAPER, INK, True, inv)
        cls = "UNCLASSIFIED // FOR DEVELOPMENT USE"
        if len(label) + len(cls) + len(self.dtg) + 8 <= self.cols:
            self.put(buf, 0, (self.cols - len(cls)) // 2, cls, GRAPHITE, PAPER, False, inv)
        self.put(buf, 0, self.cols - len(self.dtg) - 2, self.dtg, INK, PAPER, False, inv)
        rule = "-" if self.ascii else "─"
        self.put(buf, 1, 1, rule * (self.cols - 2), ASH, PAPER, False, inv)
        self.put(buf, self.rows - 2, 1, rule * (self.cols - 2), ASH, PAPER, False, inv)
        left = "RAD 0.1 - F0" if self.ascii else "RAD 0.1 · F0"
        right = "ANY KEY TO CONTINUE"
        self.put(buf, self.rows - 1, 2, left, GRAPHITE, PAPER, False, inv)
        self.put(buf, self.rows - 1, self.cols - len(right) - 2, right, GRAPHITE, PAPER, False, inv)

    def insignia(self, buf, upto_row=None, inv_rows=()):
        ins = self.ins
        last = ins.rows if upto_row is None else min(upto_row, ins.rows)
        for r in range(last):
            inv = r in inv_rows
            row = buf[self.ey + r]
            for c, (ch, fg, bg) in enumerate(ins.cells[r]):
                if inv:
                    fg, bg = 1 - fg, 1 - bg
                row[self.ex + c] = (ch, fg, bg, False)

    def motto(self, buf, inv=False):
        text = " ".join(MOTTO)
        if len(text) > self.cols - 4:
            text = MOTTO
        self.put(buf, self.motto_r, (self.cols - len(text)) // 2, text, GRAPHITE, PAPER, False, inv)

    def checks(self, buf, n, inv_last=False):
        mark = "#" if self.ascii else "■"
        items = [f"{name} {mark} {st}" for name, st in CHECKS]
        sep = "   "
        line = sep.join(items)
        if len(line) > self.cols - 4:
            items = [f"{name.split()[0]} {st}" for name, st in CHECKS]
            line = sep.join(items)
        c = (self.cols - len(line)) // 2
        for i, it in enumerate(items[:n]):
            self.put(buf, self.check_r, c, it, INK, PAPER, False, inv_last and i == n - 1)
            c += len(it) + len(sep)

    def frame(self, t):
        """Screen buffer at time t (seconds). Returns (buf, done)."""
        flashes = [(0.00, INK), (0.12, PAPER), (0.22, INK), (0.32, PAPER)]
        if t < 0.42:
            tone = PAPER
            for t0, tn in flashes:
                if t >= t0:
                    tone = tn
            return self.blank(tone), False

        buf = self.blank()
        self.header(buf, inv=t < 0.50)
        t_ins = t - 0.55
        band, step, hold = 2, 0.04, 0.07
        if t_ins >= 0:
            n_bands = (self.er + band - 1) // band
            drawn = min(n_bands, int(t_ins / step) + 1)
            inv_rows = set()
            for b in range(drawn):
                if t_ins - b * step < hold:
                    inv_rows.update(range(b * band, b * band + band))
            self.insignia(buf, drawn * band, inv_rows)
            t_after = t_ins - n_bands * step - 0.15
            if t_after >= 0:
                self.motto(buf, inv=t_after < 0.08)
                t_chk = t_after - 0.3
                if t_chk >= 0:
                    n = min(len(CHECKS), int(t_chk / 0.18) + 1)
                    self.checks(buf, n, inv_last=t_chk - (n - 1) * 0.18 < 0.07)
                    t_end = t_chk - len(CHECKS) * 0.18 - 0.25
                    if 0 <= t_end < 0.08:
                        return [[(ch, 1 - fg, 1 - bg, b) for ch, fg, bg, b in row] for row in buf], False
                    if t_end >= 0.08:
                        return buf, True
        return buf, False

    def final(self):
        buf = self.blank()
        self.header(buf)
        self.insignia(buf)
        self.motto(buf)
        self.checks(buf, len(CHECKS))
        return buf

    def emit(self, buf):
        out = []
        for row in buf:
            parts, cur = [], None
            for ch, fg, bg, bold in row:
                if self.color:
                    key = (round(fg, 2), round(bg, 2), bold)
                    if key != cur:
                        f, b = rgb(fg), rgb(bg)
                        parts.append(f"\x1b[{'1' if bold else '22'};38;2;{f[0]};{f[1]};{f[2]};48;2;{b[0]};{b[1]};{b[2]}m")
                        cur = key
                else:                              # terminal colours; dark background = reverse video
                    key = (bg < 0.5, bold)
                    if key != cur:
                        parts.append(f"\x1b[0{';7' if key[0] else ''}{';1' if bold else ''}m")
                        cur = key
                parts.append(ch)
            out.append("".join(parts))
        return "\x1b[0m\n".join(out) + "\x1b[0m"


# --------------------------------------------------------------------------- terminal
class Terminal:
    def __init__(self):
        self.win = os.name == "nt"
        self._old = None

    def __enter__(self):
        if self.win:
            try:
                import ctypes
                k32 = ctypes.windll.kernel32
                h = k32.GetStdHandle(-11)
                mode = ctypes.c_uint32()
                if k32.GetConsoleMode(h, ctypes.byref(mode)):
                    k32.SetConsoleMode(h, mode.value | 0x0004)  # ENABLE_VIRTUAL_TERMINAL_PROCESSING
            except Exception:
                pass
        elif sys.stdin.isatty():
            try:
                import termios
                import tty
                self._old = termios.tcgetattr(sys.stdin.fileno())
                tty.setcbreak(sys.stdin.fileno())
            except Exception:
                self._old = None
        sys.stdout.write("\x1b[?25l\x1b[2J\x1b[H")
        sys.stdout.flush()
        return self

    def key_pressed(self):
        try:
            if self.win:
                import msvcrt
                if msvcrt.kbhit():
                    while msvcrt.kbhit():
                        msvcrt.getwch()
                    return True
                return False
            import select
            if select.select([sys.stdin], [], [], 0)[0]:
                os.read(sys.stdin.fileno(), 64)
                return True
        except Exception:
            pass
        return False

    def __exit__(self, *exc):
        sys.stdout.write("\x1b[0m\x1b[?25h")
        sys.stdout.flush()
        if self._old is not None:
            import termios
            termios.tcsetattr(sys.stdin.fileno(), termios.TCSADRAIN, self._old)
        return False


def main(argv=None):
    ap = argparse.ArgumentParser(description="RADOME e-ink splash")
    ap.add_argument("--fast", action="store_true", help="play at double speed")
    ap.add_argument("--static", action="store_true", help="print only the final frame")
    ap.add_argument("--braille", action="store_true", help="2x4 braille dots per cell (finest line work)")
    ap.add_argument("--no-color", action="store_true", help="use the terminal's own colours (implies braille)")
    ap.add_argument("--ascii", action="store_true", help="ASCII only")
    ap.add_argument("--size", help="force COLSxROWS, e.g. 120x40")
    a = ap.parse_args(argv)

    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        a.ascii = True
    color = not a.no_color and "NO_COLOR" not in os.environ
    mode = "ascii" if a.ascii else "braille" if (a.braille or not color) else "half"
    if a.size:
        cols, rows = (int(v) for v in a.size.lower().split("x"))
    else:
        ts = shutil.get_terminal_size((100, 32))
        cols, rows = min(ts.columns, 240), min(ts.lines - 1, 80)
    if cols < 40 or rows < 18:
        print("RADOME // COMMAND THE SWARM")
        return 0
    panel = Panel(cols, rows, color=color, mode=mode)

    if a.static or not sys.stdout.isatty():
        sys.stdout.write(panel.emit(panel.final()) + "\n")
        return 0

    speed = 2.0 if a.fast else 1.0
    with Terminal() as term:
        start = time.perf_counter()
        try:
            while True:
                now = time.perf_counter()
                buf, done = panel.frame((now - start) * speed)
                if done or term.key_pressed():
                    break
                sys.stdout.write("\x1b[H" + panel.emit(buf))
                sys.stdout.flush()
                spare = 1 / 30 - (time.perf_counter() - now)
                if spare > 0:
                    time.sleep(spare)
            hold = time.perf_counter()
            sys.stdout.write("\x1b[H" + panel.emit(panel.final()))
            sys.stdout.flush()
            while time.perf_counter() - hold < 1.2 and not term.key_pressed():
                time.sleep(0.02)
        except KeyboardInterrupt:
            pass
        sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
