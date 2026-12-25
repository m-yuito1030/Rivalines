"""Convert the sprite sheets in src/client/assets from PNG to lossless WebP (same pixels, smaller files).

Run after a generator under tools/ writes a new PNG:  python3 tools/to-webp.py
Each PNG is converted, checked to be pixel-identical (all four channels), then removed.
"""
import glob
import os
from multiprocessing import Pool

from PIL import Image, ImageChops

ROOT = os.path.join(os.path.dirname(__file__), '..', 'src', 'client', 'assets')


def convert(png):
    webp = png[:-4] + '.webp'
    im = Image.open(png).convert('RGBA')
    im.save(webp, 'WEBP', lossless=True, quality=100, method=4, exact=True)
    back = Image.open(webp).convert('RGBA')
    if ImageChops.difference(im, back).getbbox() is not None:
        os.remove(webp)
        raise SystemExit(f'not identical: {png}')
    sizes = (os.path.getsize(png), os.path.getsize(webp))
    os.remove(png)
    return sizes


if __name__ == '__main__':
    with Pool() as pool:
        done = pool.map(convert, sorted(glob.glob(os.path.join(ROOT, '*.png'))))
    print(f'{sum(a for a, _ in done)} -> {sum(b for _, b in done)} bytes')
