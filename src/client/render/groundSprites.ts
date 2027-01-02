import groundUrl from '../assets/ground.webp';
import trackUrl from '../assets/track.webp';
import groundKit from '../../shared/data/groundKit.json';
import trackKit from '../../shared/data/trackKit.json';
import { TILE_H, TILE_W } from '../../shared/world/constants';
import { lampArm, roadMarks } from './drawTile';
import { asphaltPiece } from './groundDetail';

/**
 * Prototype of the 3D ground (R-28, design C-sprites 3.1): roads, tracks, slopes, ground textures and cliff walls drawn from
 * the parts in ground.webp / track.webp (tools/ground-3d). Off unless the page is opened with ?ground3d=1 (3D paving only)
 * or ?ground3d=2 (3D paving with the world-aligned asphalt grain laid over it), so the two looks can be compared.
 * When an atlas does not load, everything is drawn the old way.
 */
export type Frame = [x: number, y: number, w: number, h: number, ax: number, ay: number];
export interface Kit {
  sc: number;
  w: number;
  h: number;
  frames: Record<string, Frame>;
}
export const GROUND_KIT = groundKit as unknown as Kit;
export const TRACK_KIT = trackKit as unknown as Kit;

/** The ground-texture kinds, in the order of the tools/ground-3d kit */
export type GroundKind = 'grass' | 'soil' | 'rock' | 'sand' | 'snow';
/** Cliff walls have their own look for soft ground and for rock */
export type WallKind = 'soil' | 'rock';

/** 0 = off, 1 = 3D paving, 2 = 3D paving + asphalt grain */
export function ground3dMode(search = typeof location === 'undefined' ? '' : location.search): number {
  const v = Number(new URLSearchParams(search).get('ground3d'));
  return v === 1 || v === 2 ? v : 0;
}

let ground: HTMLImageElement | null = null;
let track: HTMLImageElement | null = null;
let mode = 0;

const loadImage = (url: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new Image();
    // decode() before use, so the first chunk drawn with it does not pay for the decoding (design 2.2)
    img.onload = () =>
      void img.decode().then(
        () => resolve(img),
        () => resolve(img),
      );
    img.onerror = () => resolve(null);
    img.src = url;
  });

export async function loadGroundSprites(): Promise<void> {
  mode = ground3dMode();
  if (!mode || ground) return;
  [ground, track] = await Promise.all([loadImage(groundUrl), loadImage(trackUrl)]);
}

/** For tests: put atlases in place (null = failed to load) */
export function setGroundAtlases(g: HTMLImageElement | HTMLCanvasElement | null, t: HTMLImageElement | HTMLCanvasElement | null, m = 1): void {
  ground = g as HTMLImageElement | null;
  track = t as HTMLImageElement | null;
  mode = m;
  composed.clear();
}

/** For measuring: switch between the old drawing (0) and the prototype (1, 2) on one page, once the atlases are loaded */
export function setGround3dMode(m: number): void {
  mode = m;
}

export function groundSpritesReady(): boolean {
  return mode > 0 && ground !== null && track !== null;
}

/** Bytes of the atlases once decoded (width x height x 4), for the measurements of design 2.2 */
export function groundAtlasBytes(): number {
  return (GROUND_KIT.w * GROUND_KIT.h + TRACK_KIT.w * TRACK_KIT.h) * 4;
}

// ---------------------------------------------------------------- Which parts a tile uses

/** Road parts in drawing order: under layer (shadow, curb) -> paving (sidewalk, roadway) -> markings. Each layer: the centre, then the arms */
export function roadParts(road: number): string[] {
  const m = roadMarks(road);
  const out = ['road.base.c', ...m.arms.map((d) => `road.base.${d}`), 'road.pave.c', ...m.arms.map((d) => `road.pave.${d}`)];
  for (const d of m.line) out.push(`road.line.${d}`);
  for (const d of m.arrow) out.push(`road.arrow.${d}`);
  if (m.cross) for (const d of m.arms) out.push(`road.cross.${d}`);
  return out;
}

/** Track parts in drawing order: the ballast bed (centre when an orthogonal arm or no arm, then the arms), then the sleepers and rails of each arm */
export function railParts(conn: number): string[] {
  const arms = [0, 1, 2, 3, 4, 5, 6, 7].filter((d) => conn & (1 << d));
  const square = arms.length === 0 || arms.some((d) => d < 4);
  return [...(square ? ['rail.bed.c'] : []), ...arms.map((d) => `rail.bed.${d}`), ...arms.map((d) => `rail.track.${d}`)];
}

/** The lamp frame beside a straight road (the same tiles as the old roadLamp), or null */
export function lampPart(road: number, hv: number): string | null {
  const d = lampArm(road, hv);
  return d < 0 ? null : `road.lamp.${d & 1}`;
}

/** Ground texture of a tile: the level decides the kind, the tile's position one of 4 pieces of a texture that repeats every 2x2 tiles (so neighbours continue each other) */
export function groundTexture(lvl: number, sandy: boolean, tx: number, ty: number): string {
  const kind: GroundKind = sandy ? 'sand' : lvl <= 5 ? 'grass' : lvl === 6 ? 'soil' : lvl <= 8 ? 'rock' : 'snow';
  return `tex.${kind}.${(tx & 1) + 2 * (ty & 1)}`;
}

/** The wall frames for a drop of `steps` levels, top to bottom: 1-4 levels are one frame, more repeat the 4-level frame */
export function wallParts(side: 'E' | 'S', steps: number, lvl: number): { part: string; drop: number }[] {
  const kind: WallKind = lvl >= 6 ? 'rock' : 'soil';
  const out: { part: string; drop: number }[] = [];
  for (let done = 0; done < steps; done += 4) out.push({ part: `wall.${side}.${kind}.${Math.min(4, steps - done)}`, drop: done });
  return out;
}

// ---------------------------------------------------------------- Drawing

type Atlas = { img: CanvasImageSource; kit: Kit };
const atlasOf = (part: string): Atlas | null => {
  if (part in GROUND_KIT.frames) return ground && { img: ground, kit: GROUND_KIT };
  if (part in TRACK_KIT.frames) return track && { img: track, kit: TRACK_KIT };
  return null;
};

/** A stack of parts, put together once into one picture (sheet pixels) and reused: drawing a road tile is then a single drawImage */
interface Composed {
  canvas: HTMLCanvasElement;
  /** Where the tile centre is in the picture (sheet pixels) */
  ax: number;
  ay: number;
}
const composed = new Map<string, Composed | null>();

function compose(key: string, parts: string[]): Composed | null {
  let c = composed.get(key);
  if (c !== undefined) return c;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const found: [Atlas, Frame][] = [];
  for (const p of parts) {
    const a = atlasOf(p);
    const f = a?.kit.frames[p];
    if (!a || !f) continue;
    found.push([a, f]);
    x0 = Math.min(x0, -f[4]);
    y0 = Math.min(y0, -f[5]);
    x1 = Math.max(x1, f[2] - f[4]);
    y1 = Math.max(y1, f[3] - f[5]);
  }
  c = null;
  if (found.length) {
    const canvas = document.createElement('canvas');
    canvas.width = x1 - x0;
    canvas.height = y1 - y0;
    const g = canvas.getContext('2d')!;
    for (const [a, f] of found) g.drawImage(a.img, f[0], f[1], f[2], f[3], -x0 - f[4], -y0 - f[5], f[2], f[3]);
    c = { canvas, ax: -x0, ay: -y0 };
  }
  composed.set(key, c);
  return c;
}

/** Bytes held by the put-together pictures (for the measurements) */
export function composedBytes(): number {
  let n = 0;
  for (const c of composed.values()) if (c) n += c.canvas.width * c.canvas.height * 4;
  return n;
}

const SC = 0.5; // sheet pixels -> game pixels

/** Draw a picture whose anchor is the tile centre. (px, py) is the tile's top vertex, as everywhere in drawTile.ts */
function put(ctx: CanvasRenderingContext2D, c: Composed, px: number, py: number): void {
  ctx.drawImage(c.canvas, px - c.ax * SC, py + TILE_H / 2 - c.ay * SC, c.canvas.width * SC, c.canvas.height * SC);
}

function putPart(ctx: CanvasRenderingContext2D, part: string, px: number, py: number, lift = 0): boolean {
  const a = atlasOf(part);
  const f = a?.kit.frames[part];
  if (!a || !f) return false;
  ctx.drawImage(a.img, f[0], f[1], f[2], f[3], px - f[4] * SC, py + TILE_H / 2 - f[5] * SC + lift, f[2] * SC, f[3] * SC);
  return true;
}

let scratch: HTMLCanvasElement | null = null;

/** A road tile from the 3D parts. Returns false when the parts are not there (the caller draws the old road) */
export function drawRoad3d(ctx: CanvasRenderingContext2D, px: number, py: number, road: number, hv: number, tx: number, ty: number): boolean {
  if (!groundSpritesReady()) return false;
  const c = compose(`r${road}`, roadParts(road));
  if (!c) return false;
  if (mode === 2) {
    // The asphalt grain of the old road, laid over the 3D paving in the same world-aligned way (see drawRoad)
    scratch ??= document.createElement('canvas');
    if (scratch.width !== c.canvas.width || scratch.height !== c.canvas.height) {
      scratch.width = c.canvas.width;
      scratch.height = c.canvas.height;
    }
    const g = scratch.getContext('2d')!;
    g.clearRect(0, 0, scratch.width, scratch.height);
    g.drawImage(c.canvas, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.drawImage(asphaltPiece(tx, ty), c.ax - TILE_W, c.ay - TILE_H);
    g.globalCompositeOperation = 'source-over';
    put(ctx, { canvas: scratch, ax: c.ax, ay: c.ay }, px, py);
  } else put(ctx, c, px, py);
  const lamp = lampPart(road, hv);
  if (lamp) putPart(ctx, lamp, px, py);
  return true;
}

export function drawRail3d(ctx: CanvasRenderingContext2D, px: number, py: number, conn: number): boolean {
  if (!groundSpritesReady()) return false;
  const c = compose(`t${conn}`, railParts(conn));
  if (!c) return false;
  put(ctx, c, px, py);
  return true;
}

export function drawRamp3d(ctx: CanvasRenderingContext2D, px: number, py: number, d: number, kind: 'road' | 'rail'): boolean {
  return groundSpritesReady() && putPart(ctx, `ramp.${kind}.${d}`, px, py);
}

/** Multiply the ground texture over the tile's top face, which is already filled with its colour */
export function drawGroundTexture3d(ctx: CanvasRenderingContext2D, px: number, py: number, lvl: number, sandy: boolean, tx: number, ty: number): boolean {
  if (!groundSpritesReady()) return false;
  const op = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'multiply';
  const ok = putPart(ctx, groundTexture(lvl, sandy, tx, ty), px, py);
  ctx.globalCompositeOperation = op;
  return ok;
}

/** Multiply the wall relief (strata, darker foot) over a cliff wall already filled with its colour */
export function drawWall3d(ctx: CanvasRenderingContext2D, px: number, py: number, side: 'E' | 'S', steps: number, lvl: number): boolean {
  if (!groundSpritesReady()) return false;
  const op = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'multiply';
  let ok = true;
  for (const w of wallParts(side, steps, lvl)) ok = putPart(ctx, w.part, px, py, w.drop * 8) && ok;
  ctx.globalCompositeOperation = op;
  return ok;
}
