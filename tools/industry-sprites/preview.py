import sys
from PIL import Image
from ik import Cv
import mine, mill
KINDS = {'mine': mine.DESIGNS, 'mill': mill.DESIGNS}
SIZES = {'S': (64, 128, 184, 143), 'M': (96, 192, 260, 201), 'L': (128, 256, 330, 255)}
def render(designs, size='M'):
    hw, W, H, cy = SIZES[size]
    out = []
    for f in designs:
        c = Cv(hw, W, H, cy); f(c); out.append(c.im)
    return out
if __name__ == '__main__':
    size = sys.argv[1] if len(sys.argv) > 1 else 'M'
    kind = sys.argv[3] if len(sys.argv) > 3 else 'mine'
    ims = render(KINDS[kind], size)
    hw, W, H, cy = SIZES[size]
    cols = 5; rows = (len(ims) + cols - 1) // cols
    sheet = Image.new('RGBA', (W * cols, H * rows), (120, 150, 110, 255))
    for i, im in enumerate(ims): sheet.alpha_composite(im, ((i % cols) * W, (i // cols) * H))
    sheet.save(sys.argv[2] if len(sys.argv) > 2 else '/tmp/mine_sheet.png')
