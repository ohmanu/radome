#!/usr/bin/env python3
"""RADOME splash: an ASCII eagle takes off, settles into a glide and the brand appears.

The eagle is not hand-drawn frames: it is geometry (wings, body, tail, head) deformed by
a flap angle and rasterised into characters with 2x4 sub-sampling per cell. Edge cells get
a glyph that follows the edge orientation; interior cells get a per-part texture.

Standard library only. Python 3.9+.

    python radome_splash.py [--fast] [--static] [--no-color] [--ascii] [--fps N]

Any key skips to the final frame. NO_COLOR is honoured.
"""
from __future__ import annotations

import argparse
import math
import os
import shutil
import sys
import time

# --------------------------------------------------------------------------- palette
VOID = (7, 8, 15)
CYAN = (0, 229, 255)
MAGENTA = (255, 46, 151)
VIOLET = (139, 92, 255)
AMBER = (255, 176, 32)
TEXT = (230, 233, 255)
MUTED = (138, 144, 184)
GRID = (42, 47, 90)
WHITE = (255, 255, 255)


def mix(a, b, t):
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    return (int(a[0] + (b[0] - a[0]) * t), int(a[1] + (b[1] - a[1]) * t), int(a[2] + (b[2] - a[2]) * t))


def scale(c, k):
    return (min(255, int(c[0] * k)), min(255, int(c[1] * k)), min(255, int(c[2] * k)))


def brand_gradient(t):
    """cyan -> violet -> magenta for t in [0, 1]."""
    return mix(CYAN, VIOLET, t * 2) if t < 0.5 else mix(VIOLET, MAGENTA, (t - 0.5) * 2)


def ease_in_out(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def ease_out(t):
    t = max(0.0, min(1.0, t))
    return 1 - (1 - t) ** 3


# --------------------------------------------------------------------------- geometry
# World units match docs/brand/logo.svg (eagle centred on x=100).
CX, CY = 100.0, 60.0
SPAN_HALF = 96.0  # shoulder to wing tip, roughly
L_WING = [(92, 50), (70, 38), (46, 28), (20, 20), (4, 18), (14, 26), (8, 30), (22, 30), (16, 36),
          (30, 37), (26, 43), (40, 44), (38, 50), (54, 51), (54, 57), (70, 58), (90, 68)]
L_COVERT = [(92, 50), (70, 38), (46, 28), (30, 24), (36, 33), (50, 39), (63, 45), (77, 51), (91, 58)]
BODY = [(91, 46), (100, 41), (109, 46), (111, 70), (100, 84), (89, 70)]
TAIL = [(92, 80), (86, 98), (95, 95), (100, 102), (105, 95), (114, 98), (108, 80), (100, 86)]
HEAD = [(94, 43), (95, 32), (100, 27), (105, 32), (106, 43), (100, 46)]
BEAK = [(97.2, 36.5), (102.8, 36.5), (100, 44.5)]
EYES = [[(95.6, 32.6), (98.4, 32.6), (98.4, 34.6), (95.6, 34.6)],
        [(101.6, 32.6), (104.4, 32.6), (104.4, 34.6), (101.6, 34.6)]]


def mirror(poly):
    return [(200 - x, y) for x, y in poly]


R_WING, R_COVERT = mirror(L_WING), mirror(L_COVERT)

# Region labels (draw order = list order, later overrides earlier).
LW_PRIM, LW_COV, RW_PRIM, RW_COV, TAIL_L, BODY_L, HEAD_L, BEAK_L, EYE_L = range(1, 10)


def flap_point(x, y, side, phase, amp, bias, fold):
    """Rotate a wing point about the shoulder. Outer points lag behind (wing flex)."""
    sx = 92.0 if side < 0 else 108.0
    sy = 52.0
    dx, dy = x - sx, y - sy
    t = min(1.0, abs(dx) / SPAN_HALF)
    theta = bias + amp * math.sin(phase - 0.9 * t)
    # upstroke folds the hand slightly (birds shorten the wing on the way up)
    k = 1.0 - fold * max(0.0, math.cos(phase - 0.9 * t)) * t * 0.18
    nx = sx + dx * (0.45 + 0.55 * math.cos(theta)) * k
    ny = sy + dy - abs(dx) * math.sin(theta) * k
    return nx, ny


def eagle_parts(phase, amp, bias, fold):
    """Return [(label, polygon)] in world units for the current wing pose."""
    def wing(poly, side):
        return [flap_point(x, y, side, phase, amp, bias, fold) for x, y in poly]

    return [
        (LW_PRIM, wing(L_WING, -1)), (LW_COV, wing(L_COVERT, -1)),
        (RW_PRIM, wing(R_WING, 1)), (RW_COV, wing(R_COVERT, 1)),
        (TAIL_L, TAIL), (BODY_L, BODY), (HEAD_L, HEAD), (BEAK_L, BEAK),
        (EYE_L, EYES[0]), (EYE_L, EYES[1]),
    ]


def wing_direction(phase, amp, bias, fold, side):
    """Angle (radians, screen space, y down) from shoulder to the wing tip for the current pose."""
    sx = 92.0 if side < 0 else 108.0
    tip = (4.0, 18.0) if side < 0 else (196.0, 18.0)
    mid = (46.0, 28.0) if side < 0 else (154.0, 28.0)
    a = flap_point(*mid, side, phase, amp, bias, fold)
    b = flap_point(*tip, side, phase, amp, bias, fold)
    return math.atan2(b[1] - a[1], b[0] - a[0]), sx


# --------------------------------------------------------------------------- raster
class Raster:
    """Label buffer with 2 x 4 sub-samples per terminal cell (sub-samples are square)."""

    SX, SY = 2, 4

    def __init__(self, cols, rows):
        self.cols, self.rows = cols, rows
        self.w, self.h = cols * self.SX, rows * self.SY
        self.buf = bytearray(self.w * self.h)

    def clear(self):
        self.buf[:] = bytes(len(self.buf))

    def fill_polygon(self, pts, label):
        """Even-odd scanline fill; pts already in sub-sample coordinates."""
        n = len(pts)
        ys = [p[1] for p in pts]
        y0 = max(0, int(math.floor(min(ys))))
        y1 = min(self.h - 1, int(math.ceil(max(ys))))
        edges = [(pts[i], pts[(i + 1) % n]) for i in range(n)]
        lab = bytes([label])
        for y in range(y0, y1 + 1):
            yc = y + 0.5
            xs = []
            for (ax, ay), (bx, by) in edges:
                if (ay <= yc < by) or (by <= yc < ay):
                    xs.append(ax + (yc - ay) * (bx - ax) / (by - ay))
            if len(xs) < 2:
                continue
            xs.sort()
            row = y * self.w
            for i in range(0, len(xs) - 1, 2):
                a = max(0, int(math.ceil(xs[i] - 0.5)))
                b = min(self.w - 1, int(math.floor(xs[i + 1] - 0.5)))
                if b >= a:
                    self.buf[row + a:row + b + 1] = lab * (b - a + 1)

    def cell(self, c, r):
        """Return the 8 labels of a cell, row-major (y 0..3, x 0..1)."""
        base = r * self.SY * self.w + c * self.SX
        w, b = self.w, self.buf
        return (b[base], b[base + 1], b[base + w], b[base + w + 1],
                b[base + 2 * w], b[base + 2 * w + 1], b[base + 3 * w], b[base + 3 * w + 1])


SUB_X = (-0.25, 0.25) * 4
SUB_Y = (-0.75, -0.75, -0.25, -0.25, 0.25, 0.25, 0.75, 0.75)


def edge_glyph(sub):
    """Pick a glyph for a partially covered cell from where its coverage sits."""
    filled = [i for i, v in enumerate(sub) if v]
    n = len(filled)
    gx = sum(SUB_X[i] for i in filled) / n
    gy = sum(SUB_Y[i] for i in filled) / n
    if n <= 2:
        if gy > 0.35:
            return "."
        if gy < -0.35:
            return "'"
        return "-" if abs(gx) < 0.2 else "`" if gx < 0 else ","
    if abs(gx) < 0.08 and abs(gy) < 0.08:
        return "+"
    ang = math.degrees(math.atan2(gy, gx * 2.0)) % 180  # normal direction, folded
    if ang < 22.5 or ang >= 157.5:
        return "|" if n >= 4 else ("(" if gx > 0 else ")")
    if 67.5 <= ang < 112.5:
        if gy > 0:
            return "_" if n <= 4 else "="
        return "-" if n <= 4 else "="
    # diagonal: normal down-right/up-left -> "/" ; down-left/up-right -> "\"
    return "/" if (gx > 0) == (gy > 0) else "\\"


def stroke_for_angle(a):
    """ASCII stroke that best follows a direction (radians, screen space)."""
    d = math.degrees(a) % 180
    if d < 20 or d >= 160:
        return "="
    if d < 70:
        return "\\"
    if d < 110:
        return "|"
    return "/"


# --------------------------------------------------------------------------- brand text
FONT = {
    "R": ["█████ ", "██  ██", "█████ ", "██ ██ ", "██  ██"],
    "A": [" ████ ", "██  ██", "██████", "██  ██", "██  ██"],
    "D": ["█████ ", "██  ██", "██  ██", "██  ██", "█████ "],
    "O": [" ████ ", "██  ██", "██  ██", "██  ██", " ████ "],
    "M": ["██   ██", "███ ███", "██ █ ██", "██   ██", "██   ██"],
    "E": ["██████", "██    ", "█████ ", "██    ", "██████"],
}
TAGLINE = "C O M M A N D   T H E   S W A R M"


def banner(word="RADOME", gap=2):
    rows = ["" for _ in range(5)]
    for i, ch in enumerate(word):
        for r in range(5):
            rows[r] += FONT[ch][r] + (" " * gap if i < len(word) - 1 else "")
    return rows


# --------------------------------------------------------------------------- scene
def h32(a, b):
    """Cheap deterministic hash -> [0, 1)."""
    x = (a * 374761393 + b * 668265263) & 0xFFFFFFFF
    x = ((x ^ (x >> 13)) * 1274126177) & 0xFFFFFFFF
    return (x ^ (x >> 16)) / 4294967296.0


class Scene:
    def __init__(self, cols, rows, color=True, ascii_only=False):
        self.cols, self.rows = cols, rows
        self.color = color
        self.ascii_only = ascii_only
        self.raster = Raster(cols, rows)
        self.text_rows = banner()
        self.text_w = len(self.text_rows[0])
        if self.text_w > cols - 4:  # narrow terminal: tighter letters
            self.text_rows = banner(gap=1)
            self.text_w = len(self.text_rows[0])
        # layout
        self.show_text = self.text_w <= cols - 2 and rows >= 22
        text_block = 9 if self.show_text else 0  # banner(5) + shadow(1) + gap + tagline
        eagle_rows = rows - text_block - 3
        span_cols = min(cols * 0.78, eagle_rows * 2.0 * 192 / 90)
        self.k = span_cols * Raster.SX / 192.0          # sub-samples per world unit
        self.final_cx = cols * Raster.SX / 2.0
        top_margin = 1.0 * Raster.SY
        self.final_cy = top_margin + (CY - 16) * self.k  # world y=16 sits near the top
        tail_row = int(math.ceil((self.final_cy + (102 - CY) * self.k) / Raster.SY))
        self.horizon = max(4, min(rows - text_block - 2, tail_row - 1))
        self.text_top = min(rows - text_block + 1, tail_row + 2)
        self.text_left = (cols - self.text_w) // 2
        self.dome_cx = cols / 2.0
        self.dome_rx = min(cols * 0.47, span_cols * 0.62)
        self.dome_ry = max(3.0, self.horizon - 0.6)

    # ---- world -> sub-sample transform
    def place(self, poly, cx, cy, s):
        k = self.k * s
        return [((x - CX) * k + cx, (y - CY) * k + cy) for x, y in poly]

    # ---- background
    def background(self, c, r, t, grid_shift, sweep, intro):
        hz = self.horizon
        if r < hz:
            # radome arc (ellipse in cell space: rows are twice as tall as columns)
            rx, ry = self.dome_rx, self.dome_ry
            dx = (c + 0.5 - self.dome_cx) / rx
            dy = (hz - r - 0.5) / ry
            e = math.hypot(dx, dy)
            if e > 0:
                gx, gy = dx / rx / e, dy / ry / e      # gradient of e in cell units
                if abs(e - 1.0) < 0.5 * math.hypot(gx, gy):
                    slope = abs(gx / gy) * 0.5 if gy else 9.0   # rows are twice as tall
                    if slope < 0.35:
                        ch = "_" if dy > 0 else "-"
                    elif slope > 2.5:
                        ch = "|"
                    else:
                        ch = "/" if dx < 0 else "\\"
                    return ch, scale(CYAN, 0.5 * intro)
            # radar sweep, inside the dome
            if e < 0.97 and sweep is not None:
                ang = math.atan2(dy, dx)  # 0..pi above the horizon
                diff = (sweep - ang) % (2 * math.pi)
                if diff < 0.4 and h32(c, r) < 0.4:
                    return ":" if diff < 0.08 else ".", scale(MAGENTA, (0.7 - diff) * intro)
            # stars
            v = h32(c * 7 + 3, r * 13 + 1)
            if v < 0.014:
                tw = 0.55 + 0.45 * math.sin(t * 3.0 + v * 900)
                ch = "*" if v < 0.003 else "+" if v < 0.006 else "."
                return ch, scale(TEXT, 0.25 + 0.45 * tw * intro)
            return " ", None
        if r == hz:
            return ("=", scale(CYAN, intro)) if intro > 0 else (" ", None)
        # synthwave floor
        depth = r - hz
        on_h = math.floor(10.0 / (depth - 0.5) + grid_shift) != math.floor(10.0 / (depth + 0.5) + grid_shift)
        wx = (c + 0.5 - self.cols / 2.0) / depth
        on_v = depth > 1 and abs(wx * 0.45 - round(wx * 0.45)) < 0.5 * 0.45 / depth
        on_h = on_h and depth > 1
        fade = min(1.0, depth / 6.0) * intro
        col = mix(VIOLET, MAGENTA, depth / max(1, self.rows - hz))
        if on_v:
            lean = wx * 0.45
            ch = "|" if abs(lean) < 0.6 else ("/" if lean < 0 else "\\")
            return ch, scale(col, 0.35 + 0.35 * fade)
        if on_h:
            return "_", scale(col, 0.25 + 0.3 * fade)
        return " ", None

    # ---- foreground colouring
    def part_color(self, label, c, r, cx_cells, half_cells, edge):
        if label in (LW_PRIM, LW_COV, RW_PRIM, RW_COV):
            d = abs(c + 0.5 - cx_cells) / max(1.0, half_cells)
            col = brand_gradient(1.0 - min(1.0, d))  # tips cyan, centre magenta
            k = 1.15 if edge else (0.9 if label in (LW_COV, RW_COV) else 1.0)
            return scale(col, k)
        if label == BODY_L:
            return mix(TEXT, VIOLET, (r - self._body_top) / max(1.0, self._body_h))
        if label == TAIL_L:
            return VIOLET
        if label == HEAD_L:
            return WHITE
        if label == BEAK_L:
            return AMBER
        if label == EYE_L:
            return MAGENTA
        return TEXT

    def texture(self, label, c, r, left_stroke, right_stroke):
        if label == LW_PRIM:
            return left_stroke if (r + c // 2) % 3 else "~"
        if label == RW_PRIM:
            return right_stroke if (r + c // 2) % 3 else "~"
        if label in (LW_COV, RW_COV):
            return "#" if (r + c) % 2 else "%"
        if label == BODY_L:
            return "v" if (r + c) % 2 else "V"
        if label == TAIL_L:
            return "|" if c % 2 else "'"
        if label == HEAD_L:
            return "@"
        if label == BEAK_L:
            return "V"
        if label == EYE_L:
            return "o"
        return "#"

    # ---- one frame
    def render(self, st):
        """st: dict with cx, cy, s (scale), phase, amp, bias, fold, t, grid_shift,
        sweep, intro (0..1), reveal (0..1, text), eagle (bool)."""
        cols, rows = self.cols, self.rows
        ras = self.raster
        ras.clear()
        cx_cells = st["cx"] / Raster.SX
        half_cells = SPAN_HALF * self.k * st["s"] / Raster.SX
        self._body_top = (st["cy"] + (41 - CY) * self.k * st["s"]) / Raster.SY
        self._body_h = 43 * self.k * st["s"] / Raster.SY
        ls = rs = "="
        if st["eagle"]:
            for label, poly in eagle_parts(st["phase"], st["amp"], st["bias"], st["fold"]):
                ras.fill_polygon(self.place(poly, st["cx"], st["cy"], st["s"]), label)
            la, _ = wing_direction(st["phase"], st["amp"], st["bias"], st["fold"], -1)
            ra, _ = wing_direction(st["phase"], st["amp"], st["bias"], st["fold"], 1)
            ls, rs = stroke_for_angle(la - 0.55), stroke_for_angle(ra + 0.55)

        text_cells = {}
        if self.show_text and st["reveal"] > 0:
            text_cells = self.text_layer(st["reveal"], st["t"])

        out = []
        cur = None
        for r in range(rows):
            line = []
            for c in range(cols):
                ch, col = " ", None
                sub = ras.cell(c, r) if st["eagle"] else (0,) * 8
                n = 8 - sub.count(0)
                if n:
                    counts = {}
                    for v in sub:
                        if v:
                            counts[v] = counts.get(v, 0) + 1
                    # small parts (eyes, beak) win if present so they don't vanish
                    label = max(counts, key=lambda k: (k in (EYE_L, BEAK_L) and counts[k] >= 3, counts[k], k))
                    edge = n < 8
                    if edge and label not in (EYE_L, BEAK_L):
                        ch = edge_glyph(sub)
                    else:
                        ch = self.texture(label, c, r, ls, rs)
                    col = self.part_color(label, c, r, cx_cells, half_cells, edge)
                elif (c, r) in text_cells:
                    ch, col = text_cells[(c, r)]
                elif self.show_text and st["reveal"] > 0 and self.in_text_box(c, r):
                    ch, col = " ", None
                else:
                    ch, col = self.background(c, r, st["t"], st["grid_shift"], st["sweep"], st["intro"])
                if self.color and col is not None and col != cur:
                    line.append("\x1b[38;2;%d;%d;%dm" % col)
                    cur = col
                line.append(ch)
            out.append("".join(line))
        return out

    def in_text_box(self, c, r):
        return (self.text_top - 1 <= r <= self.text_top + 8
                and self.text_left - 2 <= c <= self.text_left + self.text_w + 2)

    def text_layer(self, reveal, t):
        cells = {}
        block = "#" if self.ascii_only else "█"
        shade = ":" if self.ascii_only else "░"
        front = int(reveal * (self.text_w + 6)) - 3  # scanning column
        for i, row in enumerate(self.text_rows):
            for j, ch in enumerate(row):
                if ch == " " or j > front:
                    continue
                c, r = self.text_left + j, self.text_top + i
                g = brand_gradient(j / max(1, self.text_w - 1))
                if front - j < 2 and reveal < 1:
                    g = mix(g, WHITE, 0.8)
                cells[(c, r)] = (block, g)
                sc, sr = c + 1, r + 1  # drop shadow
                if (sc, sr) not in cells:
                    cells[(sc, sr)] = (shade, scale(VIOLET, 0.45))
        # re-assert letters over shadows
        for i, row in enumerate(self.text_rows):
            for j, ch in enumerate(row):
                if ch != " " and j <= front:
                    c, r = self.text_left + j, self.text_top + i
                    g = brand_gradient(j / max(1, self.text_w - 1))
                    if front - j < 2 and reveal < 1:
                        g = mix(g, WHITE, 0.8)
                    cells[(c, r)] = (block, g)
        # underline + tagline
        ul_r = self.text_top + 6
        for j in range(min(self.text_w, max(0, front))):
            cells[(self.text_left + j, ul_r)] = ("-", brand_gradient(j / max(1, self.text_w - 1)))
        tag = TAGLINE if len(TAGLINE) <= self.cols - 2 else "COMMAND THE SWARM"
        tl = (self.cols - len(tag)) // 2
        shown = int(len(tag) * min(1.0, max(0.0, (reveal - 0.55) / 0.45 + 1e-6)))
        for j, ch in enumerate(tag[:shown]):
            if ch != " ":
                cells[(tl + j, self.text_top + 8)] = (ch, MUTED)
        return cells


# --------------------------------------------------------------------------- timeline
T_INTRO, T_TAKEOFF, T_SETTLE, T_GLIDE, T_TEXT = 0.6, 2.2, 1.0, 0.8, 0.9


def state_at(scene, t, phase):
    """Pure function of time (plus the integrated flap phase)."""
    e0 = T_INTRO
    e1 = e0 + T_TAKEOFF
    e2 = e1 + T_SETTLE
    e3 = e2 + T_GLIDE
    total = e3 + T_TEXT
    hz_y = (scene.horizon + 1) * Raster.SY
    st = dict(t=t, eagle=t >= e0 * 0.6, intro=ease_out(t / T_INTRO), fold=1.0,
              cx=scene.final_cx, sweep=(t * 2.4) % (2 * math.pi), reveal=0.0)
    if t < e1:
        p = ease_in_out((t - e0 * 0.6) / (e1 - e0 * 0.6))
        st["s"] = 0.28 + 0.72 * p
        st["cy"] = hz_y + (scene.final_cy - hz_y) * p + scene.k * 6 * (1 - p)
        st["amp"], st["bias"], freq = math.radians(52), math.radians(4), 3.1
    elif t < e2:
        p = ease_out((t - e1) / T_SETTLE)
        st["s"], st["cy"] = 1.0, scene.final_cy
        st["amp"], st["bias"], freq = math.radians(52) * (1 - p), math.radians(4) * (1 - p), 3.1 - 1.4 * p
        st["fold"] = 1 - p
    else:
        p = min(1.0, (t - e2) / T_GLIDE)
        st["s"], st["amp"], st["bias"], freq, st["fold"] = 1.0, 0.0, 0.0, 0.0, 0.0
        st["cy"] = scene.final_cy + scene.k * 1.6 * math.sin(p * math.pi * 2) * (1 - p)
    # body counter-bob while flapping
    st["cy"] += scene.k * 2.2 * st["amp"] * math.sin(phase)
    st["phase"] = phase
    st["grid_shift"] = t * 1.6 * (1 - ease_out((t - e1) / (T_SETTLE + T_GLIDE))) if t > e1 else t * 1.6
    if t >= e3:
        st["reveal"] = ease_out((t - e3) / T_TEXT)
    st["freq"] = freq
    st["done"] = t >= total
    return st


def final_state(scene):
    return dict(t=99.0, eagle=True, intro=1.0, fold=0.0, cx=scene.final_cx, cy=scene.final_cy, s=1.0,
                amp=0.0, bias=0.0, phase=0.0, sweep=None, grid_shift=0.0, reveal=1.0)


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


def draw(lines, color):
    sys.stdout.write("\x1b[H" + ("\x1b[0m\n" if color else "\n").join(lines) + ("\x1b[0m" if color else ""))
    sys.stdout.flush()


def main(argv=None):
    ap = argparse.ArgumentParser(description="RADOME ASCII splash")
    ap.add_argument("--fast", action="store_true", help="play at double speed")
    ap.add_argument("--static", action="store_true", help="print only the final frame")
    ap.add_argument("--no-color", action="store_true", help="disable colour")
    ap.add_argument("--ascii", action="store_true", help="ASCII only (no block characters)")
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--size", help="force COLSxROWS, e.g. 120x40")
    a = ap.parse_args(argv)

    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        a.ascii = True
    color = not a.no_color and "NO_COLOR" not in os.environ
    if a.size:
        cols, rows = (int(v) for v in a.size.lower().split("x"))
    else:
        ts = shutil.get_terminal_size((100, 32))
        cols, rows = min(ts.columns, 160), min(ts.lines - 1, 52)
    if cols < 40 or rows < 14:
        print("RADOME")
        return 0
    scene = Scene(cols, rows, color=color, ascii_only=a.ascii)

    if a.static or not sys.stdout.isatty():
        lines = scene.render(final_state(scene))
        sys.stdout.write(("\x1b[0m\n" if color else "\n").join(lines) + ("\x1b[0m\n" if color else "\n"))
        return 0

    speed = 2.0 if a.fast else 1.0
    frame = 1.0 / max(5, min(60, a.fps))
    with Terminal() as term:
        start = last = time.perf_counter()
        phase = -math.pi / 2  # start with wings down: the first beat is an upstroke
        try:
            while True:
                now = time.perf_counter()
                t = (now - start) * speed
                dt = (now - last) * speed
                last = now
                st = state_at(scene, t, phase)
                phase += 2 * math.pi * st["freq"] * dt
                if st["done"] or term.key_pressed():
                    break
                draw(scene.render(st), color)
                spare = frame - (time.perf_counter() - now)
                if spare > 0:
                    time.sleep(spare)
        except KeyboardInterrupt:
            pass
        draw(scene.render(final_state(scene)), color)
        sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
