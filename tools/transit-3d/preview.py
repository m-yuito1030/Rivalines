"""Lay the transit sprites out for a look: every frame with its white part (".roof") tinted, and the lit parts over their bodies.
Usage: python3 tools/transit-3d/preview.py <atlas.png|webp> <transitKit.json> <out.png> [prefix] [tint hex]
"""
import json
import sys

from PIL import Image, ImageChops, ImageDraw

atlas = Image.open(sys.argv[1]).convert('RGBA')
meta = json.load(open(sys.argv[2]))
only = sys.argv[4] if len(sys.argv) > 4 else ''
tint = int(sys.argv[5], 16) if len(sys.argv) > 5 else 0xD62837
F = meta['f']
OVER = ('.roof', '.in', '.r', '.g', '.lit')
names = [n for n in F if n.startswith(only) and not n.endswith(OVER)]
CELL, AX, AY, COLS = 180, 90, 130, 8
rows = (len(names) + COLS - 1) // COLS
out = Image.new('RGBA', (CELL * COLS, CELL * max(1, rows)), (118, 146, 98, 255))
d = ImageDraw.Draw(out)


def crop(name, color=None):
    x, y, w, h, ax, ay = F[name]
    img = atlas.crop((x, y, x + w, y + h))
    if color is not None:
        layer = Image.new('RGBA', img.size, ((color >> 16) & 255, (color >> 8) & 255, color & 255, 255))
        rgb = ImageChops.multiply(img, layer)
        rgb.putalpha(img.getchannel('A'))
        img = rgb
    return img, ax, ay


def paste(name, ox, oy, color=None):
    if name not in F:
        return
    img, ax, ay = crop(name, color)
    out.alpha_composite(img, (ox + AX - ax, oy + AY - ay))


for i, n in enumerate(names):
    ox, oy = (i % COLS) * CELL, (i // COLS) * CELL
    # the tile diamond under the anchor (64 x 32 game px = 128 x 64 sheet px)
    d.polygon([(ox + AX, oy + AY - 32), (ox + AX + 64, oy + AY), (ox + AX, oy + AY + 32), (ox + AX - 64, oy + AY)], outline=(90, 110, 80, 255))
    paste(n + '.in', ox, oy)
    paste(n, ox, oy)
    paste(n + '.roof', ox, oy, tint)
    paste(n + '.r', ox, oy)
    paste(n + '.lit', ox, oy)
    d.text((ox + 4, oy + 4), n, fill=(255, 255, 255, 255))
out.convert('RGB').save(sys.argv[3])
