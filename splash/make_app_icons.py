"""Build the desktop app's images from docs/logos/logo.png (the eagle without the lettering).

    py splash/make_app_icons.py
    pnpm --filter @radome/desktop tauri icon src-tauri/icons/icon-source.png

  * apps/desktop/public/radome-mark.png: the eagle cropped to its artwork, MARK_H pixels
    tall (shown at ~40 px in the top left corner, sharp up to 3x screens), in ink like the
    rest of the e-ink interface: ink with alpha by darkness, so the head and tail take the
    colour of the paper they sit on.
  * apps/desktop/src-tauri/icons/icon-source.png: a 1024 x 1024 transparent square with the
    eagle filling it (a small margin, so it does not touch the edge of the taskbar button),
    raised until the top margin equals the side ones: centred, it looked low in the taskbar;
    `tauri icon` makes every size and icon.ico from it.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_logos import crop, ink_version, pad_square, read_png_rgba, resize, write_png_rgba  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "docs" / "logos" / "logo.png"
MARK = ROOT / "apps" / "desktop" / "public" / "radome-mark.png"
ICON = ROOT / "apps" / "desktop" / "src-tauri" / "icons" / "icon-source.png"
MARK_H = 144
ICON_SIDE = 1024
ICON_MARGIN = 0.03


def main():
    w, h, px = read_png_rgba(SRC)
    cw, ch, art = crop(w, h, px, pad=4)
    mw = round(cw * MARK_H / ch)
    write_png_rgba(MARK, mw, MARK_H, ink_version(mw, MARK_H, resize(cw, ch, art, mw, MARK_H)))
    print(f"{MARK.name}: {mw}x{MARK_H}")
    side, sq = pad_square(cw, ch, art, ICON_MARGIN, top=ICON_MARGIN)
    write_png_rgba(ICON, ICON_SIDE, ICON_SIDE, resize(side, side, sq, ICON_SIDE, ICON_SIDE))
    print(f"{ICON.name}: {ICON_SIDE}x{ICON_SIDE} (artwork {cw}x{ch})")


if __name__ == "__main__":
    sys.exit(main())
