#!/usr/bin/env python3
"""RADOME splash: an e-ink panel wakes up and prints the RADOME logo.

The logo is docs/logos/radome-logo-ink.png (ink on paper, e-ink style), pre-converted to a compact map
(splash/radome_logo.bin) and an inline image (splash/radome_logo_term.png); regenerate
both with `py splash/make_terminal_logo.py`. The map is resampled to the terminal size
with area averaging and a light unsharp mask, then printed at the terminal's highest
useful resolution:

  * inline image (--inline-image, RADOME's own terminals): the logo itself, at the
    screen's resolution, over the last frame (iTerm2 protocol, OSC 1337);
  * half blocks (default with colour): one square pixel per half cell, each in its own
    truecolor tone between ink and cream paper;
  * braille (--braille, and the fallback without colour): 2x4 dots per cell, ordered
    dither, the finest line work a terminal can show;
  * ASCII (--ascii): a ten-step density ramp.

Sequence (about 3 s): full-refresh flashes, header, the logo printed in partial-refresh
bands (each band flashes inverted before settling), motto, system checks, a last
cleaning flash. Any key skips to the final frame.

Standard library only. Python 3.9+.

    python radome_splash.py [--fast] [--static] [--inline-image] [--braille] [--no-color] [--ascii] [--size CxR]
"""
from __future__ import annotations

import argparse
import base64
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
LOGO_IMG = Path(__file__).resolve().parent / "radome_logo_term.png"

# Cell height / width, to size the inline image: measured by RADOME's window (--cell-ratio),
# else IBM Plex Mono (0.6 em wide) with line height 1.25, as RADOME's terminal uses.
CELL_RATIO = 1.25 / 0.6
# RADOME's terminals say who they are (RADOME=1) and their cell shape: there the splash shows
# the logo as an image without being asked (`rad splash` in a RADOME terminal).
IN_RADOME = os.environ.get("RADOME") == "1"
try:
    CELL_RATIO = float(os.environ.get("RADOME_CELL_RATIO") or CELL_RATIO)
except ValueError:
    pass


def load_logo():
    """RGB bytes of the logo on the splash paper."""
    data = LOGO.read_bytes()
    assert data[:4] == b"RDL2", "radome_logo.bin: bad header"
    w, h = struct.unpack(">HH", data[4:8])
    return w, h, zlib.decompress(data[8:])


LOGO_W, LOGO_H, LOGO_PX = load_logo()

# --------------------------------------------------------------------------- palette
INK_RGB, PAPER_RGB = (27, 27, 24), (244, 239, 227)
INK, GRAPHITE, ASH, PAPER = 0.0, 0.42, 0.72, 1.0


def rgb(t):
    """A tone (0 ink .. 1 paper) or an RGB colour of the logo, as RGB."""
    if isinstance(t, tuple):
        return t
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    return tuple(int(i + (p - i) * t) for i, p in zip(INK_RGB, PAPER_RGB))


def inv(t):
    """Inverted, as an e-ink band before it settles."""
    return tuple(255 - c for c in t) if isinstance(t, tuple) else 1 - t


CHECKS = [("COMMS", "OK"), ("AGENT MESH", "OK"), ("MEMORY", "OK"), ("KIT", "OK")]
MOTTO = "COMMAND THE SWARM"
RAMP = " .:-=+*#%@"[::-1]          # dark -> light
BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
BRAILLE_BITS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]]


# --------------------------------------------------------------------------- raster
class Raster:
    """The logo resampled to pw x ph square pixels, centred: RGB colours and grey tones
    (0 ink .. 1 paper)."""

    def __init__(self, pw, ph, pa=1.0):
        """pa: height / width of an output pixel on screen (a half block is cell_ratio / 2)."""
        self.pw, self.ph = pw, ph
        sw, sh, src = LOGO_W, LOGO_H, LOGO_PX
        k = max(sw / pw, sh / (ph * pa))               # source pixels per output pixel (wide)
        ky = k * pa                                    # ... and tall
        ox, oy = (pw * k - sw) / 2, (ph * ky - sh) / 2
        chans = [array("f", [p]) * (pw * ph) for p in PAPER_RGB]
        for y in range(ph):
            fy0, fy1 = y * ky - oy, (y + 1) * ky - oy
            y0, y1 = max(0, int(fy0)), min(sh, max(int(fy0) + 1, int(fy1 + 0.999)))
            if y1 <= y0:
                continue
            for x in range(pw):
                fx0, fx1 = x * k - ox, (x + 1) * k - ox
                x0, x1 = max(0, int(fx0)), min(sw, max(int(fx0) + 1, int(fx1 + 0.999)))
                if x1 <= x0:
                    continue
                n = (y1 - y0) * (x1 - x0)
                for c in range(3):
                    acc = 0
                    for yy in range(y0, y1):
                        b = (yy * sw) * 3 + c
                        acc += sum(src[b + x0 * 3:b + x1 * 3:3])
                    chans[c][y * pw + x] = acc / n
        # unsharp mask: keeps outlines and feather strokes crisp once averaged into pixels
        self.chans = []
        for px in chans:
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
                    v += 0.5 * (v - acc / n)
                    sharp[y * pw + x] = 0.0 if v < 0 else 255.0 if v > 255 else v
            self.chans.append(sharp)

    def color(self, x, y):
        i = y * self.pw + x
        return tuple(int(c[i]) for c in self.chans)

    def at(self, x, y):
        """Grey tone, 0 ink .. 1 paper."""
        r, g, b = self.color(x, y)
        lum = (r * 299 + g * 587 + b * 114) / 1000
        v = (lum - 30) / (236 - 30)
        return 0.0 if v < 0 else 1.0 if v > 1 else v


class Insignia:
    """The raster turned into terminal cells: (char, fg_tone, bg_tone)."""

    def __init__(self, cols, rows, mode, cell_ratio=2.0):
        self.cols, self.rows, self.mode = cols, rows, mode
        if mode == "half":
            r = Raster(cols, rows * 2, cell_ratio / 2)
            self.cells = [[("▀", r.color(c, 2 * y), r.color(c, 2 * y + 1)) for c in range(cols)] for y in range(rows)]
        elif mode == "braille":
            r = Raster(cols * 2, rows * 4, cell_ratio / 2)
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
            r = Raster(cols, rows, cell_ratio)
            self.cells = [[(RAMP[min(9, int(r.at(c, y) * 10))], INK, PAPER) for c in range(cols)] for y in range(rows)]



# --------------------------------------------------------------------------- scene
class Panel:
    """Composes the e-ink screen: header, insignia, motto, checks, footer."""

    def __init__(self, cols, rows, color=True, mode="half", image=False, cell_ratio=CELL_RATIO):
        self.cols, self.rows = cols, rows
        self.image, self.cell_ratio = image, cell_ratio
        self.color, self.mode = color, mode
        self.ascii = mode == "ascii"
        avail_r = rows - 8                         # header(2) + gap + motto + checks + gap + footer(2)
        aspect = LOGO_W / LOGO_H
        er = avail_r
        ec = int(er * cell_ratio * aspect + 0.5)   # a cell is ~2x as tall as wide
        if ec > cols - 4:
            ec = cols - 4
            er = int(ec / (cell_ratio * aspect) + 0.5)
        self.ins = Insignia(ec, er, mode, cell_ratio)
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
        left = "RAD 0.1"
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
                    fg, bg = globals()["inv"](fg), globals()["inv"](bg)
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
                        return [[(ch, inv(fg), inv(bg), b) for ch, fg, bg, b in row] for row in buf], False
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
                    key = (fg if isinstance(fg, tuple) else round(fg, 2), bg if isinstance(bg, tuple) else round(bg, 2), bold)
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

    def inline_image(self, out):
        """The logo itself over the insignia's cells (OSC 1337); the cursor ends on the last row.

        On Windows the frame goes through ConPTY, which repaints changed cells at its own pace
        but passes the image straight through: each step waits for the previous one to be on
        screen, or the image lands elsewhere or is painted over.
        """
        if not self.image or not LOGO_IMG.exists():
            return
        data = LOGO_IMG.read_bytes()
        # The image's box in cells, centred in the insignia's: as wide as the logo's aspect
        # allows with RADOME's terminal cells (self.cell_ratio tall per wide).
        iw, ih = struct.unpack(">II", data[16:24])          # PNG IHDR
        aspect = iw / ih
        w = min(self.ec, round(self.er * self.cell_ratio * aspect))
        h = min(self.er, round(w / (self.cell_ratio * aspect)))
        row, col = self.ey + (self.er - h) // 2, self.ex + (self.ec - w) // 2
        # Paper where the half blocks were, so nothing shows around the image.
        blank = "\x1b[0;48;2;{};{};{}m".format(*PAPER_RGB) + " " * self.ec + "\x1b[0m"
        out.write("".join(f"\x1b[{self.ey + 1 + r};{self.ex + 1}H{blank}" for r in range(self.er)))
        out.flush()
        time.sleep(0.12)
        # ConPTY only sends a cursor move when the cursor is visible.
        out.write(f"\x1b[{row + 1};{col + 1}H\x1b[?25h")
        out.flush()
        time.sleep(0.08)
        out.write(
            f"\x1b]1337;File=inline=1;size={len(data)};width={w};height={h};preserveAspectRatio=1:"
            + base64.b64encode(data).decode("ascii")
            + "\x07"
        )
        out.flush()
        time.sleep(0.08)
        out.write(f"\x1b[?25l\x1b[{self.rows};1H")
        out.flush()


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
    ap.add_argument("--inline-image", action="store_true", help="show the logo as an image (iTerm2 protocol) at the end")
    ap.add_argument("--cell-ratio", type=float, default=CELL_RATIO, help="terminal cell height / width")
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
    def size():
        if a.size:
            return tuple(int(v) for v in a.size.lower().split("x"))
        ts = shutil.get_terminal_size((100, 32))
        return min(ts.columns, 240), min(ts.lines - 1, 80)

    def make(cols, rows):
        return Panel(cols, rows, color=color, mode=mode, image=(a.inline_image or IN_RADOME) and mode == "half", cell_ratio=a.cell_ratio)

    cols, rows = size()
    if cols < 40 or rows < 18:
        print("RADOME // COMMAND THE SWARM")
        return 0
    panel = make(cols, rows)

    if a.static or not sys.stdout.isatty():
        sys.stdout.write(panel.emit(panel.final()) + "\n")
        return 0

    speed = 2.0 if a.fast else 1.0
    with Terminal() as term:
        start = time.perf_counter()
        try:
            while True:
                now = time.perf_counter()
                # The window may still be settling its size: follow it.
                if size() != (cols, rows) and min(size()) >= 18 and size()[0] >= 40:
                    cols, rows = size()
                    panel = make(cols, rows)
                    sys.stdout.write("[0m[2J")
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
            panel.inline_image(sys.stdout)
            while time.perf_counter() - hold < 1.2 and not term.key_pressed():
                time.sleep(0.02)
        except KeyboardInterrupt:
            pass
        sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
