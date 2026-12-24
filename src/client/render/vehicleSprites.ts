import { Rectangle, Texture } from 'pixi.js';
import busUrl from '../assets/bus.webp';
import aircraftUrl from '../assets/aircraft.webp';
import trainUrl from '../assets/train.webp';
import subwayUrl from '../assets/subway.webp';
import subwayDesigns from '../../shared/data/subwayDesigns.json';
import trainDesigns from '../../shared/data/trainDesigns.json';
import busDesigns from '../../shared/data/busDesigns.json';

/** Magnification of vehicle sprites (made small to match the game's tiles. Adjust here if they look too big or too small) */
export const BUS_SCALE = 0.55;
export const AIR_SCALE = 0.6;

/**
 * 8-direction sprites of buses (250 kinds) and aircraft (100 kinds). Direction k starts at 0 = +u (lower right on screen) and goes in 45-degree steps (same as dirIndex in transitLayer).
 * Aircraft atlas: one design = a strip of 8 directions side by side, 3 designs per row (cell 112x104); the origin (ground position) is at (ox,oy) in the cell.
 * Bus atlas: smooth 2x art, trimmed frames packed together; busDesigns.json has the frame table [x,y,w,h,anchorX,anchorY] per design and direction.
 */
const SPEC = {
  air: { cw: 112, ch: 104, per: 3, ox: 56, oy: 66 },
} as const;
export type VehicleKind = 'bus' | keyof typeof SPEC;
/** Bus sprites are drawn at 2x, so they are shown at half of BUS_SCALE times this */
const BUS_SHEET_SCALE = busDesigns.sc;

const base: Partial<Record<VehicleKind, Texture>> = {};
const cache = new Map<string, { tex: Texture; ax: number; ay: number; sc: number }>();

const loadImage = (url: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });

/** Carry on even on failure (then vehicles are drawn procedurally) */
let trainBase: Texture | null = null;
/** The subway trains' own atlas (design numbers 1000 and up) */
let subwayBase: Texture | null = null;
const trainCache = new Map<string, { tex: Texture; ax: number; ay: number; sc: number }>();

export async function loadVehicleSprites(): Promise<void> {
  if (base.bus) return;
  const [b, a, t, sw] = await Promise.all([loadImage(busUrl), loadImage(aircraftUrl), loadImage(trainUrl), loadImage(subwayUrl)]);
  if (b) base.bus = Texture.from(b);
  if (a) base.air = Texture.from(a);
  if (t) trainBase = Texture.from(t);
  if (sw) subwayBase = Texture.from(sw);
  if (base.air) base.air.source.scaleMode = 'nearest';
  if (base.bus) base.bus.source.scaleMode = 'linear';
  for (const x of [trainBase, subwayBase]) if (x) x.source.scaleMode = 'linear';
}

/** Sprite numbers from here up belong to the subway atlas (see tools/vehicle-sprites/subway.py) */
const SUBWAY_DESIGN_BASE = 1000;

type TrainMeta = { sc: number; h: number[][]; m: number[][] };

/**
 * One rail car's sprite (an atlas with the margins trimmed). head = the lead car (with a cab) / middle car. dir is 0-7.
 * The last car can be flipped by using the lead car with dir+4. sc is the scale that fits one car's length to the game's car spacing.
 */
export function trainFrame(design: number, head: boolean, dir: number): { tex: Texture; ax: number; ay: number; sc: number } | null {
  const atlas = design >= SUBWAY_DESIGN_BASE ? subwayBase : trainBase;
  if (!atlas) return null;
  const key = `${design}|${head ? 1 : 0}|${dir}`;
  let e = trainCache.get(key);
  if (!e) {
    const meta = ((design >= SUBWAY_DESIGN_BASE ? subwayDesigns.designs : trainDesigns.designs) as unknown as Record<string, TrainMeta>)[String(design)];
    const f = meta?.[head ? 'h' : 'm'][dir];
    if (!meta || !f) return null;
    e = { tex: new Texture({ source: atlas.source, frame: new Rectangle(f[0], f[1], f[2], f[3]) }), ax: f[4] / f[2], ay: f[5] / f[3], sc: meta.sc };
    trainCache.set(key, e);
  }
  return e;
}

export const trainSpritesReady = (): boolean => trainBase !== null;

export const vehicleSpritesReady = (kind: VehicleKind): boolean => !!base[kind];

/** Trains, subway cars and buses are smooth 2x art: always scaled linearly. Aircraft (still pixel art): nearest when close, linear when far */
export function setVehicleSmoothing(zoom: number): void {
  const mode = zoom >= 1 ? 'nearest' : 'linear';
  if (base.air && base.air.source.scaleMode !== mode) base.air.source.scaleMode = mode;
  if (base.bus && base.bus.source.scaleMode !== 'linear') base.bus.source.scaleMode = 'linear';
  for (const t of [trainBase, subwayBase]) if (t && t.source.scaleMode !== 'linear') t.source.scaleMode = 'linear';
}

/** The texture and anchor for (kind, design, direction). sc = the scale to multiply the usual vehicle scale by (0.5 for 2x art). null if the atlas is not loaded */
export function vehicleFrame(kind: VehicleKind, design: number, dir: number): { tex: Texture; ax: number; ay: number; sc: number } | null {
  const b = base[kind];
  if (!b) return null;
  const key = `${kind}|${design}|${dir}`;
  let e = cache.get(key);
  if (!e) {
    if (kind === 'bus') {
      const f = (busDesigns.f as (number[] | null)[][])[design]?.[dir];
      if (!f) return null;
      e = { tex: new Texture({ source: b.source, frame: new Rectangle(f[0], f[1], f[2], f[3]) }), ax: f[4] / f[2], ay: f[5] / f[3], sc: BUS_SHEET_SCALE };
    } else {
      const s = SPEC[kind];
      const x = (design % s.per) * s.cw * 8 + dir * s.cw;
      const y = Math.floor(design / s.per) * s.ch;
      e = { tex: new Texture({ source: b.source, frame: new Rectangle(x, y, s.cw, s.ch) }), ax: s.ox / s.cw, ay: s.oy / s.ch, sc: 1 };
    }
    cache.set(key, e);
  }
  return e;
}
