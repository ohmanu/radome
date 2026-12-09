"""Build the terminal splash logos from docs/logos/radome-logo.png (the master logo).

    py splash/make_terminal_logo.py

The splash must start instantly with the standard library only, so the PNG is decoded and
resized once here:

  * splash/radome_logo.bin: the logo in colour on the splash paper, MAX_W pixels wide, as
    b"RDL2", width (u16), height (u16), zlib(RGB bytes). Half blocks and braille are drawn
    from it in any terminal.
  * splash/radome_logo_term.png: the same crop at IMG_W pixels, opaque on paper. RADOME's
    own terminals (xterm.js with the image addon) show it as an inline image (OSC 1337), at
    the screen's real resolution.
"""
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_logos import crop, on_paper, read_png_rgba, resize, write_png_rgba  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "docs" / "logos" / "radome-logo.png"
HERE = Path(__file__).resolve().parent
OUT = HERE / "radome_logo.bin"
IMG = HERE / "radome_logo_term.png"
PAPER = (244, 239, 227)                 # radome_splash.PAPER_RGB
MAX_W = 480
IMG_W = 880


def main():
    w, h, px = read_png_rgba(SRC)
    cw, ch, art = crop(w, h, px, pad=12)
    for width, write in ((MAX_W, "bin"), (IMG_W, "png")):
        ow, oh = width, round(ch * width / cw)
        rgb = on_paper(ow, oh, resize(cw, ch, art, ow, oh), PAPER)
        if write == "bin":
            OUT.write_bytes(b"RDL2" + struct.pack(">HH", ow, oh) + zlib.compress(bytes(rgb), 9))
            print(f"{OUT.name}: {ow}x{oh}, {OUT.stat().st_size // 1024} KB")
        else:
            write_png_rgba(IMG, ow, oh, rgb, channels=3)
            print(f"{IMG.name}: {ow}x{oh}, {IMG.stat().st_size // 1024} KB")


if __name__ == "__main__":
    sys.exit(main())
