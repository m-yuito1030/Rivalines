import { TILE_H, TILE_W } from '../../shared/world/constants';

/**
 * Seamless grass detail for the ground tiles. One tileable texture (blades and soft mottling, transparent so it works on any green) is
 * sampled by WORLD position, so neighbouring tiles continue each other. A tile only needs the part of the texture under it, and that part
 * repeats every (tx-ty) mod 8, (tx+ty) mod 16, so the diamond-shaped pieces are cut once and reused.
 */
const PERIOD = 256; // texture period in game pixels
const RES = 2; // texture pixels per game pixel (crisp when the map is drawn at 2x)
const TEX = PERIOD * RES;
const HW = TILE_W / 2;
const HH = TILE_H / 2;

let texture: HTMLCanvasElement | null = null;
const pieces = new Map<number, HTMLCanvasElement>();

function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => ((s = Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function buildTexture(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = TEX;
  const g = c.getContext('2d')!;
  const rnd = makeRng(20261224);
  /** Draw a shape at its place and at the wrapped places, so the texture tiles without seams */
  const wrapped = (x: number, y: number, r: number, f: (dx: number, dy: number) => void) => {
    for (const ox of x < r ? [0, TEX] : x > TEX - r ? [0, -TEX] : [0]) for (const oy of y < r ? [0, TEX] : y > TEX - r ? [0, -TEX] : [0]) f(ox, oy);
  };
  // Soft mottling: big faint patches, darker and lighter
  for (let i = 0; i < 160; i++) {
    const x = rnd() * TEX;
    const y = rnd() * TEX;
    const r = (14 + rnd() * 40) * RES;
    const dark = rnd() < 0.5;
    wrapped(x, y, r, (ox, oy) => {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      const col = dark ? '18,48,14' : '176,210,96';
      gr.addColorStop(0, `rgba(${col},${dark ? 0.16 : 0.12})`);
      gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr;
      g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    });
  }
  // Blades and small clumps
  g.lineCap = 'round';
  for (let i = 0; i < 11000; i++) {
    const x = rnd() * TEX;
    const y = rnd() * TEX;
    const len = (2.5 + rnd() * 5) * RES;
    const ang = -Math.PI / 2 + (rnd() - 0.5) * 1.1;
    const k = rnd();
    g.strokeStyle = k < 0.45 ? `rgba(16,46,12,${0.18 + rnd() * 0.22})` : k < 0.85 ? `rgba(150,190,80,${0.14 + rnd() * 0.2})` : `rgba(214,226,140,${0.1 + rnd() * 0.14})`;
    g.lineWidth = (0.7 + rnd() * 0.8) * RES * 0.8;
    wrapped(x, y, len, (ox, oy) => {
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      g.lineTo(x + ox + Math.cos(ang) * len, y + oy + Math.sin(ang) * len);
      g.stroke();
    });
  }
  return c;
}

/** The diamond-shaped piece of the texture under tile (tx, ty), at RES x size. Draw it at (px - HW, py) with size TILE_W x TILE_H */
export function grassPiece(tx: number, ty: number): HTMLCanvasElement {
  const a = (tx - ty) & 7;
  const b = (tx + ty) & 15;
  const key = a * 16 + b;
  let p = pieces.get(key);
  if (p) return p;
  if (!texture) texture = buildTexture();
  p = document.createElement('canvas');
  p.width = TILE_W * RES;
  p.height = TILE_H * RES;
  const g = p.getContext('2d')!;
  // World position of the tile's top vertex is (a*HW, b*HH); the piece starts HW to its left
  const u = (((a * HW - HW) % PERIOD) + PERIOD) % PERIOD;
  const v = (b * HH) % PERIOD;
  g.beginPath();
  g.moveTo(HW * RES, 0);
  g.lineTo(TILE_W * RES, HH * RES);
  g.lineTo(HW * RES, TILE_H * RES);
  g.lineTo(0, HH * RES);
  g.closePath();
  g.clip();
  g.fillStyle = g.createPattern(texture, 'repeat')!;
  g.translate(-u * RES, -v * RES);
  g.fillRect(u * RES, v * RES, TILE_W * RES, TILE_H * RES);
  pieces.set(key, p);
  return p;
}
