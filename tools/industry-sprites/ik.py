"""Industry sprite kit: draws on a site of N x N tiles with a simple oblique-iso projection.
Site coordinates a,b are in [-.5,.5]. a runs toward the lower right, b toward the lower left. z is in pixels at the M size (hw=96) and scales with the site."""
import math
from PIL import Image, ImageDraw

def mul(c, k): return tuple(max(0, min(255, int(v * k))) for v in c[:3])
def lerp(a, b, t): return tuple(int(a[n] + (b[n] - a[n]) * t) for n in range(3))
def hsh(a, b, c=0): return ((int(a) * 73856093) ^ (int(b) * 19349663) ^ (int(c) * 83492791)) % 1000

class Cv:
    def __init__(s, hw, W, H, cy):
        s.hw = hw; s.W = W; s.H = H; s.cx = W // 2; s.cy = cy; s.u = hw / 96.0
        s.im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); s.d = ImageDraw.Draw(s.im); s.px = s.im.load()

    def P(s, a, b, z=0):
        return (s.cx + s.hw * (a - b), s.cy + s.hw * 0.5 * (a + b) - z * s.u)

    def put(s, x, y, c):
        x = int(round(x)); y = int(round(y))
        if 0 <= x < s.W and 0 <= y < s.H: s.px[x, y] = (c[0], c[1], c[2], 255)

    def poly(s, pts, fill, outline=None):
        pts = [(round(x), round(y)) for x, y in pts]
        s.d.polygon(pts, fill=(*fill[:3], 255), outline=(*(outline if outline else mul(fill, .6))[:3], 255))

    def polyf(s, pts, fill):
        s.d.polygon([(round(x), round(y)) for x, y in pts], fill=(*fill[:3], 255))

    def line(s, p, q, c, w=1):
        s.d.line([(round(p[0]), round(p[1])), (round(q[0]), round(q[1]))], fill=(*c[:3], 255), width=w)

    def ellipse(s, x, y, rx, ry, fill, outline=None):
        s.d.ellipse([round(x - rx), round(y - ry), round(x + rx), round(y + ry)], fill=(*fill[:3], 255), outline=(*(outline if outline else mul(fill, .6))[:3], 255))

    def ground(s, fn, rim=None):
        hw = s.hw; hh = hw // 2
        for dy in range(-hh, hh):
            for dx in range(-hw, hw):
                u = (dx + .5) / hw; v = (dy + .5) / hh
                if abs(u) + abs(v) <= 1:
                    a = (u + v) / 2; b = (v - u) / 2
                    c = fn(a, b, dx, dy)
                    if rim and max(abs(a), abs(b)) > .47: c = rim
                    s.put(s.cx + dx, s.cy + dy, c)

    def face(s, bl, br, h, col, pat='plain', seed=0, shade=1.0, left=True):
        x0 = int(round(bl[0])); x1 = int(round(br[0])); n = x1 - x0; h = int(round(h))
        if n <= 0 or h <= 0: return
        for i in range(n):
            t = i / max(1, n - 1); yb = bl[1] + (br[1] - bl[1]) * t
            for v in range(h):
                c = col
                if pat == 'win':
                    gx = i % 9; gy = v % 11
                    if 2 <= gx <= 6 and 3 <= gy <= 7 and 3 < v < h - 3:
                        c = (255, 214, 120) if hsh(i // 9, v // 11, seed) < 70 else mul(col, .42)
                elif pat == 'corr':
                    c = mul(col, .8) if (i // 2) % 2 == 0 else col
                elif pat == 'band':
                    if v % 14 < 2: c = mul(col, .72)
                elif pat == 'brick':
                    if v % 4 == 3 or (i + (v // 4) * 3) % 7 == 0: c = mul(col, .78)
                elif pat == 'slat':
                    if v % 5 == 4: c = mul(col, .7)
                elif pat == 'rust':
                    c = mul(col, .86 + (hsh(i, v, seed) % 30) / 100.0)
                elif pat == 'shed':
                    c = mul(col, .8) if (i // 2) % 2 == 0 else col
                    if v < 14 and n // 2 - 8 <= i <= n // 2 + 8 and v > 0: c = (52, 46, 44) if v < 13 else (240, 200, 60)
                    if 20 <= v <= 24 and i % 12 in (3, 4, 5, 6, 7) and 4 < i < n - 4: c = (130, 170, 190)
                elif pat == 'bay':
                    c = mul(col, .86) if v % 6 == 0 else col
                    k = (i - 3) % 16
                    if 0 <= k <= 10 and 3 < i < n - 3 and v < 15 and v > 0: c = (44, 40, 40) if v < 14 else (230, 190, 50)
                elif pat == 'glass':
                    if i % 10 == 0 or v % 12 == 0: c = mul(col, .6)
                    elif hsh(i // 10, v // 12, seed) < 90: c = lerp(col, (255, 255, 255), .3)
                if i == 0: c = lerp(c, (255, 255, 255), .25) if left else mul(c, .6)
                if i == n - 1: c = mul(c, .6)
                if v == 0: c = mul(c, .55)
                if v == h - 1: c = lerp(c, (255, 255, 255), .2)
                s.put(x0 + i, yb - v, mul(c, shade))

    def prism(s, a0, b0, a1, b1, z0, z1, col, pl='plain', pr='plain', seed=0, roof='flat', roofcol=None, ribs=None):
        h = (z1 - z0) * s.u
        if ribs is None and pl in ('corr', 'shed', 'bay'): ribs = 'b'
        s.face(s.P(a0, b1, z0), s.P(a1, b1, z0), h, col, pl, seed, 1.0, True)
        s.face(s.P(a1, b1, z0), s.P(a1, b0, z0), h, col, pr, seed + 1, .64, False)
        if roof == 'flat':
            rc = roofcol or lerp(col, (255, 255, 255), .12)
            s.poly([s.P(a0, b0, z1), s.P(a1, b0, z1), s.P(a1, b1, z1), s.P(a0, b1, z1)], rc, mul(rc, .6))
            if ribs:
                n = max(2, int(abs((a1 - a0) if ribs == 'a' else (b1 - b0)) / .022))
                for k in range(1, n):
                    t = k / n
                    if ribs == 'a': s.line(s.P(a0 + (a1 - a0) * t, b0, z1), s.P(a0 + (a1 - a0) * t, b1, z1), mul(rc, .8))
                    else: s.line(s.P(a0, b0 + (b1 - b0) * t, z1), s.P(a1, b0 + (b1 - b0) * t, z1), mul(rc, .8))

    def hip(s, a0, b0, a1, b1, z, rh, col, ridge='a', ribs=True):
        """gable roof: ridge along a (or b). Draws the visible slope and gable end."""
        bm = (b0 + b1) / 2; am = (a0 + a1) / 2
        if ridge == 'a':
            s.poly([s.P(a1, b1, z), s.P(a1, b0, z), s.P(a1, bm, z + rh)], mul(col, .64))
            s.poly([s.P(a0, b1, z), s.P(a1, b1, z), s.P(a1, bm, z + rh), s.P(a0, bm, z + rh)], lerp(col, (255, 255, 255), .1))
            if ribs:
                for k in range(1, int((a1 - a0) / .024)):
                    aa = a0 + k * .024; s.line(s.P(aa, b1, z), s.P(aa, bm, z + rh), mul(col, .78))
        else:
            s.poly([s.P(a0, b1, z), s.P(a1, b1, z), s.P(am, b1, z + rh)], col)
            s.poly([s.P(a1, b1, z), s.P(a1, b0, z), s.P(am, b0, z + rh), s.P(am, b1, z + rh)], mul(col, .7))
            if ribs:
                for k in range(1, int((b1 - b0) / .024)):
                    bb = b0 + k * .024; s.line(s.P(a1, bb, z), s.P(am, bb, z + rh), mul(col, .6))

    def saw(s, a0, b0, a1, b1, z, n, rh, col):
        """sawtooth roof, teeth along b stacked in a"""
        da = (a1 - a0) / n
        for k in range(n):
            x0 = a0 + k * da; x1 = x0 + da
            s.poly([s.P(x0, b1, z), s.P(x1, b1, z), s.P(x1, b0, z), s.P(x0, b0, z)], mul(col, .8))
            s.poly([s.P(x0, b1, z), s.P(x0, b0, z), s.P(x0, b0, z + rh), s.P(x0, b1, z + rh)], mul(col, .62))
            s.poly([s.P(x0, b1, z + rh), s.P(x0, b0, z + rh), s.P(x1, b0, z), s.P(x1, b1, z)], lerp(col, (255, 255, 255), .12))

    def frustum(s, a, b, r0, r1, z0, z1, col, n=20, top=True, rings=0, noise=0, seed=0, topcol=None):
        """round body (silo, chimney, cone). r in site units."""
        facets = []
        for k in range(n):
            t0 = 2 * math.pi * k / n; t1 = 2 * math.pi * (k + 1) / n; tm = (t0 + t1) / 2
            depth = math.cos(tm) + math.sin(tm)
            facets.append((depth, k, t0, t1, tm))
        facets.sort()
        for depth, k, t0, t1, tm in facets:
            if r0 == r1 and depth < -0.05: continue
            sh = .62 + .38 * (((math.sin(tm) - math.cos(tm)) + 1.414) / 2.828)
            c = mul(col, sh)
            if noise: c = mul(c, 1 - noise / 100.0 + (hsh(k, seed, 5) % noise) / 100.0)
            p = [s.P(a + r0 * math.cos(t0), b + r0 * math.sin(t0), z0), s.P(a + r0 * math.cos(t1), b + r0 * math.sin(t1), z0),
                 s.P(a + r1 * math.cos(t1), b + r1 * math.sin(t1), z1), s.P(a + r1 * math.cos(t0), b + r1 * math.sin(t0), z1)]
            s.polyf(p, c)
            if rings:
                for q in range(1, rings + 1):
                    zz = z0 + (z1 - z0) * q / (rings + 1); rr = r0 + (r1 - r0) * q / (rings + 1)
                    s.line(s.P(a + rr * math.cos(t0), b + rr * math.sin(t0), zz), s.P(a + rr * math.cos(t1), b + rr * math.sin(t1), zz), mul(c, .72))
        if top and r1 > 0:
            tc = topcol or lerp(col, (255, 255, 255), .15)
            s.polyf([s.P(a + r1 * math.cos(2 * math.pi * k / n), b + r1 * math.sin(2 * math.pi * k / n), z1) for k in range(n)], tc)
            s.d.polygon([(round(x), round(y)) for x, y in [s.P(a + r1 * math.cos(2 * math.pi * k / n), b + r1 * math.sin(2 * math.pi * k / n), z1) for k in range(n)]], outline=(*mul(tc, .6), 255))

    def pile(s, a, b, r, h, col, n=14, seed=0, noise=28):
        s.frustum(a, b, r, r * .12, 0, h, col, n, True, 0, noise, seed)

    def lattice(s, a, b, hb, ht, h, col=(70, 74, 84), levels=4):
        """steel tower: square base half-size hb, top half-size ht"""
        def corner(k, z):
            f = z / h; r = hb + (ht - hb) * f
            return s.P(a + (r if k in (1, 2) else -r), b + (r if k in (2, 3) else -r), z)
        z = 0
        for k in range(4):
            s.line(corner(k, 0), corner(k, h), col, 2)
        for q in range(levels + 1):
            zz = h * q / levels
            pts = [corner(k, zz) for k in range(4)]
            for k in range(4): s.line(pts[k], pts[(k + 1) % 4], mul(col, 1.2))
            if q < levels:
                z2 = h * (q + 1) / levels
                s.line(corner(1, zz), corner(2, z2), mul(col, 1.1)); s.line(corner(2, zz), corner(3, z2), mul(col, 1.1))

    def tree(s, a, b, h=26, kind='pine', seed=0):
        x, y = s.P(a, b)
        if kind == 'pine' or kind == 'snow':
            s.frustum(a, b, .008, .008, 0, h * .3, (92, 66, 44), 6, False)
            cols = [(48, 92, 56), (56, 104, 62), (66, 118, 70)] if kind == 'pine' else [(232, 238, 244), (222, 230, 238), (240, 244, 250)]
            for q in range(3):
                s.frustum(a, b, .05 - q * .011, .008, h * (.22 + q * .24), h * (.5 + q * .24), cols[q], 9, False, 0, 10, seed)
        elif kind == 'round':
            s.frustum(a, b, .008, .008, 0, h * .4, (96, 70, 46), 6, False)
            rr = h * .32
            s.ellipse(x, y - h * .62 * s.u, rr * s.u, rr * s.u * .95, (72 + hsh(seed, 1) % 24, 126 + hsh(seed, 2) % 30, 64))
            s.ellipse(x - rr * .25 * s.u, y - h * .72 * s.u, rr * .5 * s.u, rr * .42 * s.u, (110, 164, 84), (110, 164, 84))
        else:
            s.frustum(a, b, .007, .004, 0, h * .6, (90, 76, 62), 6, False)
            s.line(s.P(a, b, h * .45), s.P(a + .03, b - .01, h * .75), (90, 76, 62)); s.line(s.P(a, b, h * .5), s.P(a - .03, b + .02, h * .8), (90, 76, 62))

    def rock(s, a, b, r=.04, col=(122, 118, 112), seed=0):
        s.frustum(a, b, r, r * .45, 0, r * 200 * .8, col, 7, True, 0, 34, seed)

    def rails(s, p0, p1, gauge=.012, col=(190, 190, 200), tie=(88, 66, 46), step=.03):
        (a0, b0), (a1, b1) = p0, p1
        L = math.hypot(a1 - a0, b1 - b0)
        if L == 0: return
        da, db = (a1 - a0) / L, (b1 - b0) / L; na, nb = -db, da
        k = 0
        while k * step < L:
            t = k * step; ca, cb = a0 + da * t, b0 + db * t
            s.line(s.P(ca + na * gauge * 1.6, cb + nb * gauge * 1.6), s.P(ca - na * gauge * 1.6, cb - nb * gauge * 1.6), tie); k += 1
        for sg in (1, -1):
            s.line(s.P(a0 + na * gauge * sg, b0 + nb * gauge * sg), s.P(a1 + na * gauge * sg, b1 + nb * gauge * sg), col)

    def road(s, pts, w, col, edge=None):
        for i in range(len(pts) - 1):
            (a0, b0), (a1, b1) = pts[i], pts[i + 1]
            L = math.hypot(a1 - a0, b1 - b0) or 1
            na, nb = -(b1 - b0) / L * w, (a1 - a0) / L * w
            s.polyf([s.P(a0 + na, b0 + nb), s.P(a1 + na, b1 + nb), s.P(a1 - na, b1 - nb), s.P(a0 - na, b0 - nb)], col)
        if edge:
            for sg in (1, -1):
                for i in range(len(pts) - 1):
                    (a0, b0), (a1, b1) = pts[i], pts[i + 1]
                    L = math.hypot(a1 - a0, b1 - b0) or 1
                    na, nb = -(b1 - b0) / L * w * sg, (a1 - a0) / L * w * sg
                    s.line(s.P(a0 + na, b0 + nb), s.P(a1 + na, b1 + nb), edge)

    def puff(s, a, b, z, r, col=(210, 210, 214), alpha=170):
        x, y = s.P(a, b, z); lay = Image.new('RGBA', s.im.size, (0, 0, 0, 0)); dd = ImageDraw.Draw(lay)
        dd.ellipse([x - r * s.u, y - r * s.u * .85, x + r * s.u, y + r * s.u * .85], fill=(*col, alpha))
        s.im.alpha_composite(lay)

    def glow(s, a, b, z, r, col=(255, 226, 150), alpha=90):
        x, y = s.P(a, b, z); lay = Image.new('RGBA', s.im.size, (0, 0, 0, 0)); dd = ImageDraw.Draw(lay)
        for q in range(5, 0, -1):
            dd.ellipse([x - r * s.u * q / 5, y - r * s.u * q / 5 * .8, x + r * s.u * q / 5, y + r * s.u * q / 5 * .8], fill=(*col, int(alpha * (6 - q) / 5)))
        s.im.alpha_composite(lay)

    def truck(s, a, b, col=(236, 190, 40), ax='a', load=(98, 62, 50)):
        if ax == 'a':
            s.prism(a - .045, b - .022, a + .02, b + .022, 5, 12, col, 'plain', 'plain', 0, 'flat')
            s.prism(a + .02, b - .022, a + .055, b + .022, 5, 15, mul(col, .85), 'plain', 'plain', 0, 'flat')
            s.poly([s.P(a - .04, b - .016, 12.3), s.P(a + .016, b - .016, 12.3), s.P(a + .016, b + .016, 12.3), s.P(a - .04, b + .016, 12.3)], load)
        else:
            s.prism(a - .022, b - .045, a + .022, b + .02, 5, 12, col, 'plain', 'plain', 0, 'flat')
            s.prism(a - .022, b + .02, a + .022, b + .055, 5, 15, mul(col, .85), 'plain', 'plain', 0, 'flat')
            s.poly([s.P(a - .016, b - .04, 12.3), s.P(a + .016, b - .04, 12.3), s.P(a + .016, b + .016, 12.3), s.P(a - .016, b + .016, 12.3)], load)
        for da in (-.03, .03):
            for db in (-.024, .024):
                aa, bb = (a + da, b + db) if ax == 'a' else (a + db, b + da)
                s.prism(aa - .008, bb - .008, aa + .008, bb + .008, 0, 6, (30, 30, 34), 'plain', 'plain', 0, 'flat')

    def cart(s, a, b, load=(150, 60, 44)):
        s.prism(a - .016, b - .02, a + .016, b + .02, 3, 9, (96, 100, 110), 'plain', 'plain', 0, 'flat')
        s.poly([s.P(a - .012, b - .016, 9.4), s.P(a + .012, b - .016, 9.4), s.P(a + .012, b + .016, 9.4), s.P(a - .012, b + .016, 9.4)], load)

    def pit(s, half, depths, cols, wall, cen=(0, 0)):
        """terraced pit: halves (outer->inner), depths in px, floor colours; wall base colour"""
        ca, cb = cen
        for k in range(len(half)):
            h = half[k]; d = depths[k]
            if k > 0:
                hp = half[k - 1]; dp = depths[k - 1]
                s.poly([s.P(ca - h, cb - h, -d), s.P(ca - h, cb + h, -d), s.P(ca - h, cb + h, -dp), s.P(ca - h, cb - h, -dp)], mul(wall, .66))
                s.poly([s.P(ca - h, cb - h, -d), s.P(ca + h, cb - h, -d), s.P(ca + h, cb - h, -dp), s.P(ca - h, cb - h, -dp)], wall)
            s.polyf([s.P(ca - h, cb - h, -d), s.P(ca + h, cb - h, -d), s.P(ca + h, cb + h, -d), s.P(ca - h, cb + h, -d)], cols[k])

def _fence(s, p, q, col=(150, 154, 164), h=7, step=.06):
    (a0, b0), (a1, b1) = p, q
    L = math.hypot(a1 - a0, b1 - b0); n = max(1, int(L / step))
    for k in range(n + 1):
        t = k / n; a, b = a0 + (a1 - a0) * t, b0 + (b1 - b0) * t
        s.line(s.P(a, b, 0), s.P(a, b, h), mul(col, .8))
    s.line(s.P(a0, b0, h), s.P(a1, b1, h), col); s.line(s.P(a0, b0, h * .5), s.P(a1, b1, h * .5), mul(col, .85))
Cv.fence = _fence

def _pad(s, a0, b0, a1, b1, col=(170, 170, 164), grid=.12, hazard=False):
    s.polyf([s.P(a0, b0), s.P(a1, b0), s.P(a1, b1), s.P(a0, b1)], col)
    k = 1
    while a0 + k * grid < a1 - 1e-6:
        s.line(s.P(a0 + k * grid, b0), s.P(a0 + k * grid, b1), mul(col, .86)); k += 1
    k = 1
    while b0 + k * grid < b1 - 1e-6:
        s.line(s.P(a0, b0 + k * grid), s.P(a1, b0 + k * grid), mul(col, .86)); k += 1
    s.d.polygon([(round(x), round(y)) for x, y in [s.P(a0, b0), s.P(a1, b0), s.P(a1, b1), s.P(a0, b1)]], outline=(*mul(col, .7), 255))
    if hazard:
        for k in range(int((a1 - a0) / .03)):
            if k % 2 == 0: s.line(s.P(a0 + k * .03, b1), s.P(a0 + k * .03 + .03, b1), (236, 200, 40), 2)
Cv.pad = _pad

def _wagon(s, a, b, ax='a', load=(146, 62, 46), col=(92, 88, 86)):
    l, w = .085, .028
    if ax == 'a':
        s.prism(a - l, b - w, a + l, b + w, 3, 8, col, 'plain', 'plain', 1, 'flat'); s.prism(a - l, b - w, a + l, b + w, 8, 12, col, 'corr', 'corr', 2, 'flat', load)
        s.poly([s.P(a - l + .01, b - w + .008, 12.2), s.P(a + l - .01, b - w + .008, 12.2), s.P(a + l - .01, b + w - .008, 12.2), s.P(a - l + .01, b + w - .008, 12.2)], load, load)
    else:
        s.prism(a - w, b - l, a + w, b + l, 3, 8, col, 'plain', 'plain', 1, 'flat'); s.prism(a - w, b - l, a + w, b + l, 8, 12, col, 'corr', 'corr', 2, 'flat', load)
        s.poly([s.P(a - w + .008, b - l + .01, 12.2), s.P(a + w - .008, b - l + .01, 12.2), s.P(a + w - .008, b + l - .01, 12.2), s.P(a - w + .008, b + l - .01, 12.2)], load, load)
Cv.wagon = _wagon

def _barrels(s, a, b, cols=((200, 60, 44), (60, 100, 170), (220, 190, 50))):
    for k in range(3): s.frustum(a + (k % 2) * .02, b + (k // 2) * .02 - k * .006, .009, .009, 0, 7, cols[k % 3], 6, True)
Cv.barrels = _barrels

def _pole(s, a, b, h=34):
    s.line(s.P(a, b, 0), s.P(a, b, h), (60, 62, 70), 2); s.prism(a - .012, b - .012, a + .012, b + .012, h, h + 4, (250, 240, 190), 'plain', 'plain', 0, 'flat')
Cv.pole = _pole

def _pipe(s, p0, p1, z, col=(150, 156, 168), w=3, legs=True):
    (a0, b0), (a1, b1) = p0, p1
    s.line(s.P(a0, b0, z), s.P(a1, b1, z), mul(col, .7), w + 1); s.line(s.P(a0, b0, z + .5), s.P(a1, b1, z + .5), col, w)
    s.line(s.P(a0, b0, z + 1.5), s.P(a1, b1, z + 1.5), lerp(col, (255, 255, 255), .4), 1)
    if legs:
        L = math.hypot(a1 - a0, b1 - b0); n = max(1, int(L / .09))
        for k in range(n + 1):
            t = k / n; a, b = a0 + (a1 - a0) * t, b0 + (b1 - b0) * t
            s.line(s.P(a, b, 0), s.P(a, b, z), (88, 90, 100), 1)
Cv.pipe = _pipe

def _finish(s, pal=56, outline=(36, 30, 32)):
    im = s.im; px = im.load(); W, H = im.size
    # silhouette outline
    out = []
    for y in range(H):
        for x in range(W):
            if px[x, y][3] == 0:
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    xx, yy = x + dx, y + dy
                    if 0 <= xx < W and 0 <= yy < H and px[xx, yy][3] == 255: out.append((x, y)); break
    for x, y in out: px[x, y] = (*outline, 255)
    # limited palette (keeps alpha)
    a = im.split()[3]; rgb = im.convert('RGB').quantize(colors=pal, method=Image.MEDIANCUT, dither=Image.NONE).convert('RGB')
    rgb.putalpha(a.point(lambda v: 255 if v > 127 else 0)); s.im = rgb
Cv.finish = _finish

def _cpit(s, a, b, rs, ds, floors, wall):
    for k in range(len(rs)):
        r, d = rs[k], ds[k]
        if k > 0:
            for z in range(int(ds[k - 1] * s.u), int(d * s.u) + 1):
                x, y = s.P(a, b, -z / s.u)
                t = (z / s.u - ds[k - 1]) / max(1, d - ds[k - 1])
                s.ellipse(x, y, r * s.hw * 1.414, r * s.hw * .707, lerp(wall, mul(wall, .6), t), lerp(wall, mul(wall, .6), t))
        x, y = s.P(a, b, -d)
        s.ellipse(x, y, r * s.hw * 1.414, r * s.hw * .707, floors[k], mul(floors[k], .8))
Cv.cpit = _cpit

def noisy(base, alt, rim_d=0.0, thr=150):
    def fn(a, b, dx, dy):
        n = hsh(dx, dy)
        c = base if n > thr else alt
        if n > 985: c = lerp(c, (255, 255, 255), .2)
        return c
    return fn
