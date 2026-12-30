import { Rectangle, Texture } from 'pixi.js';
import { BUS_SCALE, trainFrame, vehicleFrame } from './vehicleSprites';

/** Lamps of buses and trains at night: white-yellow ones at the front with a pool of light on the ground, red ones at the back */

/** Unit vector (tiles) of each of the 8 directions; the order is the one of the vehicle sprites (0 = +u, lower right on screen) */
const R = Math.SQRT1_2;
const DIRS: readonly [number, number][] = [
  [1, 0],
  [R, R],
  [0, 1],
  [-R, R],
  [-1, 0],
  [-R, -R],
  [0, -1],
  [R, -R],
];

/** How brightly the lamps are lit (0 = off, 1 = full) at an hour of the day (0-24). They come on at dusk and go out after dawn, over about an hour */
export function lampLevel(hour: number): number {
  const evening = (hour - 17.4) / 1.1;
  const morning = (6.6 - hour) / 1.1;
  return Math.max(0, Math.min(1, Math.max(evening, morning)));
}

/** Where the lamps of a vehicle sit: distances from its centre to the front and back ends and to each side (tiles), and the height (px) */
export interface LampShape {
  nose: number;
  tail: number;
  side: number;
  z: number;
}

/** Screen px of one tile when moving straight left/right on the screen */
const DIAG = 32 * Math.SQRT2;
const shapes = new Map<string, LampShape>();

/** Measured from the sprites themselves (the side view gives the length, the front view the width), so the lamps fit every design */
export function lampShape(kind: 'bus' | 'rail', design: number): LampShape {
  const key = `${kind}${design}`;
  const known = shapes.get(key);
  if (known) return known;
  const frame = (dir: number) => (kind === 'bus' ? vehicleFrame('bus', design, dir) : trainFrame(design, true, dir));
  const long = frame(7);
  const wide = frame(1);
  if (!long || !wide) return { nose: 0.25, tail: 0.25, side: 0.08, z: 4 }; // the simple shapes drawn when the sprites are missing
  const sc = long.sc * (kind === 'bus' ? BUS_SCALE : 1);
  const w = long.tex.frame.width * sc;
  const maglev = kind === 'rail' && design >= 2000; // its nose is narrow and low
  const shape: LampShape = {
    nose: (w * (1 - long.ax)) / DIAG,
    tail: (w * long.ax) / DIAG,
    side: (wide.tex.frame.width * sc * (kind === 'bus' ? 0.23 : maglev ? 0.2 : 0.28)) / DIAG,
    z: sc * (kind === 'bus' ? 11 : 5.5),
  };
  shapes.set(key, shape);
  return shape;
}

/** The lamps on one end that can be seen from the camera (tile offsets from the centre). end: 1 = front, -1 = back */
export function lampSpots(shape: LampShape, dir: number, end: 1 | -1): [number, number][] {
  const [dx, dy] = DIRS[dir];
  const toward = (dx + dy) * end; // > 0: this end faces the camera
  if (toward < -0.01) return [];
  const along = end === 1 ? shape.nose : -shape.tail;
  const at = (s: number): [number, number] => [dx * along - dy * s, dy * along + dx * s];
  if (toward > 0.01) return [at(-shape.side), at(shape.side)];
  return [at(dx > 0 ? shape.side : -shape.side)]; // seen from the side: only the near lamp
}

/** The front end of the vehicle: the pool of light starts here */
export const lampNose = (shape: LampShape, dir: number): [number, number] => [DIRS[dir][0] * shape.nose, DIRS[dir][1] * shape.nose];

/** Texture px per world px */
const BEAM_RES = 1.6;
const GLOW_RES = 5;
const CELL = 160;
const GLOW = 64;
/** All light pictures share one texture, so a street full of vehicles is still drawn in few batches */
let atlas: { beams: Texture[]; white: Texture; red: Texture } | null = null;

export const BEAM_SCALE = 1 / BEAM_RES;
export const GLOW_SCALE = 1 / GLOW_RES;

export function lampTextures(): { beams: Texture[]; white: Texture; red: Texture } {
  if (atlas) return atlas;
  const canvas = document.createElement('canvas');
  canvas.width = CELL * 4;
  canvas.height = CELL * 2 + GLOW;
  const ctx = canvas.getContext('2d')!;
  DIRS.forEach(([dx, dy], k) => {
    ctx.save();
    const x = (k % 4) * CELL;
    const y = (k >> 2) * CELL;
    ctx.beginPath();
    ctx.rect(x, y, CELL, CELL);
    ctx.clip();
    ctx.translate(x + CELL / 2, y + CELL / 2);
    ctx.scale(BEAM_RES, BEAM_RES);
    // Draw on the ground: the x axis runs along the vehicle, the y axis across it, in tiles
    ctx.transform((dx - dy) * 32, (dx + dy) * 16, (-dy - dx) * 32, (dx - dy) * 16, 0, 0);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(255,232,160,0.16)');
    g.addColorStop(0.45, 'rgba(255,228,150,0.09)');
    g.addColorStop(1, 'rgba(255,224,140,0)');
    ctx.fillStyle = g;
    // Several cones on top of each other: bright in the middle, soft at the edges
    for (let i = 1; i <= 7; i++) {
      const s = i / 7;
      ctx.beginPath();
      ctx.moveTo(0, -0.05 * s);
      ctx.lineTo(1, -0.34 * s);
      ctx.lineTo(1, 0.34 * s);
      ctx.lineTo(0, 0.05 * s);
      ctx.fill();
    }
    ctx.restore();
  });
  const glow = (n: number, core: string, halo: string) => {
    const c = GLOW / 2;
    const g = ctx.createRadialGradient(n * GLOW + c, CELL * 2 + c, 0, n * GLOW + c, CELL * 2 + c, c);
    g.addColorStop(0, `rgba(${core},1)`);
    g.addColorStop(0.16, `rgba(${core},1)`);
    g.addColorStop(0.3, `rgba(${halo},0.5)`);
    g.addColorStop(1, `rgba(${halo},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(n * GLOW, CELL * 2, GLOW, GLOW);
  };
  glow(0, '255,250,225', '255,220,130');
  glow(1, '255,70,50', '255,40,30');
  const source = Texture.from(canvas).source;
  const cut = (x: number, y: number, s: number) => new Texture({ source, frame: new Rectangle(x, y, s, s) });
  atlas = { beams: DIRS.map((_, k) => cut((k % 4) * CELL, (k >> 2) * CELL, CELL)), white: cut(0, CELL * 2, GLOW), red: cut(GLOW, CELL * 2, GLOW) };
  return atlas;
}
