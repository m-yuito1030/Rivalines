"""Lay the industry sprites out for a look: each design at stages 0..3 (the overlays put over the base), and the work part.
Usage: python3 tools/industry-3d/preview.py <atlas.png|webp> <industryDesigns.json> <out.png> [kind]
"""
import json
import sys

from PIL import Image

atlas = Image.open(sys.argv[1]).convert('RGBA')
meta = json.load(open(sys.argv[2]))
only = sys.argv[4] if len(sys.argv) > 4 else None
kinds = [k for k in meta if k not in ('sc', 'w', 'h', 'work') and (not only or k == only)]
CELL_W, CELL_H, AX, AY = 560, 620, 280, 440
rows = []
for kind in kinds:
    for d, frames in enumerate(meta[kind]):
        if frames[0]:
            rows.append((kind, d, frames))
out = Image.new('RGBA', (CELL_W * 5, CELL_H * max(1, len(rows))), (120, 150, 100, 255))


def paste(fr, ox, oy):
    x, y, w, h, ax, ay = fr
    out.alpha_composite(atlas.crop((x, y, x + w, y + h)), (ox + AX - ax, oy + AY - ay))


for r, (kind, d, frames) in enumerate(rows):
    for stage in range(4):
        for s in range(stage + 1):
            if frames[s]:
                paste(frames[s], stage * CELL_W, r * CELL_H)
    n = {'mine': 2, 'port': 2, 'mill': 4}.get(kind, 3)
    paste(frames[0], 4 * CELL_W, r * CELL_H)
    if meta['work'].get(str(n)):
        paste(meta['work'][str(n)], 4 * CELL_W, r * CELL_H)
out.convert('RGB').resize((out.width // 2, out.height // 2), Image.LANCZOS).save(sys.argv[3])
