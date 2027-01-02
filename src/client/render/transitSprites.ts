import { Rectangle, Texture } from 'pixi.js';
import atlasUrl from '../assets/transit.webp';
import table from '../../shared/data/transitKit.json';

/**
 * The small transit things drawn from 3D models (R-26 second half, R-29; tools/transit-3d): transit.webp and the table transitKit.json
 * { sc, w, h, f: { name -> [x, y, w, h, anchorX, anchorY] } } in sheet pixels (2 per game pixel). The names:
 *   stop.{left|right|through}.{x|y}, stop.end.{0..3}   a bus stop of a picked form on its tile (anchor = the tile centre)
 *   stop.small.{x|y}, stop.sign                          the small stop of a road without a form (anchor = the shelter) and its sign (anchor = the pole)
 *   ent.{0..3}                                           a subway entrance opening toward DX/DY[d] (anchor = the tile centre)
 *   sig.{0..7}, sig.{0..7}.{r|g}                         a signal for trains going DIRS[f], and its lit red or green lamp (anchor = the foot of the post)
 *   xing.{o}.{0|1}.{0..4}, xing.{o}.{0|1}.lit            one side of a crossing (o = 0: the road runs along v; side 0 / 1 = -1 / +1), its bar from up (0) to down (4), and the lit lamps
 *   ppl.{0..11}.{0|1}                                    a person (12 kinds, facing v or u; anchor = the feet)
 *   shed.{r|b|s|t}.{f}[.in]                              depot sheds (rail, bus over the road end, bus beside the road, short), the door toward DIRS[f]: walls, and the inside
 *   dep.{r|b|a}.{x|y}, ctr.office, ctr.stop.{x|y}        the box depot, the vehicle centre's office and buffer stop
 * A name with ".roof" added is the white part that is tinted (the company colour, the depot colour, or orange when selected).
 */
export type TransitFrame = [number, number, number, number, number, number];
const T = table as unknown as { sc: number; w: number; h: number; f: Record<string, TransitFrame> };

/** A frame as a texture with its anchor (0..1) and scale (game pixels per sheet pixel) */
export interface TransitTex {
  tex: Texture;
  ax: number;
  ay: number;
  sc: number;
}

export const transitFrameNames = (): string[] => Object.keys(T.f);
export const transitTable = (): { sc: number; w: number; h: number; f: Record<string, TransitFrame> } => T;

let base: Texture | null = null;
let pending: Promise<boolean> | null = null;
const cache = new Map<string, TransitTex | null>();

/** Loads the atlas once (decoded before use). false on failure: then the old drawing (boxes) stays */
export function loadTransitSprites(): Promise<boolean> {
  pending ??= new Promise<boolean>((resolve) => {
    if (typeof Image === 'undefined') return resolve(false); // (no DOM: tests and tools)
    const img = new Image();
    const done = () => {
      base = Texture.from(img);
      resolve(true);
    };
    img.onload = () => img.decode().then(done, done);
    img.onerror = () => resolve(false);
    img.src = atlasUrl;
  });
  return pending;
}

export const transitSpritesReady = (): boolean => base !== null;

/** The texture of a frame, or null before the atlas is loaded (or when the name is not in the table) */
export function transitFrame(name: string): TransitTex | null {
  if (!base) return null;
  let e = cache.get(name);
  if (e !== undefined) return e;
  const f = T.f[name];
  e = f ? { tex: new Texture({ source: base.source, frame: new Rectangle(f[0], f[1], f[2], f[3]) }), ax: f[4] / f[2], ay: f[5] / f[3], sc: T.sc } : null;
  cache.set(name, e);
  return e;
}

/** Index 0..7 of the unit vector (dx, dy) among the 8 drawing directions (DIRS in transitLayer: 0 = +u, 2 = +v, 4 = -u, 6 = -v) */
export const dir8 = (dx: number, dy: number): number => (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) & 7;

/** The frame of a depot shed (see shedPlace): the kind by its size, the way its door faces */
export function shedFrameName(p: { dx: number; dy: number; len: number; wid: number; over: boolean }, rail: boolean): string {
  const kind = rail ? 'r' : p.over ? 'b' : p.len < 0.4 ? 't' : 's';
  return `shed.${kind}.${dir8(p.dx, p.dy)}`;
}

/** Multiply two 0xRRGGBB colours (the daylight and a part's own tint) */
export function mulColor(a: number, b: number): number {
  const r = (((a >> 16) & 255) * ((b >> 16) & 255)) / 255;
  const g = (((a >> 8) & 255) * ((b >> 8) & 255)) / 255;
  const bl = ((a & 255) * (b & 255)) / 255;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}

/** Test hook: use this texture as the atlas (null = not loaded) */
export function setTransitAtlasForTest(tex: Texture | null): void {
  base = tex;
  pending = null;
  cache.clear();
}
