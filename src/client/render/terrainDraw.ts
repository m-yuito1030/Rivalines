import { LEVEL_PX, SEA_LEVEL, TILE_H, TILE_W } from '../../shared/world/constants';
import type { GameMap } from '../../shared/world/gameMap';

/** Deterministic hash/noise for drawing (decided only by coordinates and seed; does not affect game state) */
export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const sm = (t: number) => t * t * (3 - 2 * t);
export function vnoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = sm(x - xi);
  const fy = sm(y - yi);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

type RGB = [number, number, number];
const css = (c: RGB, k = 1) => `rgb(${Math.min(255, c[0] * k) | 0},${Math.min(255, c[1] * k) | 0},${Math.min(255, c[2] * k) | 0})`;
const mixc = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const SAND: RGB = [226, 210, 154];
const LUSH: RGB = [64, 124, 48];
const DRY: RGB = [128, 140, 64];
const GRASS: RGB[] = [
  [54, 108, 46],
  [62, 122, 50],
  [72, 134, 54],
  [92, 144, 58],
  [122, 144, 62],
];
const ROCK: RGB = [126, 116, 100];
const HIGH_ROCK: RGB = [152, 144, 138];
const SNOW: RGB = [238, 242, 250];
const SOIL: RGB = [118, 90, 62];
const SHALLOW: RGB = [96, 178, 228];
const DEEP: RGB = [14, 56, 120];

/** Land surface color. Varied by moisture (depth of grass), patches, and per-tile variation */
export function landColor(map: GameMap, x: number, y: number, lvl: number, h: number): RGB {
  const s = map.seed;
  if (lvl === 1 && h <= SEA_LEVEL + 3) {
    const j = hash2(x, y, s + 3);
    return mixc(SAND, [236, 222, 170], j * 0.5);
  }
  const m = vnoise(x / 38, y / 38, s + 11); // moisture
  const patch = vnoise(x / 6.5, y / 6.5, s + 23);
  if (lvl <= 4) {
    // Grass uses a short ladder of flat greens (dark and lush to dry), so the ground reads as a few clear colours
    const v = Math.max(0, Math.min(1, (m - 0.35) * 2)) * 0.6 + patch * 0.5 - 0.1;
    return GRASS[Math.max(0, Math.min(GRASS.length - 1, Math.floor(v * GRASS.length)))];
  }
  const jit = hash2(x, y, s + 5);
  let c: RGB = mixc(LUSH, DRY, Math.max(0, Math.min(1, (m - 0.35) * 2)));
  // Even within the same level, slightly brighter the higher it is (a hint of gentle relief)
  const frac = ((h - SEA_LEVEL - 1) & 15) / 15;
  const k = 0.92 + patch * 0.14 + jit * 0.04 + (frac - 0.5) * 0.07;
  if (lvl <= 5) {
    c = c.map((v) => v * (1 - 0.045 * (lvl - 1))) as RGB;
    if (lvl === 5) c = mixc(c, ROCK, 0.35);
  } else if (lvl <= 7) c = mixc(ROCK, c, lvl === 6 ? 0.3 : 0.12);
  else if (lvl === 8) c = HIGH_ROCK;
  else if (lvl === 9) c = mixc(HIGH_ROCK, SNOW, 0.6);
  else c = SNOW;
  if (lvl >= 9) {
    // Snow surface: avoid monotony with bluish shadows and uneven ice
    const ice = vnoise(x / 3.2, y / 3.2, s + 31);
    c = mixc(c, [196, 212, 236], Math.max(0, ice - 0.35) * 0.9);
  }
  return [c[0] * k, c[1] * k, c[2] * k];
}

export function waterRGB(h: number): RGB {
  const d = Math.max(0, Math.min(1, (SEA_LEVEL - h) / SEA_LEVEL));
  return mixc(SHALLOW, DEEP, Math.pow(d, 0.8));
}

/** Forest density (0..1). Trees are placed only on grassland (levels 2-5) */
export function forestAt(map: GameMap, x: number, y: number): number {
  const s = map.seed;
  const f = vnoise(x / 17, y / 17, s + 77) * 0.72 + vnoise(x / 5, y / 5, s + 91) * 0.28;
  return Math.max(0, Math.min(1, (f - 0.5) / 0.18));
}

const HW = TILE_W / 2;
const HH = TILE_H / 2;

type Side = 'N' | 'E' | 'S' | 'W';
/** Edge endpoints (x0,y0,x1,y1): N = top -> right, E = right -> bottom, S = bottom -> left, W = left -> top */
function edge(px: number, py: number, side: Side): [number, number, number, number] {
  switch (side) {
    case 'N':
      return [px, py, px + HW, py + HH];
    case 'E':
      return [px + HW, py + HH, px, py + TILE_H];
    case 'S':
      return [px, py + TILE_H, px - HW, py + HH];
    default:
      return [px - HW, py + HH, px, py];
  }
}

/** Fill a band along an edge (width f from the edge toward the centre) */
function strip(ctx: CanvasRenderingContext2D, px: number, py: number, side: Side, f: number, fill: string, alpha: number): void {
  const [x0, y0, x1, y1] = edge(px, py, side);
  const cx = px;
  const cy = py + HH;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x1 + (cx - x1) * f, y1 + (cy - y1) * f);
  ctx.lineTo(x0 + (cx - x0) * f, y0 + (cy - y0) * f);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}

function diamond(ctx: CanvasRenderingContext2D, px: number, py: number): void {
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.lineTo(px + HW, py + HH);
  ctx.lineTo(px, py + TILE_H);
  ctx.lineTo(px - HW, py + HH);
  ctx.closePath();
}

export interface Neighbors {
  n: number;
  e: number;
  s: number;
  w: number;
}

/** Cliff walls (+x side = E face, +y side = S face). With strata lines and a shadow at the foot */
function drawWall(ctx: CanvasRenderingContext2D, px: number, py: number, side: 'E' | 'S', steps: number, top: RGB, sandy: boolean, detail: boolean): void {
  const d = steps * LEVEL_PX;
  const [x0, y0, x1, y1] = edge(px, py, side);
  const base = mixc(SOIL, top, sandy ? 0.6 : 0.25);
  const k = side === 'E' ? 0.74 : 0.56;
  ctx.fillStyle = css(base, k);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x1, y1 + d);
  ctx.lineTo(x0, y0 + d);
  ctx.closePath();
  ctx.fill();
  // Darker toward the foot
  ctx.fillStyle = 'rgba(20,10,0,0.22)';
  ctx.beginPath();
  ctx.moveTo(x0, y0 + d * 0.55);
  ctx.lineTo(x1, y1 + d * 0.55);
  ctx.lineTo(x1, y1 + d);
  ctx.lineTo(x0, y0 + d);
  ctx.closePath();
  ctx.fill();
  if (detail) {
    // Strata lines
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1;
    for (let i = 1; i < steps; i++) {
      ctx.beginPath();
      ctx.moveTo(x0, y0 + i * LEVEL_PX);
      ctx.lineTo(x1, y1 + i * LEVEL_PX);
      ctx.stroke();
    }
    // Highlight on the top edge
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.moveTo(x0, y0 + 0.5);
    ctx.lineTo(x1, y1 + 0.5);
    ctx.stroke();
  }
}

/** Ground surface (the top face of a tile). lvl=0 is the water surface */
export function drawTerrainTile(
  ctx: CanvasRenderingContext2D,
  map: GameMap,
  tx: number,
  ty: number,
  px: number,
  py: number,
  lvl: number,
  h: number,
  nb: Neighbors,
  detail: boolean,
  occupied: boolean,
  /** For coarse LOD: fill the top face with this color and skip decoration */
  override?: string,
): void {
  const seed = map.seed;
  if (lvl > 0) {
    const top = landColor(map, tx, ty, lvl, h);
    const sandy = lvl === 1 && h <= SEA_LEVEL + 3;
    if (nb.e < lvl) drawWall(ctx, px, py, 'E', lvl - nb.e, top, sandy, detail);
    if (nb.s < lvl) drawWall(ctx, px, py, 'S', lvl - nb.s, top, sandy, detail);
    const fill = override ?? css(top);
    ctx.fillStyle = fill;
    diamond(ctx, px, py);
    ctx.fill();
    ctx.strokeStyle = fill; // hides the seams (hairlines)
    ctx.lineWidth = 1;
    ctx.stroke();

    // Shadow at the foot of a higher neighbour (N/W sides)
    const dN = nb.n - lvl;
    const dW = nb.w - lvl;
    if (dN > 0) strip(ctx, px, py, 'N', 0.2, '#000', 0.16 + 0.05 * Math.min(dN, 3));
    if (dW > 0) strip(ctx, px, py, 'W', 0.2, '#000', 0.12 + 0.05 * Math.min(dW, 3));
    // Damp sand/soil by the water
    if (lvl === 1) {
      if (nb.n === 0) strip(ctx, px, py, 'N', 0.16, '#6a5a38', 0.28);
      if (nb.w === 0) strip(ctx, px, py, 'W', 0.16, '#6a5a38', 0.28);
    }
    if (!detail || occupied || override) return;

    const hv = hash2(tx, ty, seed + 41);
    if (sandy) {
      ctx.fillStyle = 'rgba(120,100,60,0.35)';
      for (let i = 0; i < 4; i++) {
        const u = hash2(tx, ty, seed + 100 + i);
        const v = hash2(tx, ty, seed + 200 + i);
        ctx.fillRect(px + (u - v) * HW * 0.8, py + (u + v) * HH * 0.8 + 3, 1.4, 1);
      }
    } else if (lvl <= 5) {
      // A fixed ordered-dither pattern (one of four, picked per tile) in the next shade of the ladder: a regular texture that repeats cleanly
      const shade = css(top, 0.88);
      const pat = Math.floor(hash2(tx, ty, seed + 55) * 4);
      const cx0 = Math.round(px);
      const cy0 = Math.round(py);
      ctx.fillStyle = shade;
      for (let j = 0; j < 14; j++) {
        const yy = j * 2 + (pat & 1);
        const rowHalf = Math.round(HW * (1 - Math.abs(yy - HH) / HH) * 0.9);
        for (let xx = -rowHalf + ((j + pat) % 4); xx <= rowHalf; xx += 4) ctx.fillRect(cx0 + xx, cy0 + yy + 1, 1, 1);
      }
      // Tufts of grass
      const dark = css(top, 0.82);
      const light = css(top, 1.14);
      for (let i = 0; i < 2; i++) {
        const u = 0.12 + hash2(tx, ty, seed + 300 + i) * 0.76;
        const v = 0.12 + hash2(tx, ty, seed + 400 + i) * 0.76;
        const gx = px + (u - v) * HW;
        const gy = py + (u + v) * HH;
        ctx.fillStyle = i & 1 ? dark : light;
        ctx.fillRect(Math.round(gx) - 1, Math.round(gy) - 2, 1, 3);
        ctx.fillRect(Math.round(gx) + 1, Math.round(gy) - 1, 1, 2);
      }
      if (hv > 0.965) {
        const col = hv > 0.985 ? '#fff6a8' : hv > 0.975 ? '#ffffff' : '#f6a0c0';
        ctx.fillStyle = col;
        ctx.fillRect(px + (hash2(tx, ty, seed + 9) - 0.5) * 24, py + 10 + hash2(tx, ty, seed + 10) * 10, 2, 2);
      }
    } else if (lvl <= 8) {
      // Cracks in the rock face
      ctx.strokeStyle = 'rgba(40,30,20,0.28)';
      ctx.lineWidth = 1;
      const u = hash2(tx, ty, seed + 500);
      const v = hash2(tx, ty, seed + 501);
      const gx = px + (u - v) * HW * 0.6;
      const gy = py + 6 + (u + v) * HH * 0.6;
      ctx.beginPath();
      ctx.moveTo(gx - 5, gy);
      ctx.lineTo(gx, gy + 2);
      ctx.lineTo(gx + 6, gy - 1);
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(150,175,215,0.22)';
      ctx.fillRect(px - 8 + hash2(tx, ty, seed + 600) * 10, py + 8 + hash2(tx, ty, seed + 601) * 8, 7, 2);
    }

    // Trees
    if (!sandy && lvl <= 6) {
      const dens = forestAt(map, tx, ty);
      if (dens > 0) {
        const n = (hash2(tx, ty, seed + 61) < dens * 0.95 ? 1 : 0) + (hash2(tx, ty, seed + 62) < dens * 0.45 ? 1 : 0);
        for (let i = 0; i < n; i++) {
          const u = 0.22 + hash2(tx, ty, seed + 70 + i) * 0.56;
          const v = 0.22 + hash2(tx, ty, seed + 80 + i) * 0.56;
          const conifer = lvl >= 4 || hash2(tx, ty, seed + 90 + i) < 0.28;
          drawTree(ctx, px + (u - v) * HW, py + (u + v) * HH, conifer, hash2(tx, ty, seed + 95 + i), top);
        }
      }
    }
    return;
  }

  // Water surface
  const wc = waterRGB(h);
  const fill = override ?? css(wc);
  ctx.fillStyle = fill;
  diamond(ctx, px, py);
  ctx.fill();
  ctx.strokeStyle = fill;
  ctx.lineWidth = 1;
  ctx.stroke();
  // Shore: a band of light blue and white surf at the water's edge
  const shore: [Side, number][] = [
    ['N', nb.n],
    ['E', nb.e],
    ['S', nb.s],
    ['W', nb.w],
  ];
  for (const [side, l] of shore) {
    if (l > 0 && !override) {
      strip(ctx, px, py, side, 0.34, '#bfeaff', 0.28);
      strip(ctx, px, py, side, 0.12, '#ffffff', 0.55);
    }
  }
  if (detail) {
    // Glitter
    const g = hash2(tx, ty, seed + 7);
    if (g > 0.86) {
      const u = hash2(tx, ty, seed + 8);
      const v = hash2(tx, ty, seed + 9);
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1;
      const gx = px + (u - v) * HW * 0.7;
      const gy = py + (u + v) * HH * 0.7 + 2;
      ctx.beginPath();
      ctx.moveTo(gx - 4, gy);
      ctx.lineTo(gx + 4, gy);
      ctx.stroke();
    }
  }
}

// ---- Pixel-art trees at 1x: leafy clumps in four flat tones, lit from the top left, a few species and autumn colours ----
const spriteCache = new Map<string, HTMLCanvasElement>();
type Lobe = [number, number, number, number]; // centre x, centre y, radius x, radius y

/** Paint a crown made of ellipses into a pixel canvas. Each pixel gets one of four tones from where it faces the light */
function paintCrown(g: CanvasRenderingContext2D, w: number, h: number, lobes: Lobe[], tones: string[]): void {
  const tone = new Int8Array(w * h).fill(-1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = -1;
      let bestD = 9;
      for (const [cx, cy, rx, ry] of lobes) {
        const nx = (x + 0.5 - cx) / rx;
        const ny = (y + 0.5 - cy) / ry;
        const d = nx * nx + ny * ny;
        if (d <= 1 && d < bestD) {
          bestD = d;
          const lit = -(nx * 0.6 + ny * 0.8); // +1 = facing the top left
          const chk = (x + y) & 1 ? 0.12 : -0.12; // a checker dither, only where two bands meet
          best = lit + chk > 0.3 ? 0 : lit + chk > -0.3 ? 1 : 2;
        }
      }
      tone[y * w + x] = best;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let t = tone[y * w + x];
      if (t < 0) continue;
      const right = x + 1 >= w || tone[y * w + x + 1] < 0;
      const below = y + 1 >= h || tone[(y + 1) * w + x] < 0;
      t = right || below ? 3 : t; // dark outline on the lower right only
      g.fillStyle = tones[t];
      g.fillRect(x, y, 1, 1);
    }
  }
}

const toneSet = (base: RGB): string[] => [css(base, 1.3), css(base, 1.02), css(base, 0.76), css(base, 0.48)];
/** Autumn colours of a zelkova (yellow, orange, red-brown) */
const AUTUMN: RGB[] = [
  [204, 160, 44],
  [214, 120, 38],
  [168, 72, 40],
];

/** A line of 1-pixel squares (Bresenham), `thick` pixels wide */
function pixLine(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, thick = 1): void {
  g.fillStyle = color;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    g.fillRect(x0, y0, thick, 1);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}

const BARK = '#58402f';
const BARK_LIT = '#7c6044';
const PINE_BARK = '#8a4a2c';
const PINE_BARK_LIT = '#b06a3e';
const PINE_BARK_DARK = '#5a301c';

/**
 * Kinds: 0-1 zelkova (keyaki: a vase-shaped tree, a short trunk that forks into branches carrying a wide crown of leaf clumps),
 * 2-3 pine (matsu: a crooked reddish trunk with flat, cloud-like pads of needles), 5-7 zelkova in autumn colours, 8 a bare zelkova
 */
export function treeSprite(kind: number, ground: RGB): HTMLCanvasElement {
  let c = spriteCache.get(`${kind}`);
  if (c) return c;
  const pine = kind === 2 || kind === 3;
  const w = pine ? 30 : 32;
  const h = pine ? 40 : 38;
  c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  if (pine) {
    const flip = kind === 3 ? -1 : 1; // the second pine leans the other way
    const m = (x: number) => (flip > 0 ? x : w - 1 - x);
    // A crooked trunk: thick at the base, leaning and bending, lit on the left
    const pts: [number, number][] = [
      [15, h - 1],
      [14, h - 11],
      [16, h - 20],
      [14, h - 28],
      [15, h - 34],
    ];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      const t = i < 2 ? 4 : 3;
      pixLine(g, m(ax) - (flip < 0 ? t - 1 : 0), ay, m(bx) - (flip < 0 ? t - 1 : 0), by, PINE_BARK, t);
      pixLine(g, m(ax) - (flip < 0 ? t - 1 : 0), ay, m(bx) - (flip < 0 ? t - 1 : 0), by, PINE_BARK_LIT, 1);
      pixLine(g, m(ax) + (flip > 0 ? t - 1 : 0), ay, m(bx) + (flip > 0 ? t - 1 : 0), by, PINE_BARK_DARK, 1);
    }
    // A bare side branch
    pixLine(g, m(16), h - 18, m(24), h - 24, PINE_BARK, 2);
    const base = mixc([46, 102, 66], ground, 0.06);
    const pads: Lobe[] = [
      [m(15), 3.6, 4.8, 2.8],
      [m(10), 7.4, 4.6, 2.8],
      [m(20), 8, 4.4, 2.8],
      [m(6), 12, 4.6, 3],
      [m(14), 12.6, 5.2, 3],
      [m(23), 14, 4.2, 2.6],
      [m(9), 18.6, 5.2, 3],
      [m(18), 19.4, 5.2, 3],
      [m(25), 24, 3.8, 2.4],
      [m(5), 25, 3.6, 2.2],
    ];
    paintCrown(g, w, h, pads, toneSet(base));
  } else {
    // The trunk and the main limbs of the vase, seen in the gaps between the leaf clumps
    const cx = 16;
    pixLine(g, cx - 2, h - 1, cx - 2, h - 11, BARK, 4);
    pixLine(g, cx - 2, h - 1, cx - 2, h - 11, BARK_LIT, 1);
    const limbs: [number, number, number, number][] = [
      [cx, h - 11, 6, 16],
      [cx, h - 11, 26, 16],
      [cx, h - 12, cx, 8],
      [cx - 1, h - 15, 10, 9],
      [cx + 1, h - 15, 22, 9],
    ];
    for (const [x0, y0, x1, y1] of limbs) pixLine(g, x0, y0, x1, y1, BARK, 2);
    if (kind === 8) {
      // Bare in winter: fine forks on every limb, no leaves
      for (const [x0, y0, x1, y1] of limbs) {
        pixLine(g, x1, y1, x1 - 3, y1 - 4, BARK, 1);
        pixLine(g, x1, y1, x1 + 3, y1 - 4, BARK, 1);
        pixLine(g, (x0 + x1) >> 1, (y0 + y1) >> 1, ((x0 + x1) >> 1) + (x1 < cx ? -4 : 4), ((y0 + y1) >> 1) - 3, BARK, 1);
      }
    } else {
      const base: RGB = kind >= 5 ? AUTUMN[kind - 5] : kind === 1 ? [92, 144, 54] : [80, 136, 52];
      const jit = kind === 1 ? 1 : 0;
      const clumps: Lobe[] = [
        [16, 4.6, 4.2, 3.4],
        [10.5 + jit, 6.2, 4, 3.4],
        [21.5 - jit, 6.2, 4, 3.4],
        [6, 10 + jit, 3.8, 3.2],
        [26, 10 - jit, 3.8, 3.2],
        [14, 9.6, 4.4, 3.6],
        [19.5, 10.4, 4.2, 3.4],
        [9.6, 13.6, 4, 3.4],
        [23, 14, 3.8, 3.2],
        [16, 14.6, 4.4, 3.6],
        [4.2, 16.6, 3.2, 2.8],
        [28, 17, 3.2, 2.8],
        [12.6, 18.2, 3.8, 3],
        [19.6, 18.6, 3.8, 3],
        [8, 19.6, 3, 2.6],
        [24.4, 20, 3, 2.6],
      ];
      paintCrown(g, w, h - 12, clumps, toneSet(base));
    }
  }
  spriteCache.set(`${kind}`, c);
  return c;
}

/** One tree. (x,y) is the base. Whole-pixel position, drawn at its own size */
function drawTree(ctx: CanvasRenderingContext2D, x: number, y: number, conifer: boolean, r: number, ground: RGB): void {
  const pick = Math.floor(r * 997) % 10;
  const kind = conifer ? 2 + (pick & 1) : r > 0.985 ? 8 : r > 0.93 ? 5 + (pick % 3) : pick & 1;
  const spr = treeSprite(kind, ground);
  ctx.fillStyle = css(ground, 0.68); // a hard shadow in one darker ground colour, no transparency
  ctx.fillRect(Math.round(x - spr.width / 4), Math.round(y - 1), Math.round(spr.width * 0.75), 2);
  ctx.drawImage(spr, Math.round(x - spr.width / 2), Math.round(y - spr.height));
}

/** Cell color at a coarse LOD (forests darker, water by depth) */
export function lodCellColor(map: GameMap, sx: number, sy: number, lvl: number, h: number): string {
  if (lvl === 0) return css(waterRGB(h));
  const c = landColor(map, sx, sy, lvl, h);
  if (lvl <= 6 && !(lvl === 1 && h <= SEA_LEVEL + 3)) {
    const f = forestAt(map, sx, sy);
    if (f > 0) return css(mixc(c, [38, 98, 50], f * 0.55));
  }
  return css(c);
}
