import { Rectangle, Texture } from 'pixi.js';
import busUrl from '../assets/bus.webp';
import aircraftUrl from '../assets/aircraft.webp';
import trainUrl from '../assets/train.webp';
import subwayUrl from '../assets/subway.webp';
import maglevUrl from '../assets/maglev.png';
import maglevDesigns from '../../shared/data/maglevDesigns.json';
import subwayDesigns from '../../shared/data/subwayDesigns.json';
import trainDesigns from '../../shared/data/trainDesigns.json';
import busDesigns from '../../shared/data/busDesigns.json';
import airDesigns from '../../shared/data/airDesigns.json';

/** Magnification of vehicle sprites (made small to match the game's tiles. Adjust here if they look too big or too small) */
export const BUS_SCALE = 0.4;
/** Articulated buses (designs 30-39) are drawn smaller still, so one is about as long as a train car */
const ARTIC_SCALE = 0.8;
export const AIR_SCALE = 0.6;

/**
 * 8-direction sprites of buses (250 kinds) and aircraft (100 kinds). Direction k starts at 0 = +u (lower right on screen) and goes in 45-degree steps (same as dirIndex in transitLayer).
 * Both atlases are smooth 2x art with trimmed frames packed together; busDesigns.json / airDesigns.json hold the frame table [x,y,w,h,anchorX,anchorY] per design and direction.
 */
export type VehicleKind = 'bus' | 'air';
const TABLES: Record<VehicleKind, { sc: number; f: (number[] | null)[][] }> = { bus: busDesigns, air: airDesigns };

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
/** The maglev trains' own atlas (design numbers 2000 and up) */
let maglevBase: Texture | null = null;
const trainCache = new Map<string, { tex: Texture; ax: number; ay: number; sc: number }>();

export async function loadVehicleSprites(): Promise<void> {
  if (base.bus) return;
  const [b, a, t, sw, mg] = await Promise.all([loadImage(busUrl), loadImage(aircraftUrl), loadImage(trainUrl), loadImage(subwayUrl), loadImage(maglevUrl)]);
  if (b) base.bus = Texture.from(b);
  if (a) base.air = Texture.from(a);
  if (t) trainBase = Texture.from(t);
  if (sw) subwayBase = Texture.from(sw);
  if (mg) maglevBase = Texture.from(mg);
  for (const x of [base.bus, base.air, trainBase, subwayBase, maglevBase]) if (x) x.source.scaleMode = 'linear';
}

/** Sprite numbers from here up belong to the subway atlas (see tools/vehicle-sprites/subway.py) */
const SUBWAY_DESIGN_BASE = 1000;
/** Sprite numbers from here up belong to the maglev atlas (see tools/vehicle-sprites/maglev.py) */
const MAGLEV_DESIGN_BASE = 2000;

type TrainMeta = { sc: number; h: number[][]; m: number[][] };

/**
 * One rail car's sprite (an atlas with the margins trimmed). head = the lead car (with a cab) / middle car. dir is 0-7.
 * The last car can be flipped by using the lead car with dir+4. sc is the scale that fits one car's length to the game's car spacing.
 */
export function trainFrame(design: number, head: boolean, dir: number): { tex: Texture; ax: number; ay: number; sc: number } | null {
  const atlas = design >= MAGLEV_DESIGN_BASE ? maglevBase : design >= SUBWAY_DESIGN_BASE ? subwayBase : trainBase;
  if (!atlas) return null;
  const key = `${design}|${head ? 1 : 0}|${dir}`;
  let e = trainCache.get(key);
  if (!e) {
    const meta = (
      (design >= MAGLEV_DESIGN_BASE ? maglevDesigns.designs : design >= SUBWAY_DESIGN_BASE ? subwayDesigns.designs : trainDesigns.designs) as unknown as Record<string, TrainMeta>
    )[String(design)];
    const f = meta?.[head ? 'h' : 'm'][dir];
    if (!meta || !f) return null;
    e = { tex: new Texture({ source: atlas.source, frame: new Rectangle(f[0], f[1], f[2], f[3]) }), ax: f[4] / f[2], ay: f[5] / f[3], sc: meta.sc };
    trainCache.set(key, e);
  }
  return e;
}

export const trainSpritesReady = (): boolean => trainBase !== null;

export const vehicleSpritesReady = (kind: VehicleKind): boolean => !!base[kind];

/** All vehicle sprites are smooth 2x art: always scaled linearly (the argument is kept for callers) */
export function setVehicleSmoothing(_zoom: number): void {
  for (const t of [base.bus, base.air]) if (t && t.source.scaleMode !== 'linear') t.source.scaleMode = 'linear';
  for (const t of [trainBase, subwayBase, maglevBase]) if (t && t.source.scaleMode !== 'linear') t.source.scaleMode = 'linear';
}

/** The texture and anchor for (kind, design, direction). sc = the scale to multiply the usual vehicle scale by (0.5 for 2x art). null if the atlas is not loaded */
export function vehicleFrame(kind: VehicleKind, design: number, dir: number): { tex: Texture; ax: number; ay: number; sc: number } | null {
  const b = base[kind];
  if (!b) return null;
  const key = `${kind}|${design}|${dir}`;
  let e = cache.get(key);
  if (!e) {
    const f = TABLES[kind].f[design]?.[dir];
    if (!f) return null;
    e = {
      tex: new Texture({ source: b.source, frame: new Rectangle(f[0], f[1], f[2], f[3]) }),
      ax: f[4] / f[2],
      ay: f[5] / f[3],
      sc: TABLES[kind].sc * (kind === 'bus' && design >= 30 && design < 40 ? ARTIC_SCALE : 1),
    };
    cache.set(key, e);
  }
  return e;
}
