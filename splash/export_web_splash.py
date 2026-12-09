"""Embed the real splash buffer in docs/design/radome-propuesta.html.

    py splash/export_web_splash.py

Writes the final frame of radome_splash.Panel for each mode (half, braille, ascii) plus
the row layout the web player needs to replay the same sequence. Tones are packed as one
base-36 digit (0 ink .. z paper). Re-run after changing the terminal logo.
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import radome_splash as R  # noqa: E402

PAGE = HERE.parent / "docs" / "design" / "radome-propuesta.html"
DIG = "0123456789abcdefghijklmnopqrstuvwxyz"


def pack(t):
    return DIG[max(0, min(35, round(t * 35)))]


def export(mode, cols=120, rows=46):
    p = R.Panel(cols, rows, color=mode != "ascii", mode=mode)
    buf = p.final()
    out = [{"c": "".join(ch for ch, *_ in row),
            "f": "".join(pack(fg) for _, fg, _, _ in row),
            "b": "".join(pack(bg) for _, _, bg, _ in row),
            "w": "".join("1" if b else "0" for *_, b in row)} for row in buf]
    line = out[p.check_r]["c"]
    spans = []
    for name, st in R.CHECKS:
        i = line.find(name.split()[0])
        j = line.find(st, i) + len(st)
        spans.append([i, j])
    return {"rows": out, "ey": p.ey, "er": p.er, "motto": p.motto_r, "check": p.check_r, "spans": spans}


def main():
    data = {m: export(m) for m in ("half", "braille", "ascii")}
    js = "const SPLASH=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";"
    html = PAGE.read_text(encoding="utf-8")
    html, n = re.subn(r"/\*SPLASH:BEGIN\*/.*?/\*SPLASH:END\*/", lambda m: "/*SPLASH:BEGIN*/" + js + "/*SPLASH:END*/",
                      html, flags=re.S)
    assert n == 1, "markers not found"
    PAGE.write_text(html, encoding="utf-8")
    print(f"{PAGE.name}: splash embebido ({len(js) // 1024} KB)")


if __name__ == "__main__":
    main()
