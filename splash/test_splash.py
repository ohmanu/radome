"""Tests of the splash: python -m unittest discover -s splash"""
import io
import os
import struct
import sys
import unittest
import zlib
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import radome_splash as S  # noqa: E402


def png_size(data):
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    return struct.unpack(">II", data[16:24])


class SplashTest(unittest.TestCase):
    def test_splash_fits(self):
        iw, ih = png_size(S.LOGO.read_bytes())
        for cols, rows, ratio in [(131, 33, 2.69), (80, 23, 2.08), (200, 60, 2.2), (40, 12, 2.0)]:
            lay = S.Layout(cols, rows, ratio, iw, ih)
            self.assertLessEqual(lay.left + lay.w, cols)
            self.assertLessEqual(lay.top + lay.h, rows)
            self.assertLess(lay.park[1], cols)
            # The image keeps its shape once drawn with those cells.
            self.assertAlmostEqual(lay.w / (lay.h * ratio), iw / ih, delta=0.12)

    def test_eye_tile_glows_and_settles(self):
        lay = S.Layout(131, 33, 2.69, *png_size(S.LOGO.read_bytes()))
        eye = S.Eye(lay)
        self.assertTrue(eye.ok)
        self.assertGreaterEqual(eye.col, lay.left)
        self.assertLessEqual(eye.col + eye.cols, lay.left + lay.w)
        self.assertEqual(png_size(eye.frame(0)), (eye.w, eye.h))

        def pixels(data):
            raw = zlib.decompress(data[33:-12][8:])          # IDAT body after IHDR
            return [b for i, b in enumerate(raw) if i % (eye.w * 3 + 1)]

        self.assertGreater(sum(pixels(eye.frame(1.0))), sum(pixels(eye.frame(0))))

    def test_pulses(self):
        self.assertEqual(S.intensity(0), 0)
        self.assertAlmostEqual(S.intensity(0.45), 1.0)
        self.assertEqual(S.intensity(S.PULSES[-1][1]), 0)

    def test_other_terminals_get_one_line(self):
        out = io.StringIO()
        with mock.patch.dict(os.environ, {"RADOME": ""}), mock.patch.object(sys, "stdout", out):
            self.assertEqual(S.main([]), 0)
        self.assertEqual(out.getvalue(), "RADOME // COMMAND THE SWARM\n")


if __name__ == "__main__":
    unittest.main()
