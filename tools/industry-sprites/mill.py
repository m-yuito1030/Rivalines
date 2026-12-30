"""Steel mill: 20 designs (site coordinates, so the same code draws 2x2 / 3x3 / 4x4)."""
import math
from ik import *
import mine as M

GRAVEL = ((128, 124, 116), (116, 112, 104)); CONCR = ((160, 160, 154), (150, 150, 144)); DARKG = ((70, 72, 80), (60, 62, 70)); COAL = ((58, 56, 58), (48, 46, 50)); SANDY = ((190, 170, 128), (178, 158, 118))
BRICK = (172, 88, 66); STEELB = (106, 118, 136); GREYB = (150, 152, 158); RUST = (170, 98, 60); HOT = (255, 150, 40); WHITE = (226, 226, 222); GREEN = (84, 120, 104)
gr = M.gr

def smoke(c, a, b, z, n=4, r=7, col=(206, 206, 210)):
    for k in range(n): c.puff(a + k * .03, b - k * .02, z + k * 13, r + k * 2, col, 190 - k * 38)
def stack(c, a, b, r, h, col=BRICK, puff=True, band=True):
    c.frustum(a, b, r, r * .6, 0, h, col, 14, True, 3 if band else 0, 18, 7, (50, 40, 40))
    if puff: smoke(c, a, b, h + 6)
def furnace(c, a, b, r, h, col=(150, 152, 160)):
    c.frustum(a, b, r, r * .8, 0, h * .35, col, 16, False, 2, 8, 1)
    c.frustum(a, b, r * .8, r * .6, h * .35, h * .75, mul(col, 1.05), 16, False, 2, 8, 2)
    c.frustum(a, b, r * .6, r * .4, h * .75, h, mul(col, 1.1), 16, True, 0, 8, 3, (70, 70, 76))
def hall(c, a0, b0, a1, b1, h, col, roofc, ridge='a', pl='shed', pr='corr', seed=1):
    c.prism(a0, b0, a1, b1, 0, h, col, pl, pr, seed, 'flat'); c.hip(a0, b0, a1, b1, h, 12, roofc, ridge)
def glowspot(c, a, b, z, r=18): c.glow(a, b, z, r, (255, 170, 70), 120)

def m01(c):  # single blast furnace with skip incline and ore bins
    gr(c, GRAVEL); c.pad(-.44, -.44, .0, .08, CONCR[0], .14)
    c.prism(-.42, -.1, -.1, .1, 0, 20, (120, 124, 134), 'bay', 'bay', 1, 'flat')
    c.line(c.P(-.2, .0, 20), c.P(.14, -.16, 100), (80, 86, 98), 3); c.line(c.P(-.22, .02, 20), c.P(.12, -.14, 100), (80, 86, 98), 1)
    furnace(c, .14, -.16, .12, 110); stack(c, .36, -.3, .035, 90, (150, 152, 160))
    c.prism(.2, .08, .42, .3, 0, 26, (110, 138, 128), 'shed', 'corr', 2, 'flat'); c.hip(.2, .08, .42, .3, 26, 10, (70, 92, 86), 'a')
    c.pile(-.3, .3, .1, 18, ORE if False else (146, 62, 46)); glowspot(c, .2, .08, 10)
def m02(c):  # twin furnaces
    gr(c, DARKG); c.pad(-.46, -.46, .46, .02, (130, 130, 128), .14)
    furnace(c, -.2, -.24, .1, 96, (160, 120, 96)); furnace(c, .14, -.24, .1, 96, (160, 120, 96))
    c.pipe((-.2, -.1), (.14, -.1), 40, (190, 190, 196), 4)
    for sx in (-.2, .14):
        for k in range(2): stack(c, sx - .09 + k * .18, -.04, .028, 60 + 10 * k, (150, 152, 160), False)
    c.prism(-.4, .14, .4, .3, 0, 18, (120, 124, 134), 'bay', 'bay', 3, 'flat'); c.wagon(-.2, .4, 'a', (60, 60, 64)); c.wagon(.1, .4, 'a', (60, 60, 64)); c.rails((-.44, .4), (.44, .4))
    smoke(c, -.2, -.24, 106, 3); smoke(c, .14, -.24, 106, 3)
def m03(c):  # converter shop + chimney
    gr(c, GRAVEL); c.pad(-.44, -.44, .1, .1, CONCR[0], .14)
    hall(c, -.4, -.4, .04, .06, 46, (190, 190, 186), (120, 122, 132), 'a', 'shed', 'win', 2)
    c.prism(-.4, -.4, -.3, .06, 46, 54, (150, 154, 164), 'band', 'band', 4, 'flat')
    stack(c, .3, -.3, .05, 108, (150, 152, 160)); c.pipe((.04, -.2), (.3, -.3), 30, (190, 190, 196), 4, False)
    c.prism(.14, .14, .44, .36, 0, 18, (110, 138, 128), 'bay', 'bay', 5, 'flat'); glowspot(c, .0, .06, 18, 26)
def m04(c):  # electric arc furnace shop (blue steel)
    gr(c, CONCR); c.pad(-.46, -.46, .46, .46, (176, 176, 172), .15)
    c.prism(-.4, -.4, .1, .2, 0, 52, (90, 118, 160), 'corr', 'corr', 6, 'flat'); c.prism(-.4, -.4, .1, .2, 52, 58, (70, 90, 130), 'band', 'band', 6, 'flat')
    c.prism(.1, -.2, .4, .2, 0, 24, (170, 172, 180), 'band', 'band', 7, 'flat'); stack(c, .32, .3, .04, 70, (150, 152, 160), True)
    c.prism(-.2, .24, .2, .4, 0, 10, (96, 100, 110), 'band', 'band', 8, 'flat')
    for k in range(3): c.prism(-.1 + k * .12, -.46, -.04 + k * .12, -.4, 58, 68, (210, 210, 214), 'plain', 'plain', k, 'flat')
def m05(c):  # long rolling mill hall
    gr(c, GRAVEL)
    hall(c, -.44, -.18, .44, .16, 30, (150, 120, 100), (96, 84, 80), 'a', 'bay', 'corr', 9)
    c.prism(-.44, -.44, .2, -.26, 0, 12, (110, 114, 124), 'band', 'band', 10, 'flat')
    for k in range(5): c.prism(-.4 + k * .16, .24, -.3 + k * .16, .38, 0, 5, (160, 166, 176), 'plain', 'plain', k, 'flat')
    c.rails((-.44, .44), (.44, .44)); c.wagon(.1, .44, 'a', (150, 156, 168))
def m06(c):  # coke ovens in a row, quench tower
    gr(c, COAL, (60, 52, 46)); c.pad(-.46, -.46, .46, .1, (84, 80, 80), .14)
    for k in range(5): c.prism(-.42 + k * .17, -.34, -.28 + k * .17, .04, 0, 22, (176, 96, 70), 'brick', 'brick', k, 'flat', (110, 70, 60))
    c.prism(-.42, -.34, .42, -.3, 22, 26, (80, 80, 88), 'plain', 'plain', 0, 'flat')
    c.prism(.28, .16, .42, .3, 0, 70, (150, 124, 90), 'slat', 'slat', 3, 'flat'); smoke(c, .35, .23, 72, 3, 9, (230, 230, 236))
    c.pile(-.2, .3, .12, 20, (40, 40, 44)); c.rails((-.44, .42), (.44, .42)); c.wagon(.0, .42, 'a', (30, 30, 34))
def m07(c):  # gas holder
    gr(c, GRAVEL); c.pad(-.46, -.46, .46, .46, (140, 140, 136), .16)
    c.frustum(-.1, -.06, .27, .27, 0, 60, (176, 180, 184), 28, True, 4, 10, 4, (150, 154, 160))
    c.prism(.22, .1, .42, .3, 0, 20, (120, 124, 134), 'bay', 'bay', 11, 'flat'); c.pipe((.1, -.06), (.3, .12), 10, (150, 156, 168))
    stack(c, .36, -.34, .03, 70, (150, 152, 160), False); c.line(c.P(.36, -.34, 70), c.P(.36, -.34, 78), (255, 150, 40), 2); c.glow(.36, -.34, 80, 12, (255, 170, 70), 130)
def m08(c):  # sawtooth workshop
    gr(c, GRAVEL)
    c.prism(-.42, -.38, .38, .24, 0, 24, (190, 176, 150), 'win', 'bay', 12, 'flat')
    c.saw(-.42, -.38, .38, .24, 24, 6, 14, (110, 96, 90))
    c.prism(-.42, .28, -.2, .44, 0, 14, (150, 124, 100), 'shed', 'corr', 13, 'flat'); stack(c, .26, -.4, .03, 70, BRICK)
    c.rails((-.1, .4), (.44, .4)); c.wagon(.2, .4, 'a', (150, 156, 168))
def m09(c):  # furnace with three hot-blast stoves
    gr(c, GRAVEL); c.pad(-.46, -.46, .46, .3, (140, 140, 136), .14)
    furnace(c, -.1, -.14, .13, 112, (146, 128, 116))
    for k in range(3): c.frustum(.22, -.36 + k * .19, .07, .07, 0, 84, (190, 90, 66), 18, True, 3, 8, k, (100, 70, 62))
    c.pipe((-.1, -.14), (.22, -.2), 60, (200, 200, 206), 4, False)
    c.prism(-.4, .1, .1, .3, 0, 20, (110, 138, 128), 'shed', 'corr', 14, 'flat'); c.hip(-.4, .1, .1, .3, 20, 9, (70, 92, 86), 'a')
    smoke(c, -.1, -.14, 120, 3)
def m10(c):  # continuous caster line (long, low, orange glow)
    gr(c, DARKG); c.pad(-.46, -.46, .46, .46, (120, 120, 124), .14)
    c.prism(-.42, -.36, -.18, -.06, 0, 64, (180, 180, 186), 'band', 'band', 15, 'flat')
    for k in range(6):
        a = -.12 + k * .08; c.prism(a, -.24, a + .06, -.16, 6, 14, (210, 100, 40) if k < 3 else (130, 130, 138), 'band', 'band', k, 'flat')
    c.prism(-.12, -.28, .42, -.12, 0, 6, (96, 100, 110), 'plain', 'plain', 16, 'flat')
    c.prism(-.4, .1, .4, .3, 0, 20, (110, 138, 128), 'shed', 'corr', 17, 'flat'); glowspot(c, .0, -.2, 12, 24)
def m11(c):  # slab yard
    gr(c, CONCR, (96, 96, 92)); c.pad(-.46, -.46, .46, .46, (160, 160, 156), .12)
    for r in range(3):
        for k in range(3):
            a0 = -.4 + k * .2; b0 = -.4 + r * .2
            h = 8 + 6 * ((k + r) % 3)
            c.prism(a0, b0, a0 + .16, b0 + .16, 0, h, (140 + 10 * k, 140 + 8 * r, 146), 'rust', 'rust', k + r * 3, 'flat', (190, 120, 90))
    c.rails((-.46, .44), (.46, .44)); c.wagon(-.1, .44, 'a', (150, 156, 168)); c.wagon(.2, .44, 'a', (150, 156, 168))
def m12(c):  # gantry-crane yard with coil stacks
    gr(c, GRAVEL); c.rails((-.4, .3), (.4, .3), .014); c.rails((-.4, -.3), (.4, -.3), .014)
    for sg in (-.3, .3):
        for ab in (-.28, .28): c.line(c.P(ab, sg, 0), c.P(ab, sg, 60), (210, 160, 40), 3)
    c.prism(-.32, -.34, .32, -.26, 60, 67, (210, 160, 40), 'band', 'band', 1, 'flat'); c.prism(-.32, .26, .32, .34, 60, 67, (210, 160, 40), 'band', 'band', 2, 'flat')
    c.prism(-.04, -.3, .04, .3, 67, 72, (190, 140, 30), 'plain', 'plain', 3, 'flat')
    for k in range(6): c.frustum(-.2 + (k % 3) * .14, -.1 + (k // 3) * .14, .055, .055, 0, 16, (170, 176, 188), 12, True, 1, 8, k, (110, 116, 126))
    c.wagon(.0, .3, 'a', (150, 156, 168))
def m13(c):  # cooling tower + pump house
    gr(c, GRAVEL); c.pad(-.46, -.46, .0, .46, (150, 150, 146), .14)
    c.frustum(.12, -.12, .24, .13, 0, 94, (200, 196, 188), 24, True, 3, 8, 5, (90, 120, 150))
    smoke(c, .12, -.12, 96, 3, 14, (236, 236, 240))
    c.prism(-.4, -.38, -.12, -.12, 0, 26, (110, 138, 128), 'shed', 'corr', 18, 'flat'); c.hip(-.4, -.38, -.12, -.12, 26, 9, (70, 92, 86), 'a')
    c.pipe((-.12, -.2), (.0, -.14), 8, (140, 150, 170), 4, False)
    for k in range(2): c.frustum(-.3 + k * .14, .28, .05, .05, 0, 22, (214, 214, 210), 14, True, 2, 6, k, (150, 154, 150))
def m14(c):  # three tall chimneys
    gr(c, DARKG); c.pad(-.46, -.46, .46, .46, (110, 110, 112), .16)
    c.prism(-.42, -.1, .42, .26, 0, 22, (160, 86, 66), 'brick', 'brick', 19, 'flat', (96, 70, 62))
    for k, (a, b) in enumerate([(-.3, -.3), (-.02, -.34), (.26, -.28)]): stack(c, a, b, .045, 96 + 14 * k, BRICK if k != 1 else (170, 172, 176))
    c.pipe((-.3, -.3), (.26, -.28), 22, (190, 190, 196), 3, False)
def m15(c):  # rolling hall with rail spur through it
    gr(c, GRAVEL)
    c.prism(-.44, -.4, .44, -.08, 0, 34, (176, 100, 70), 'bay', 'bay', 20, 'flat'); c.hip(-.44, -.4, .44, -.08, 34, 14, (80, 76, 80), 'a')
    c.rails((-.46, .18), (.46, .18)); c.rails((-.46, .34), (.46, .34))
    c.wagon(-.2, .18, 'a', (190, 196, 210)); c.wagon(.1, .18, 'a', (190, 196, 210)); c.wagon(.3, .34, 'a', (150, 156, 168))
    c.barrels(.4, .06); c.pole(-.4, .06, 30)
def m16(c):  # pipe works: tube racks
    gr(c, GRAVEL); c.pad(-.46, -.46, .46, .46, (150, 150, 146), .14)
    c.prism(-.42, -.42, -.1, .1, 0, 30, (84, 120, 140), 'corr', 'corr', 21, 'flat'); c.hip(-.42, -.42, -.1, .1, 30, 12, (60, 84, 100), 'a')
    for r in range(3):
        for k in range(3): c.frustum(.02 + k * .14, -.1 + r * .16, .05, .05, 0, 10 + r * 4, (180, 184, 196), 12, True, 0, 8, k + r * 3, (120, 126, 140))
    c.prism(-.4, .2, .0, .4, 0, 16, (110, 114, 124), 'band', 'band', 22, 'flat')
    for k in range(5): c.prism(.0, .24 + k * .04, .4, .27 + k * .04, 0, 4 + k, (190, 194, 206), 'plain', 'plain', k, 'flat')
def m17(c):  # truss-roof giant hall
    gr(c, GRAVEL)
    c.prism(-.44, -.4, .4, .3, 0, 46, (124, 128, 140), 'glass', 'glass', 23, 'flat', (96, 100, 112), 'b')
    for k in range(7):
        a = -.44 + k * .12; c.line(c.P(a, -.4, 46), c.P(a, .3, 46), (60, 62, 70), 2)
    c.prism(-.44, -.4, .4, -.36, 46, 52, (170, 120, 50), 'band', 'band', 24, 'flat')
    c.prism(.1, .34, .44, .44, 0, 12, (96, 100, 110), 'band', 'band', 25, 'flat'); stack(c, -.3, .38, .03, 62, (150, 152, 160), False)
def m18(c):  # quayside mill: water, jetty, crane
    gr(c, GRAVEL)
    c.polyf([c.P(-.46, .22), c.P(.46, .22), c.P(.46, .46), c.P(-.46, .46)], (60, 116, 156))
    for k in range(4): c.line(c.P(-.4 + k * .2, .3), c.P(-.3 + k * .2, .3), (130, 180, 210))
    c.prism(-.46, .18, .46, .24, 0, 6, (150, 150, 146), 'band', 'band', 26, 'flat')
    c.prism(-.2, .3, .3, .4, -2, 4, (110, 114, 124), 'plain', 'plain', 27, 'flat'); c.lattice(.0, .22, .04, .015, 60, (200, 60, 50), 3)
    c.line(c.P(.0, .22, 60), c.P(.2, .34, 40), (200, 60, 50), 2)
    c.prism(-.44, -.44, .1, -.08, 0, 32, (150, 154, 164), 'corr', 'corr', 28, 'flat'); c.hip(-.44, -.44, .1, -.08, 32, 11, (100, 104, 116), 'a')
    stack(c, .3, -.3, .04, 80, BRICK); c.wagon(.2, .1, 'a', (150, 156, 168)); c.rails((-.1, .1), (.44, .1))
def m19(c):  # old brick works with water tower
    gr(c, DARKG, (50, 44, 40))
    c.prism(-.42, -.4, .0, .14, 0, 36, (150, 78, 60), 'brick', 'brick', 29, 'flat'); c.hip(-.42, -.4, .0, .14, 36, 16, (90, 60, 54), 'a')
    c.prism(.04, -.34, .3, -.06, 0, 26, (160, 90, 70), 'brick', 'brick', 30, 'flat'); c.hip(.04, -.34, .3, -.06, 26, 11, (84, 58, 52), 'b')
    stack(c, .38, -.38, .04, 100, (150, 76, 58)); c.lattice(.3, .3, .06, .035, 48, (110, 90, 70), 3); c.frustum(.3, .3, .08, .08, 48, 62, (130, 100, 76), 14, True, 2, 8, 3)
    c.rails((-.44, .36), (.2, .36)); c.wagon(-.2, .36, 'a', (50, 50, 54)); c.barrels(-.1, .22)
def m20(c):  # new silver-panel mill
    gr(c, CONCR, (110, 110, 108)); c.pad(-.46, -.46, .46, .46, (190, 190, 188), .15)
    c.prism(-.42, -.42, .0, .1, 0, 44, (196, 202, 212), 'band', 'band', 31, 'flat', (150, 158, 170))
    c.prism(.04, -.42, .4, -.1, 0, 26, (176, 184, 198), 'band', 'band', 32, 'flat'); c.prism(.04, -.04, .4, .3, 0, 18, (210, 214, 220), 'band', 'band', 33, 'flat')
    for k in range(3): c.frustum(-.3 + k * .14, .3, .05, .05, 0, 40, (214, 218, 226), 16, True, 2, 6, k, (170, 176, 190))
    c.line(c.P(-.42, -.1, 22), c.P(-.4, -.1, 22), (60, 130, 200)); c.prism(-.42, -.42, -.38, .1, 44, 48, (60, 130, 200), 'plain', 'plain', 3, 'flat')
    c.glow(-.2, .0, 10, 16, (150, 200, 255), 70)

_L = [m01, m02, m03, m04, m05, m06, m07, m08, m09, m10, m11, m12, m13, m14, m15, m16, m17, m18, m19, m20]
FENCE = {1: 'chain', 2: 'chain', 3: 'chain', 4: None, 5: 'chain', 6: 'chain', 7: 'chain', 8: 'wood', 9: 'chain', 10: 'chain', 11: 'chain', 12: 'chain', 13: 'chain', 14: 'chain', 15: 'chain', 16: 'chain', 17: 'chain', 18: 'chain', 19: 'wood', 20: None}
def _wrap(f, n):
    def g(c):
        M.CUR['fence'] = FENCE[n]; f(c); c.finish()
    g.__name__ = f.__name__
    return g
DESIGNS = [_wrap(f, k + 1) for k, f in enumerate(_L)]
