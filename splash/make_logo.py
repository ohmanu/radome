"""Generate docs/brand/logo.svg from the splash eagle geometry (single source of truth)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import radome_splash as R  # noqa: E402

S, OX, OY = 0.36, 20.0, -10.0


def pts(poly):
    return " ".join(f"{x * S + OX:.1f},{y * S + OY:.1f}" for x, y in poly)


def hatch(poly, cid, step=3.2):
    xs = [x * S + OX for x, _ in poly]
    ys = [y * S + OY for _, y in poly]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    lines, x = [], x0 - (y1 - y0)
    while x < x1:
        lines.append(f'<line x1="{x:.1f}" y1="{y0:.1f}" x2="{x + (y1 - y0):.1f}" y2="{y1:.1f}"/>')
        x += step
    return (f'<clipPath id="{cid}"><polygon points="{pts(poly)}"/></clipPath>'
            f'<polygon points="{pts(poly)}" fill="#D6FFE2"/>'
            f'<g clip-path="url(#{cid})" stroke="#1C6B3A" stroke-width=".7">{"".join(lines)}</g>')


svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 170" role="img" aria-labelledby="t">
  <title id="t">RADOME</title>
  <defs>
    <linearGradient id="dome" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="#33FF66" stop-opacity="0"/><stop offset="1" stop-color="#33FF66" stop-opacity=".85"/>
    </linearGradient>
    <radialGradient id="sweep" cx="120" cy="112" r="96" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#33FF66" stop-opacity="0"/><stop offset="1" stop-color="#33FF66" stop-opacity=".28"/>
    </radialGradient>
    <linearGradient id="wing" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#11803C"/><stop offset=".6" stop-color="#1FB450"/><stop offset="1" stop-color="#33FF66"/>
    </linearGradient>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="1.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <rect width="240" height="170" rx="10" fill="#050A07"/>
  <path d="M24 112 A96 96 0 0 1 216 112" fill="none" stroke="url(#dome)" stroke-width="2" filter="url(#glow)"/>
  <path d="M44 112 A76 76 0 0 1 196 112" fill="none" stroke="#1C3326" stroke-width="1" stroke-dasharray="2 4"/>
  <path d="M120 112 L120 16 A96 96 0 0 1 187.9 44.1 Z" fill="url(#sweep)"/>
  <line x1="16" y1="112" x2="224" y2="112" stroke="#33FF66" stroke-width="1.3" filter="url(#glow)"/>
  <g filter="url(#glow)">
    <polygon points="{pts(R.FAR_WING)}" fill="#0E6A33"/>
    <polygon points="{pts(R.NEAR_WING)}" fill="url(#wing)"/>
    <polygon points="{pts(R.NEAR_COVERT)}" fill="#33FF66" opacity=".35"/>
    <polygon points="{pts(R.BODY)}" fill="#169445"/>
    {hatch(R.TAIL, "ct")}
    {hatch(R.HEAD, "ch", 2.4)}
    <polygon points="{pts(R.BEAK)}" fill="#FFB000"/>
  </g>
  <text x="120" y="146" text-anchor="middle" font-family="'Chakra Petch','Orbitron','Segoe UI',sans-serif" font-weight="700" font-size="24" letter-spacing="8" fill="#D6FFE2" filter="url(#glow)">RADOME</text>
  <rect x="64" y="153" width="112" height="1.4" fill="#33FF66"/>
</svg>
'''
out = Path(__file__).resolve().parents[1] / "docs" / "brand" / "logo.svg"
out.write_text(svg, encoding="utf-8")
print(out)
