#!/usr/bin/env python3
"""RADOME splash: a phosphor-green CRT boots, a bald eagle takes off from the radar field,
banks into a soaring glide and the brand decrypts beneath it.

The eagle is geometry, not hand-drawn frames: a three-quarter view of a soaring eagle
(long near wing with splayed primaries, foreshortened far wing, white hatched head and
fanned tail) deformed by flap, finger flutter and banking, then rasterised into characters
with 2x4 sub-sampling per cell. Edge cells get glyphs that follow the edge; interiors get
per-part feather textures.

Effects: CRT power-on, typed boot log, scan-in, radar sweep with phosphor decay and
blips, perspective grid, drifting clouds, wind streaks, lift-off dust burst, phosphor
afterglow trails on the wings, banking glide, decrypting title, typed tagline.

Standard library only. Python 3.9+.

    python radome_splash.py [--fast] [--static] [--no-color] [--ascii] [--fps N] [--size CxR]

Any key skips to the final frame. NO_COLOR is honoured.
"""
from __future__ import annotations

import argparse
import math
import os
import random
import shutil
import sys
import time

# --------------------------------------------------------------------------- palette
# Monochrome phosphor (P1-style green) with amber as the only accent.
DEEP = (6, 46, 24)
DIM = (16, 110, 52)
PHOS = (51, 255, 102)
HOT = (214, 255, 226)
AMBER = (255, 176, 0)
MUTED = (96, 150, 116)


def mix(a, b, t):
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    return (int(a[0] + (b[0] - a[0]) * t), int(a[1] + (b[1] - a[1]) * t), int(a[2] + (b[2] - a[2]) * t))


def phos(i):
    """Phosphor ramp: 0 = off, ~0.35 = dim, 0.75 = nominal green, 1 = white-hot."""
    i = 0.0 if i < 0 else 1.0 if i > 1 else i
    if i < 0.12:
        return mix((0, 0, 0), DEEP, i / 0.12)
    if i < 0.35:
        return mix(DEEP, DIM, (i - 0.12) / 0.23)
    if i < 0.75:
        return mix(DIM, PHOS, (i - 0.35) / 0.4)
    return mix(PHOS, HOT, (i - 0.75) / 0.25)


def clamp01(t):
    return 0.0 if t < 0 else 1.0 if t > 1 else t


def ease_in_out(t):
    t = clamp01(t)
    return t * t * (3 - 2 * t)


def ease_out(t):
    return 1 - (1 - clamp01(t)) ** 3


def h32(a, b):
    """Cheap deterministic hash -> [0, 1)."""
    x = (a * 374761393 + b * 668265263) & 0xFFFFFFFF
    x = ((x ^ (x >> 13)) * 1274126177) & 0xFFFFFFFF
    return (x ^ (x >> 16)) / 4294967296.0


# --------------------------------------------------------------------------- eagle geometry
# Traced from a soaring bald eagle in three-quarter view (head left, near wing up-right).
# Units are reference-image pixels; the eagle flies towards the left.
NEAR_WING = [(250, 140), (290, 120), (340, 100), (390, 88), (430, 80), (462, 75),
             (505, 76), (470, 93),      # primary 1 tip, notch
             (518, 100), (475, 106),    # primary 2
             (515, 113), (472, 118),    # primary 3
             (505, 126), (465, 128),    # primary 4
             (490, 138), (455, 138),    # primary 5
             (420, 146), (385, 156), (352, 170), (328, 190), (305, 205), (270, 188)]
NEAR_COVERT = [(252, 142), (290, 120), (340, 100), (390, 88), (432, 81), (440, 96), (400, 108),
               (360, 123), (322, 141), (292, 160)]
FAR_WING = [(242, 152), (190, 146), (140, 146), (115, 150),
            (48, 157), (108, 164),      # primary 1 tip, notch
            (34, 176), (102, 176),      # primary 2
            (38, 192), (104, 186),      # primary 3
            (58, 201), (110, 195),      # primary 4
            (82, 211), (124, 205),      # primary 5
            (150, 212), (165, 207), (182, 213), (200, 208), (220, 212), (245, 200), (258, 182)]
FAR_COVERT = [(242, 152), (190, 146), (140, 146), (115, 150), (121, 163), (160, 166), (200, 169), (238, 172)]
BODY = [(225, 140), (265, 134), (310, 150), (340, 188), (336, 214), (300, 216), (255, 192), (215, 172)]
TAIL = [(300, 212), (335, 210), (368, 226), (386, 242), (382, 262), (370, 274), (345, 282),
        (318, 272), (300, 250), (296, 230)]
HEAD = [(190, 121), (212, 118), (232, 126), (245, 140), (246, 153), (225, 172), (210, 165),
        (200, 150), (193, 135)]
BEAK = [(193, 121), (184, 122), (178, 128), (181, 133), (187, 131), (195, 136)]
BROW = [(194, 124), (213, 121), (216, 125), (196, 128)]      # heavy brow ridge: the fierce look
EYE = [(202, 127), (210, 127), (210, 133), (202, 133)]
NEAR_TIPS = {(505, 76), (518, 100), (515, 113), (505, 126), (490, 138)}
FAR_TIPS = {(48, 157), (34, 176), (38, 192), (58, 201), (82, 211)}
SHOULDER = {-1: (238.0, 166.0), 1: (292.0, 150.0)}   # far wing, near wing
REACH = {-1: 205.0, 1: 228.0}

_ALL = NEAR_WING + FAR_WING + TAIL + HEAD + BEAK
MINX, MAXX = min(p[0] for p in _ALL), max(p[0] for p in _ALL)
MINY, MAXY = min(p[1] for p in _ALL), max(p[1] for p in _ALL)
CX, CY = (MINX + MAXX) / 2.0, (MINY + MAXY) / 2.0
EAGLE_W, EAGLE_H = MAXX - MINX, MAXY - MINY

FW, FW_COV, NW, NW_COV, BODY_L, TAIL_L, HEAD_L, BEAK_L, BROW_L, EYE_L = range(1, 11)
SMALL = (BEAK_L, BROW_L, EYE_L)
RAMP = " .,:;-=+*#%@"
WINGS = (FW, FW_COV, NW, NW_COV)


class Pose:
    __slots__ = ("phase", "amp", "bias", "fold", "bank", "flutter", "t")

    def __init__(self, phase=0.0, amp=0.0, bias=0.0, fold=0.0, bank=0.0, flutter=0.0, t=0.0):
        self.phase, self.amp, self.bias, self.fold = phase, amp, bias, fold
        self.bank, self.flutter, self.t = bank, flutter, t


def wing_point(x, y, side, p: Pose, finger=-1):
    """Flap a wing point about its shoulder; outer points lag (flex); primaries flutter."""
    sx, sy = SHOULDER[side]
    dx, dy = x - sx, y - sy
    t = min(1.0, abs(dx) / REACH[side])
    theta = p.bias + p.amp * math.sin(p.phase - 0.9 * t)
    if finger >= 0:
        theta += p.flutter * math.sin(p.t * 23.0 + finger * 1.7)
    k = 1.0 - p.fold * max(0.0, math.cos(p.phase - 0.9 * t)) * t * 0.22
    nx = sx + dx * (0.55 + 0.45 * math.cos(theta)) * k
    ny = sy + dy - abs(dx) * math.sin(theta) * (0.75 if side > 0 else 0.45) * k
    return nx, ny


def eagle_parts(p: Pose):
    def wing(poly, side, tips):
        out, i = [], 0
        for x, y in poly:
            if (x, y) in tips:
                out.append(wing_point(x, y, side, p, i))
                i += 1
            else:
                out.append(wing_point(x, y, side, p))
        return out

    parts = [
        (FW, wing(FAR_WING, -1, FAR_TIPS)), (FW_COV, wing(FAR_COVERT, -1, ())),
        (NW, wing(NEAR_WING, 1, NEAR_TIPS)), (NW_COV, wing(NEAR_COVERT, 1, ())),
        (BODY_L, BODY), (TAIL_L, TAIL), (HEAD_L, HEAD), (BROW_L, BROW), (EYE_L, EYE), (BEAK_L, BEAK),
    ]
    if p.bank:
        cb, sb = math.cos(p.bank), math.sin(p.bank)
        parts = [(lab, [(CX + (x - CX) * cb - (y - CY) * sb, CY + (x - CX) * sb + (y - CY) * cb) for x, y in poly])
                 for lab, poly in parts]
    return parts


def wing_angles(p: Pose):
    """Screen-space direction (radians) of each wing, shoulder side to tip."""
    fa, fb = wing_point(140, 150, -1, p), wing_point(40, 180, -1, p)
    na, nb = wing_point(390, 92, 1, p), wing_point(512, 105, 1, p)
    return (math.atan2(fb[1] - fa[1], fb[0] - fa[0]) + p.bank,
            math.atan2(nb[1] - na[1], nb[0] - na[0]) + p.bank)


def stroke_for_angle(a):
    d = math.degrees(a) % 180
    if d < 22 or d >= 158:
        return "-"
    if d < 68:
        return "\\"
    if d < 112:
        return "|"
    return "/"


# --------------------------------------------------------------------------- raster
class Raster:
    """Label buffer with 2 x 4 square sub-samples per terminal cell."""

    SX, SY = 2, 4

    def __init__(self, cols, rows):
        self.cols, self.rows = cols, rows
        self.w, self.h = cols * self.SX, rows * self.SY
        self.buf = bytearray(self.w * self.h)
        self._zero = bytes(len(self.buf))

    def clear(self):
        self.buf[:] = self._zero

    def fill_polygon(self, pts, label):
        n = len(pts)
        ys = [q[1] for q in pts]
        y0 = max(0, int(math.floor(min(ys))))
        y1 = min(self.h - 1, int(math.ceil(max(ys))))
        if y1 < y0:
            return
        edges = [(pts[i], pts[(i + 1) % n]) for i in range(n)]
        lab = bytes([label])
        for y in range(y0, y1 + 1):
            yc = y + 0.5
            xs = [ax + (yc - ay) * (bx - ax) / (by - ay)
                  for (ax, ay), (bx, by) in edges if (ay <= yc < by) or (by <= yc < ay)]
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
        base = r * self.SY * self.w + c * self.SX
        w, b = self.w, self.buf
        return (b[base], b[base + 1], b[base + w], b[base + w + 1],
                b[base + 2 * w], b[base + 2 * w + 1], b[base + 3 * w], b[base + 3 * w + 1])


SUB_X = (-0.25, 0.25) * 4
SUB_Y = (-0.75, -0.75, -0.25, -0.25, 0.25, 0.25, 0.75, 0.75)


def edge_glyph(sub):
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
    ang = math.degrees(math.atan2(gy, gx * 2.0)) % 180
    if ang < 22.5 or ang >= 157.5:
        return "|" if n >= 4 else ("(" if gx > 0 else ")")
    if 67.5 <= ang < 112.5:
        return ("_" if gy > 0 else "-") if n <= 4 else "="
    return "/" if (gx > 0) == (gy > 0) else "\\"


# --------------------------------------------------------------------------- text
FONT = {
    "R": ["█████ ", "██  ██", "█████ ", "██ ██ ", "██  ██"],
    "A": [" ████ ", "██  ██", "██████", "██  ██", "██  ██"],
    "D": ["█████ ", "██  ██", "██  ██", "██  ██", "█████ "],
    "O": [" ████ ", "██  ██", "██  ██", "██  ██", " ████ "],
    "M": ["██   ██", "███ ███", "██ █ ██", "██   ██", "██   ██"],
    "E": ["██████", "██    ", "█████ ", "██    ", "██████"],
}
TAGLINE = "C O M M A N D   T H E   S W A R M"
GLITCH = "#%&@$*+=?/\\<>[]{}01"
BOOT = [
    ("RADOME/BIOS 0.1 .... PHOSPHOR P1 ", "OK"),
    ("MEMORY CHECK ................... ", "640K OK"),
    ("RADAR ARRAY .................... ", "ONLINE"),
    ("AGENT MESH .. claude codex copilot ", "LINKED"),
    ("KNOWLEDGE INDEX ................ ", "READY"),
    ("> rad launch", ""),
]
CLOUDS = [
    ["   .--.   ", " .(    ). ", "(___.__)_)"],
    ["  _  _     ", " ( `   )_  ", "(    )   `)", " `--'`-'--' "],
    ["   .-~~-.  ", "  (      ) ", "(__________)"],
]


def banner(word="RADOME", gap=2):
    rows = ["" for _ in range(5)]
    for i, ch in enumerate(word):
        for r in range(5):
            rows[r] += FONT[ch][r] + (" " * gap if i < len(word) - 1 else "")
    return rows


# --------------------------------------------------------------------------- timeline
T_POWER, T_BOOT, T_SCAN = 0.35, 1.3, 0.45
T_TAKEOFF, T_SETTLE, T_GLIDE, T_TITLE = 2.7, 1.3, 0.8, 1.7
E_SCENE = T_BOOT
E_LIFT = T_BOOT + T_SCAN
E_TAKEOFF = E_LIFT + T_TAKEOFF
E_SETTLE = E_TAKEOFF + T_SETTLE
E_GLIDE = E_SETTLE + T_GLIDE
E_END = E_GLIDE + T_TITLE


# --------------------------------------------------------------------------- scene
class Scene:
    def __init__(self, cols, rows, color=True, ascii_only=False):
        self.cols, self.rows = cols, rows
        self.color, self.ascii_only = color, ascii_only
        self.ras = Raster(cols, rows)
        self.rng = random.Random(7)
        self.text_rows = banner()
        if len(self.text_rows[0]) > cols - 4:
            self.text_rows = banner(gap=1)
        self.text_w = len(self.text_rows[0])
        self.show_text = self.text_w <= cols - 2 and rows >= 22
        text_block = 9 if self.show_text else 0
        # Eagle and title form one group: the eagle glides right above the word, its tail
        # brushing the top of the letters, and the group sits centred on screen.
        max_eagle_rows = rows - text_block - 2.5
        span_cols = min(cols * 0.8, max_eagle_rows * 2.0 * EAGLE_W / (EAGLE_H * 1.12))
        if self.show_text:
            span_cols = min(span_cols, max(self.text_w * 1.75, 50))
        self.k = span_cols * Raster.SX / EAGLE_W          # sub-samples per reference pixel
        eagle_rows = EAGLE_H * self.k / Raster.SY
        overlap = 2 if self.show_text else 0               # tail and belly sit over the letters
        group = eagle_rows + text_block - overlap
        top = max(1.0, (rows - group) / 2.0 - 1.0)
        self.final_cx = cols * Raster.SX / 2.0
        self.final_cy = top * Raster.SY + (CY - MINY) * self.k
        tail_row = int(math.ceil((self.final_cy + (MAXY - CY) * self.k) / Raster.SY))
        self.text_top = min(rows - text_block + 1, tail_row - overlap)
        self.horizon = max(4, self.text_top - 1 if self.show_text else tail_row - 1)
        self.text_left = (cols - self.text_w) // 2
        self.dome_cx = cols / 2.0
        self.dome_rx = min(cols * 0.48, span_cols * 0.62)
        self.dome_ry = max(3.0, self.horizon - 0.6)
        self.blips = []
        for _ in range(7):
            a, r = self.rng.uniform(0.2, math.pi - 0.2), self.rng.uniform(0.35, 0.9)
            self.blips.append((a, int(self.dome_cx + math.cos(a) * r * self.dome_rx),
                               int(self.horizon - math.sin(a) * r * self.dome_ry)))
        self.clouds = [(self.rng.uniform(0, cols), self.rng.uniform(0, self.horizon), CLOUDS[i % 3],
                        self.rng.uniform(0.5, 1.0)) for i in range(max(3, cols // 28))]
        n = cols * rows
        self.glow = [0.0] * n
        self.gchar = [" "] * n
        self.particles = []
        self.lifted = False

    # ------------------------------------------------------------------ state
    def state_at(self, t, phase):
        k = self.k
        st = dict(t=t, eagle=t >= E_LIFT - 0.1, trail=False, sweep=(t * 2.2) % (2 * math.pi),
                  reveal=0.0, cx=self.final_cx, flutter=0.0, bank=0.0, fold=1.0, done=t >= E_END,
                  climb=0.0, wind=0.0, final=False)
        hz_y = (self.horizon + 0.5) * Raster.SY
        if t < E_TAKEOFF:
            p = ease_in_out((t - E_LIFT) / T_TAKEOFF) if t >= E_LIFT else 0.0
            st.update(s=0.2 + 0.8 * p, amp=math.radians(50), bias=math.radians(5), freq=3.0,
                      trail=t >= E_LIFT, wind=1.0 if t >= E_LIFT else 0.0, climb=p,
                      bank=0.06 * math.sin(t * 4.0))
            st["cy"] = hz_y + (self.final_cy - hz_y) * p
            # enters low on the right and sweeps left as it climbs (it flies head-first)
            st["cx"] = self.final_cx + k * 150 * (1 - p) ** 1.5
        elif t < E_SETTLE:
            p = ease_out((t - E_TAKEOFF) / T_SETTLE)
            st.update(s=1.0, cy=self.final_cy, amp=math.radians(50) * (1 - p), bias=math.radians(5) * (1 - p),
                      freq=3.0 - 1.5 * p, fold=1 - p, trail=p < 0.8, wind=1.0 - 0.5 * p, climb=1.0,
                      flutter=0.07 * p, bank=0.12 * math.sin((t - E_TAKEOFF) * 4.0) * (1 - 0.6 * p))
        else:
            p = clamp01((t - E_SETTLE) / (E_END - E_SETTLE))
            fade = 1 - ease_out(p)
            st.update(s=1.0, amp=0.0, bias=0.0, freq=0.0, fold=0.0, wind=0.5 * fade, climb=1.0,
                      flutter=0.07 * fade, bank=0.045 * math.sin((t - E_SETTLE) * 3.0) * fade)
            st["cy"] = self.final_cy + k * 5.0 * math.sin((t - E_SETTLE) * 3.4) * fade
        st["cy"] += k * 7.0 * st["amp"] * math.sin(phase)
        st["phase"] = phase
        st["grid_shift"] = t * 2.0 * (1 - ease_out((t - E_TAKEOFF) / (T_SETTLE + T_GLIDE)))
        st["intro"] = clamp01((t - E_SCENE) / T_SCAN)
        if t >= E_GLIDE - 0.2:
            st["reveal"] = clamp01((t - E_GLIDE + 0.2) / T_TITLE)
        return st

    def final_state(self):
        return dict(t=99.0, eagle=True, trail=False, sweep=None, reveal=1.0, cx=self.final_cx, cy=self.final_cy,
                    s=1.0, amp=0.0, bias=0.0, fold=0.0, flutter=0.0, bank=0.0, phase=0.0, freq=0.0,
                    grid_shift=0.0, intro=1.0, climb=1.0, wind=0.0, done=True, final=True)

    # ------------------------------------------------------------------ particles
    def step_particles(self, st, dt):
        rng, cols, hz = self.rng, self.cols, self.horizon
        if st["t"] >= E_LIFT and not self.lifted:
            self.lifted = True
            cx = st["cx"] / Raster.SX
            for _ in range(80):
                a = rng.uniform(math.pi * 1.05, math.pi * 1.95)
                v = rng.uniform(6, 28)
                self.particles.append([cx + rng.uniform(-4, 4), hz - 0.2, math.cos(a) * v * 1.7,
                                       math.sin(a) * v * 0.55, rng.uniform(0.5, 1.3), "dust"])
        if st["wind"] > 0:
            for _ in range(int(55 * st["wind"] * dt + rng.random())):
                if st["climb"] < 0.98:     # climbing: streaks fall past the camera
                    self.particles.append([rng.uniform(0, cols), rng.uniform(-2, hz * 0.5), 0.0,
                                           rng.uniform(30, 55), rng.uniform(0.3, 0.6), "fall"])
                else:                      # gliding: air flows past, eagle heads left
                    self.particles.append([cols + 2.0, rng.uniform(0, hz - 1), -rng.uniform(60, 110), 0.0,
                                           rng.uniform(0.5, 1.0), "flow"])
        alive = []
        for q in self.particles:
            q[0] += q[2] * dt
            q[1] += q[3] * dt
            if q[5] == "dust":
                q[3] += 30 * dt
            q[4] -= dt
            if q[4] > 0 and -4 < q[0] < cols + 4 and -3 < q[1] < self.rows:
                alive.append(q)
        self.particles = alive

    def particle_layer(self):
        cells = {}
        hz = self.horizon
        for x, y, vx, vy, life, kind in self.particles:
            c, r = int(x), int(y)
            if kind == "dust":
                if r <= hz:
                    cells[(c, r)] = ("*" if life > 0.85 else "." if life < 0.35 else "`", phos(0.3 + life * 0.5))
            elif kind == "fall":
                if r < hz:
                    cells[(c, r)] = ("|" if life > 0.4 else ":", phos(0.2 + life * 0.5))
                    if r >= 1:
                        cells.setdefault((c, r - 1), ("'", phos(0.15 + life * 0.3)))
            elif r < hz:
                for j in range(3):
                    cells.setdefault((c + j, r), ("~" if j == 0 else "-", phos(0.18 + life * 0.35 - j * 0.06)))
        return cells

    # ------------------------------------------------------------------ background
    def background(self, c, r, st):
        hz, t, intro = self.horizon, st["t"], st["intro"]
        if r < hz:
            rx, ry = self.dome_rx, self.dome_ry
            dx = (c + 0.5 - self.dome_cx) / rx
            dy = (hz - r - 0.5) / ry
            e = math.hypot(dx, dy)
            if e > 0:
                gx, gy = dx / rx / e, dy / ry / e
                if abs(e - 1.0) < 0.5 * math.hypot(gx, gy):
                    slope = abs(gx / gy) * 0.5 if gy else 9.0
                    ch = ("_" if dy > 0 else "-") if slope < 0.35 else "|" if slope > 2.5 else ("/" if dx < 0 else "\\")
                    return ch, phos(0.5 * intro)
            sweep = st["sweep"]
            if e < 0.97 and sweep is not None and intro > 0:
                diff = (sweep - math.atan2(dy, dx)) % (2 * math.pi)
                if diff < 0.04 + 0.5 / max(1.0, e * rx):
                    return ("#" if e > 0.2 else "+"), phos(0.95 * intro)
                if diff < 1.1 and h32(c, r) < 0.5 * (1.1 - diff):
                    return ("." if diff > 0.4 else ":"), phos((0.6 - diff * 0.45) * intro)
            if h32(c * 7 + 3, r * 13 + 1) < 0.013:
                v = h32(c, r * 3)
                tw = 0.5 + 0.5 * math.sin(t * 3.0 + v * 900)
                return ("*" if v < 0.15 else "+" if v < 0.35 else "."), phos((0.15 + 0.35 * tw) * intro)
            return " ", None
        if r == hz:
            return ("=", phos(0.85 * intro)) if intro > 0 else (" ", None)
        depth = r - hz
        if depth <= 1:
            return " ", None
        gs = st["grid_shift"]
        on_h = math.floor(10.0 / (depth - 0.5) + gs) != math.floor(10.0 / (depth + 0.5) + gs)
        wx = (c + 0.5 - self.cols / 2.0) / depth * 0.45
        on_v = abs(wx - round(wx)) < 0.225 / depth
        lvl = (0.22 + 0.3 * min(1.0, depth / 8.0)) * intro
        if on_v:
            return ("|" if abs(wx) < 0.6 else ("/" if wx < 0 else "\\")), phos(lvl + 0.08)
        if on_h:
            return "_", phos(lvl)
        return " ", None

    def cloud_layer(self, st):
        cells = {}
        if st["final"]:
            return cells
        hz = self.horizon
        for x0, y0, art, depth in self.clouds:
            y = (y0 + st["climb"] * hz * 1.6 * depth) % (hz + 4) - 3
            x = (x0 + st["t"] * 4.0 * depth) % (self.cols + 14) - 12
            lvl = (0.18 + 0.2 * depth) * st["intro"]
            for i, line in enumerate(art):
                r = int(y) + i
                if 0 <= r < hz:
                    for j, ch in enumerate(line):
                        if ch != " ":
                            cells[(int(x) + j, r)] = (ch, phos(lvl))
        return cells

    # ------------------------------------------------------------------ eagle texture
    def _lab(self, c, r):
        """Label at the centre of a cell (0 outside the eagle)."""
        if 0 <= c < self.cols and 0 <= r < self.rows:
            ras = self.ras
            return ras.buf[(r * Raster.SY + 2) * ras.w + c * Raster.SX]
        return 0

    def _depth(self, c, r, dr, group):
        """How many cells you can step (up or down) and stay inside `group` (max 4)."""
        for k in range(1, 5):
            if self._lab(c, r + dr * k) not in group:
                return k
        return 5

    def eagle_cell(self, label, c, r):
        """Tonal shading -> (luminance 0..1, colour). Dark bald-eagle wings with a lit leading
        edge and faint feather striation; white head and tail with volume; amber beak and eye."""
        noise = (h32(c * 3 + 1, r * 5 + 7) - 0.5) * 0.06
        if label in WINGS:
            up = self._depth(c, r, -1, WINGS)
            down = self._depth(c, r, 1, WINGS)
            far = label in (FW, FW_COV)
            l = 0.3 if far else 0.4
            if label in (FW_COV, NW_COV):
                l += 0.07
            l += (0.22, 0.14, 0.07, 0.03, 0.0)[min(up, 5) - 1]     # leading edge catches the light
            if down == 1:
                l -= 0.07                                          # trailing edge in shade
            if label in (FW, NW):
                a = self._feather[0 if far else 1]
                l += 0.07 * math.sin((c * math.cos(a) + r * 2.0 * math.sin(a)) * 2.1)
            l += noise
            return l, phos(0.1 + l * 0.9)
        if label == BODY_L:
            l = 0.34 + (0.12 if self._depth(c, r, -1, (BODY_L,)) == 1 else 0) + noise
            return l, phos(0.1 + l * 0.9)
        if label in (HEAD_L, TAIL_L):
            group = (HEAD_L, TAIL_L, BROW_L, EYE_L, BEAK_L)
            below = self._depth(c, r, 1, group)
            l = 0.95 - (0.16 if below == 1 else 0.07 if below == 2 else 0.0) + noise
            if label == TAIL_L:
                l -= 0.06 * (0.5 + 0.5 * math.sin(c * 1.9))       # tail feather separations
            return l, phos(0.2 + l * 0.8)
        if label == BROW_L:
            return 0.62, phos(0.55)
        if label == EYE_L:
            return 1.0, AMBER
        if label == BEAK_L:
            l = 0.75 + noise
            return l, mix(DEEP, AMBER, 0.55 + 0.45 * l)
        return 0.5, phos(0.5)

    # ------------------------------------------------------------------ title
    def text_layer(self, st):
        cells = {}
        reveal, t = st["reveal"], st["t"]
        block = "#" if self.ascii_only else "█"
        shade = ":" if self.ascii_only else "░"
        w = self.text_w
        letters = set()
        for i, row in enumerate(self.text_rows):
            for j, ch in enumerate(row):
                if ch == " ":
                    continue
                lock = 0.08 + 0.55 * j / max(1, w - 1)       # decrypt left to right
                if reveal < lock - 0.3:
                    continue
                c, r = self.text_left + j, self.text_top + i
                letters.add((c, r))
                if reveal < lock:
                    g = GLITCH[int(h32(j * 31 + i, int(t * 30)) * len(GLITCH))]
                    cells[(c, r)] = (g, phos(0.45 + 0.35 * h32(j, int(t * 20))))
                else:
                    heat = clamp01(1 - (reveal - lock) * 6)
                    cells[(c, r)] = (block, phos(0.72 + 0.1 * (1 - i / 5) + 0.25 * heat))
        for (c, r) in list(cells):
            if cells[(c, r)][0] == block and (c + 1, r + 1) not in letters:
                cells[(c + 1, r + 1)] = (shade, phos(0.28))
        ul = int(w * clamp01((reveal - 0.55) / 0.2))
        for j in range(ul):
            cells[(self.text_left + j, self.text_top + 6)] = ("-", phos(0.5))
        tag = TAGLINE if len(TAGLINE) <= self.cols - 2 else "COMMAND THE SWARM"
        tl = (self.cols - len(tag)) // 2
        typed = int(len(tag) * clamp01((reveal - 0.7) / 0.28 + 1e-6))
        for j, ch in enumerate(tag[:typed]):
            if ch != " ":
                cells[(tl + j, self.text_top + 8)] = (ch, MUTED)
        if not st["final"] and 0 < typed and int(t * 4) % 2 == 0:
            cells[(tl + typed + (1 if typed == len(tag) else 0), self.text_top + 8)] = (block, PHOS)
        return cells

    def in_text_box(self, c, r):
        return (self.text_top - 1 <= r <= self.text_top + 8
                and self.text_left - 2 <= c <= self.text_left + self.text_w + 2)

    # ------------------------------------------------------------------ boot screen
    def render_boot(self, t):
        rows, cols = self.rows, self.cols
        grid = [[(" ", None)] * cols for _ in range(rows)]
        if t < T_POWER:                       # CRT power-on: a line, then the raster opens
            p = t / T_POWER
            mid = rows // 2
            if p < 0.45:
                half = int(cols / 2 * ease_out(p / 0.45))
                for c in range(max(0, cols // 2 - half), min(cols, cols // 2 + half + 1)):
                    grid[mid][c] = ("-" if abs(c - cols // 2) > 1 else "*", phos(1.0))
            else:
                hh = max(1, int(rows / 2 * ease_out((p - 0.45) / 0.55)))
                for r in range(max(0, mid - hh), min(rows, mid + hh + 1)):
                    lvl = 0.55 * (1 - abs(r - mid) / hh) + 0.1
                    for c in range(cols):
                        if h32(c, r + int(t * 60)) < 0.12:
                            grid[r][c] = (".", phos(lvl))
            return self._emit(grid)
        chars = int((t - T_POWER) * 260.0)
        for n, (line, status) in enumerate(BOOT):
            text = line + status
            shown = text[:max(0, chars)]
            r0 = 1 + n
            for j, ch in enumerate(shown):
                if 2 + j < cols:
                    grid[r0][2 + j] = (ch, AMBER if status and j >= len(line) else phos(0.8))
            chars -= len(text) + 5
            if chars < 0:
                cur = 2 + len(shown)
                if cur < cols and int(t * 8) % 2 == 0:
                    grid[r0][cur] = ("#" if self.ascii_only else "█", PHOS)
                break
        return self._emit(grid)

    def _emit(self, grid):
        out, cur = [], None
        for row in grid:
            line = []
            for ch, col in row:
                if self.color and col is not None and col != cur:
                    line.append("\x1b[38;2;%d;%d;%dm" % col)
                    cur = col
                line.append(ch)
            out.append("".join(line))
        return out

    # ------------------------------------------------------------------ frame
    def render(self, st, dt=0.0):
        t = st["t"]
        if t < E_SCENE and not st["final"]:
            return self.render_boot(t)
        cols, rows, ras = self.cols, self.rows, self.ras
        ras.clear()
        if st["eagle"]:
            pose = Pose(st["phase"], st["amp"], st["bias"], st["fold"], st["bank"], st["flutter"], t)
            ks = self.k * st["s"]
            for label, poly in eagle_parts(pose):
                ras.fill_polygon([((x - CX) * ks + st["cx"], (y - CY) * ks + st["cy"]) for x, y in poly], label)
            fa, na = wing_angles(pose)
            self._feather = (fa - math.pi / 2 - 0.35, na + math.pi / 2 - 0.7)
        if not st["final"]:
            self.step_particles(st, dt)
        pcells = {} if st["final"] else self.particle_layer()
        ccells = self.cloud_layer(st)
        tcells = self.text_layer(st) if self.show_text and st["reveal"] > 0 else {}
        text_on = bool(tcells)
        decay = math.exp(-dt / 0.14) if dt > 0 else 0.0
        scan_row = int(rows * st["intro"]) if st["intro"] < 1 else -1
        glow, gchar = self.glow, self.gchar

        grid = []
        for r in range(rows):
            if r > scan_row >= 0:
                grid.append([(" ", None)] * cols)
                continue
            if r == scan_row:
                grid.append([("=" if h32(c, int(t * 40)) < 0.7 else "-", phos(1.0)) for c in range(cols)])
                continue
            row = []
            for c in range(cols):
                idx = r * cols + c
                sub = ras.cell(c, r) if st["eagle"] else None
                if sub and any(sub):
                    counts = {}
                    for v in sub:
                        if v:
                            counts[v] = counts.get(v, 0) + 1
                    n = sum(counts.values())
                    label = max(counts, key=lambda k: ((k == EYE_L) or (k in SMALL and counts[k] >= 2), counts[k], k))
                    edge = n < 8
                    l, col = self.eagle_cell(label, c, r)
                    if label == EYE_L:
                        ch = "o"
                    elif label == BROW_L:
                        ch = "="
                    elif edge and label != BEAK_L:
                        ch = edge_glyph(sub)
                    else:
                        ch = RAMP[max(3, min(11, int(l * 11.99)))]
                    if st["trail"] and label in WINGS:
                        glow[idx], gchar[idx] = 1.0, ch
                    row.append((ch, col))
                    continue
                glow[idx] *= decay
                if (c, r) in tcells:
                    row.append(tcells[(c, r)])
                elif text_on and self.in_text_box(c, r):
                    row.append((" ", None))
                elif glow[idx] > 0.12:
                    g = glow[idx]
                    row.append((gchar[idx] if g > 0.4 else ".", phos(0.15 + 0.35 * g)))
                elif (c, r) in pcells:
                    row.append(pcells[(c, r)])
                elif (c, r) in ccells:
                    row.append(ccells[(c, r)])
                else:
                    row.append(self.background(c, r, st))
            grid.append(row)

        # radar blips flare when the sweep passes, then fade like phosphor
        if st["sweep"] is not None and st["intro"] > 0:
            for a, bc, br in self.blips:
                since = (st["sweep"] - a) % (2 * math.pi) / 2.2
                if since < 1.2 and 0 <= br < rows and 0 <= bc < cols and grid[br][bc][0] in " .:":
                    grid[br][bc] = ("o" if since < 0.25 else "+" if since < 0.7 else ".", phos(1.0 - since * 0.7))
        return self._emit(grid)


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
        cols, rows = min(ts.columns, 170), min(ts.lines - 1, 56)
    if cols < 40 or rows < 14:
        print("RADOME")
        return 0
    scene = Scene(cols, rows, color=color, ascii_only=a.ascii)

    if a.static or not sys.stdout.isatty():
        lines = scene.render(scene.final_state())
        sys.stdout.write(("\x1b[0m\n" if color else "\n").join(lines) + ("\x1b[0m\n" if color else "\n"))
        return 0

    speed = 2.0 if a.fast else 1.0
    frame = 1.0 / max(5, min(60, a.fps))
    with Terminal() as term:
        start = last = time.perf_counter()
        phase = -math.pi / 2                    # wings down: the first beat is an upstroke
        try:
            while True:
                now = time.perf_counter()
                t = (now - start) * speed
                dt = min(0.1, (now - last) * speed)
                last = now
                st = scene.state_at(t, phase)
                phase += 2 * math.pi * st["freq"] * dt
                if st["done"] or term.key_pressed():
                    break
                draw(scene.render(st, dt), color)
                spare = frame - (time.perf_counter() - now)
                if spare > 0:
                    time.sleep(spare)
        except KeyboardInterrupt:
            pass
        draw(scene.render(scene.final_state()), color)
        sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
