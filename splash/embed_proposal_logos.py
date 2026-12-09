"""Embed the alpha logos into docs/design/radome-propuesta.html so the page works
standalone (downloaded, opened from GitHub, previewed as a static snapshot).

Images use <img data-logo="app|ink">; the data URIs live once between the
/*LOGOS:BEGIN*/ ... /*LOGOS:END*/ markers. Logos are halved (area average,
premultiplied alpha) to keep the page light.
"""
import base64
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "splash"))
from make_logos import read_png_rgba, write_png_rgba  # noqa: E402

HTML = ROOT / "docs/design/radome-propuesta.html"
LOGOS = {"app": "radome-logo.png", "ink": "radome-logo-ink.png"}


def halve(w, h, px):
    W, H = w // 2, h // 2
    out = bytearray(W * H * 4)
    for y in range(H):
        for x in range(W):
            acc = [0, 0, 0, 0]
            for dy in (0, 1):
                for dx in (0, 1):
                    i = ((2 * y + dy) * w + 2 * x + dx) * 4
                    a = px[i + 3]
                    acc[0] += px[i] * a
                    acc[1] += px[i + 1] * a
                    acc[2] += px[i + 2] * a
                    acc[3] += a
            o = (y * W + x) * 4
            if acc[3]:
                out[o:o + 3] = bytes(round(c / acc[3]) for c in acc[:3])
                out[o + 3] = round(acc[3] / 4)
    return W, H, out


def main():
    uris = {}
    tmp = ROOT / "splash" / ".logo-embed.png"
    for key, name in LOGOS.items():
        w, h, px = halve(*read_png_rgba(ROOT / "docs/logos" / name))
        write_png_rgba(tmp, w, h, px)
        uris[key] = "data:image/png;base64," + base64.b64encode(tmp.read_bytes()).decode()
        print(f"{key}: {w}x{h}, {tmp.stat().st_size // 1024} KB")
    tmp.unlink()
    s = HTML.read_text(encoding="utf-8")
    for key, name in LOGOS.items():
        s = s.replace(f'src="../logos/{name}"', f'data-logo="{key}"')
    block = "/*LOGOS:BEGIN*/const LOGOS=" + repr(uris).replace("'", '"') + ";" \
        "document.querySelectorAll('img[data-logo]').forEach(i=>i.src=LOGOS[i.dataset.logo]);/*LOGOS:END*/"
    if "/*LOGOS:BEGIN*/" in s:
        s = re.sub(r"/\*LOGOS:BEGIN\*/.*?/\*LOGOS:END\*/", lambda _: block, s, flags=re.S)
    else:
        s = s.replace("</body>", f"<script>{block}</script>\n</body>", 1)
    HTML.write_text(s, encoding="utf-8")
    print("embedded", s.count('data-logo="'), "images")


if __name__ == "__main__":
    main()
