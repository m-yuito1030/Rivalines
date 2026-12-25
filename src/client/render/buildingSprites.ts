import atlasUrl from '../assets/buildings.webp';
import danchiUrl from '../assets/danchi.webp';
import schoolUrl from '../assets/school.webp';
import cityhallUrl from '../assets/cityhall.webp';
import departmentUrl from '../assets/department.webp';
import mallUrl from '../assets/mall.webp';
import sightsUrl from '../assets/sights.webp';
import parkUrl from '../assets/park.webp';
import cinemaUrl from '../assets/cinema.webp';
import zooUrl from '../assets/zoo.webp';
import skiUrl from '../assets/ski.webp';
import beachUrl from '../assets/beach.webp';
import arenaUrl from '../assets/arena.webp';
import conventionUrl from '../assets/convention.webp';
import bizhotelUrl from '../assets/bizhotel.webp';
import campusUrl from '../assets/campus.webp';
import golfUrl from '../assets/golf.webp';
import stationmallUrl from '../assets/stationmall.webp';
import sheetInfo from '../../shared/data/facilitySprites.json';
import buildingDesigns from '../../shared/data/buildingDesigns.json';
import danchiDesigns from '../../shared/data/danchiDesigns.json';
import facilityDesigns from '../../shared/data/facilityDesigns.json';
import facilitiesUrl from '../assets/facilities.webp';
import { SIZED_TYPES, type Facility, facilityDims } from '../../shared/world/facilities';
import { DANCHI_DESIGNS, buildingLevel, buildingVariant, danchiSize, isOffice } from '../../shared/world/buildings';

/**
 * Town buildings (houses and offices x S/M/L): smooth 2x art, trimmed frames packed into one atlas (buildings.webp);
 * buildingDesigns.json holds the frame table [x,y,w,h,anchorX,anchorY] (sheet pixels, anchor = the centre of the foot) for house[kind][level-1] and office[kind][level-1].
 * Houses have 25 kinds (the building's variant). Offices have 125 kinds: the first 25 follow the variant, the rest are chosen by the per-tile variation (hv).
 * S/M occupy one tile, L a 2x2-tile site. Facility sheets (school, town hall, ...) still use the old 128x192 cells (SPRITE_W x SPRITE_H).
 */
const OFFICE_KINDS = 125;
const OFFICE_OLD = 25;
export const SPRITE_W = 128;
export const SPRITE_H = 192;
const CX = 64;
const CY = 150;
/**
 * Housing-complex blocks, in three sizes (S = 1x1 tile, M = 2x2, L = 3x3; DANCHI_DESIGNS designs each): smooth 2x art in danchi.webp, with the frame table in danchiDesigns.json.
 * The anchor is the centre of the lawn diamond. foot = where that centre lies relative to the anchor tile's top vertex:
 * a 1x1 block is on its tile's centre (+16), a 2x2 block is on the shared corner of its four tiles (0), a 3x3 block is on its middle tile's centre (-16).
 */
const DANCHI_FOOT = { S: 16, M: 0, L: -16 } as const;

let atlas: HTMLImageElement | null = null;
let atlasDanchi: HTMLImageElement | null = null;
let atlasFacilities: HTMLImageElement | null = null;
/** Facilities drawn from 3D models (smooth 2x art in facilities.webp, frame table in facilityDesigns.json) */
const FAC_3D = ['hotel', 'hospital', 'stadium', 'amusement'];
type FacTable = Record<string, Record<string, (number[] | null)[]>>;
let atlasSchool: HTMLImageElement | null = null;
let atlasCityhall: HTMLImageElement | null = null;
let atlasDepartment: HTMLImageElement | null = null;
let atlasMall: HTMLImageElement | null = null;
let atlasSights: HTMLImageElement | null = null;
/** Facility kinds whose cell differs by size (hotels, parks, and later additions) -> the atlas image URL and the loaded image */
const SIZED_URLS: Record<string, string> = {
  park: parkUrl,
  cinema: cinemaUrl,
  zoo: zooUrl,
  ski: skiUrl,
  beach: beachUrl,
  arena: arenaUrl,
  convention: conventionUrl,
  bizhotel: bizhotelUrl,
  campus: campusUrl,
  golf: golfUrl,
  stationmall: stationmallUrl,
};
const sizedAtlas: Record<string, HTMLImageElement | null> = {};

const loadImage = (url: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null); // on failure, carry on with procedural drawing / the old sprites
    img.src = url;
  });

export async function loadBuildingSprites(): Promise<void> {
  if (atlas) return;
  const sized = Object.keys(SIZED_URLS);
  let sizedImgs: (HTMLImageElement | null)[] = [];
  [atlas, atlasDanchi, atlasFacilities, atlasSchool, atlasCityhall, atlasDepartment, atlasMall, atlasSights, ...sizedImgs] = await Promise.all([
    loadImage(atlasUrl),
    loadImage(danchiUrl),
    loadImage(facilitiesUrl),
    loadImage(schoolUrl),
    loadImage(cityhallUrl),
    loadImage(departmentUrl),
    loadImage(mallUrl),
    loadImage(sightsUrl),
    ...sized.map((k) => loadImage(SIZED_URLS[k])),
  ]);
  sized.forEach((k, i) => (sizedAtlas[k] = sizedImgs[i]));
}

export const spritesReady = () => atlas !== null;

/**
 * Draw a building sprite. (px,py) is the top vertex of the building's anchor tile (the frontmost tile of a 2x2 L).
 * @returns true if drawn
 */
/** The atlas image and crop position of the sprite for building b (variation hv). null for tiles that draw nothing (attached tiles) */
export interface BuildingRect {
  img: HTMLImageElement;
  sx: number;
  sy: number;
  /** The size of the cell, and where the centre of the foot is inside it */
  w: number;
  h: number;
  cx: number;
  cy: number;
  /** Size on screen = (w, h) x sc, anchor = (cx, cy) x sc: 0.5 for the 2x town-building art, 1 for the older sheets */
  sc: number;
  /** Where the foot's centre lies relative to the anchor tile's top vertex (py): +16 for a 1x1 building, 0 for a 2x2, -16 for a 3x3 housing-complex block */
  foot: number;
  level: number;
}

/** Which of the housing-complex designs a block gets: a fixed pick from the tile's variation (so a block never changes its look) */
export const danchiDesignOf = (hv: number): number => Math.min(DANCHI_DESIGNS - 1, Math.floor(hv * DANCHI_DESIGNS));

export function buildingSpriteRect(b: number, hv = 0): BuildingRect | null {
  if (!atlas) return null;
  const level = buildingLevel(b);
  if (level < 1) return null;
  const dz = danchiSize(b);
  if (dz && atlasDanchi) {
    const f = danchiDesigns[dz][danchiDesignOf(hv)];
    if (!f) return null;
    return { img: atlasDanchi, sx: f[0], sy: f[1], w: f[2], h: f[3], cx: f[4], cy: f[5], foot: DANCHI_FOOT[dz], level, sc: danchiDesigns.sc };
  }
  const office = isOffice(b);
  let kind = buildingVariant(b);
  if (office) {
    // Offices are chosen from the old 25 (by variant) and the 100 added ones (by the tile's variation)
    const r = Math.min(OFFICE_KINDS - 1, Math.floor(hv * OFFICE_KINDS));
    if (r >= OFFICE_OLD) kind = r;
  }
  const f = (office ? buildingDesigns.office : buildingDesigns.house)[kind]?.[level - 1];
  if (!f) return null;
  return { img: atlas, sx: f[0], sy: f[1], w: f[2], h: f[3], cx: f[4], cy: f[5], foot: level === 3 ? 0 : 16, level, sc: buildingDesigns.sc };
}

export function drawBuildingSprite(ctx: CanvasRenderingContext2D, px: number, py: number, b: number, hv = 0): boolean {
  if (!atlas) return false;
  const r = buildingSpriteRect(b, hv);
  if (!r) return true; // attached tiles draw nothing
  // Centre of the foot: for 1x1 the tile centre (py+16), for 2x2 the shared point of the four tiles (py)
  const cy = py + r.foot;
  if (r.sc === 1) {
    const scale = ctx.getTransform().a;
    ctx.imageSmoothingEnabled = scale < 1; // keep the pixels crisp when enlarged
  }
  ctx.drawImage(r.img, r.sx, r.sy, r.w, r.h, px - r.cx * r.sc, cy - r.cy * r.sc, r.w * r.sc, r.h * r.sc);
  ctx.imageSmoothingEnabled = true;
  return true;
}

/** A facility sprite's crop position in the atlas and its drawing offset from the top vertex (px,py) of the site's front tile (geometry only, no image) */
export interface FacilityGeom {
  /** Atlas kind (a key of sizedAtlas, or school/cityhall/department/mall/sight) */
  atlas: string;
  sx: number;
  sy: number;
  w: number;
  h: number;
  dx: number;
  dy: number;
  /** Size on screen = (w, h) x sc: 0.5 for the 2x art, 1 for the older sheets */
  sc: number;
}

type Band = { w: number; h: number; y0: number; cx: number; cy: number };

/**
 * Work out the geometry of a facility's sprite. null if it cannot be drawn (not a sprite facility).
 * Hotels, parks, later additions, amusement parks, stadiums: the cell differs by size (the site is n x n). The foot centre is aligned with the centre of the site.
 * Schools, town halls, department stores, malls, sights: the atlas has 15 columns x N rows (kind i at row = floor(i/5), column = (i%5)*3 + S/M/L). S/M are one tile, L is 2x2 tiles.
 */
export function facilityGeom(f: Pick<Facility, 'type' | 'design' | 'size' | 'w'>): FacilityGeom | null {
  const d = f.design ?? 0;
  if (FAC_3D.includes(f.type) && f.design !== undefined && f.size !== undefined) {
    const fr = (facilityDesigns as unknown as FacTable)[f.type]?.[f.size]?.[d];
    if (!fr) return null;
    const sc = facilityDesigns.sc;
    // The anchor is the centre of the site; for an n x n site that is (n-2)*16 above the top vertex of the front tile
    return { atlas: 'facilities', sx: fr[0], sy: fr[1], w: fr[2], h: fr[3], dx: -fr[4] * sc, dy: -(f.w - 2) * 16 - fr[5] * sc, sc };
  }
  if (SIZED_TYPES.includes(f.type) && f.design !== undefined && f.size !== undefined) {
    const band = (sheetInfo as Record<string, { sizes: Record<string, Band> }>)[f.type]?.sizes[f.size];
    if (!band) return null;
    // For an n x n site, the centre is (n-2)*16 above the top vertex of the front tile
    return { atlas: f.type, sx: (d % 5) * band.w, sy: band.y0 + Math.floor(d / 5) * band.h, w: band.w, h: band.h, dx: -band.cx, dy: -(f.w - 2) * 16 - band.cy, sc: 1 };
  }
  if (f.type !== 'school' && f.type !== 'cityhall' && f.type !== 'department' && f.type !== 'mall' && f.type !== 'sight') return null;
  const si = f.size === 'L' ? 2 : f.size === 'M' ? 1 : 0;
  // Centre of the foot: for 1x1 the tile centre (py+16), for 2x2 the shared point of the four tiles (py)
  return { atlas: f.type, sx: ((d % 5) * 3 + si) * SPRITE_W, sy: Math.floor(d / 5) * SPRITE_H, w: SPRITE_W, h: SPRITE_H, dx: -CX, dy: (si === 2 ? 0 : 16) - CY, sc: 1 };
}

export interface FacilityFrame extends FacilityGeom {
  img: HTMLImageElement;
}

/** A facility sprite's crop together with its image. null if the image is not loaded yet or it is not a sprite */
export function facilitySpriteFrame(f: Pick<Facility, 'type' | 'design' | 'size' | 'w'>): FacilityFrame | null {
  const g = facilityGeom(f);
  if (!g) return null;
  const img =
    g.atlas === 'facilities'
      ? atlasFacilities
      : SIZED_URLS[g.atlas]
        ? sizedAtlas[g.atlas]
        : { school: atlasSchool, cityhall: atlasCityhall, department: atlasDepartment, mall: atlasMall, sight: atlasSights }[g.atlas];
  return img ? { ...g, img } : null;
}

/**
 * Draw a facility's sprite. (px,py) is the top vertex of the site's front tile (largest x+y).
 * @returns true if drawn
 */
export function drawFacilitySprite(ctx: CanvasRenderingContext2D, px: number, py: number, f: Facility): boolean {
  const r = facilitySpriteFrame(f);
  if (!r) return false;
  if (r.sc === 1) {
    const scale = ctx.getTransform().a;
    ctx.imageSmoothingEnabled = scale < 1; // keep the pixels crisp when enlarged
  }
  ctx.drawImage(r.img, r.sx, r.sy, r.w, r.h, Math.round(px + r.dx), Math.round(py + r.dy), r.w * r.sc, r.h * r.sc);
  ctx.imageSmoothingEnabled = true;
  return true;
}

/** The facility picker's preview: draw one building in the middle of the canvas (nothing before loading). Large facilities are shrunk to fit without overflowing */
export function drawFacilityPreview(canvas: HTMLCanvasElement, type: Facility['type'], design: number, size: 'S' | 'M' | 'L'): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (SIZED_TYPES.includes(type)) {
    let band = (sheetInfo as Record<string, { sizes: Record<string, Band> }>)[type]?.sizes[size];
    const fr3 = FAC_3D.includes(type) ? (facilityDesigns as unknown as FacTable)[type]?.[size]?.[design] : null;
    if (fr3) band = { w: fr3[2] * facilityDesigns.sc, h: fr3[3] * facilityDesigns.sc, y0: 0, cx: fr3[4] * facilityDesigns.sc, cy: fr3[5] * facilityDesigns.sc };
    if (!band) return;
    const n = facilityDims(type, size).w;
    const k = Math.min(1, (canvas.width - 8) / band.w, (canvas.height - 12) / band.h);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    // Align the bottom of the sprite with the bottom edge of the canvas (6 px margin). drawSizedSprite puts the foot centre (n-2)*16 above the front tile's top vertex
    const centreY = (canvas.height - 6) / k - (band.h - band.cy);
    drawFacilitySprite(ctx, canvas.width / 2 / k, centreY + (n - 2) * 16, { type, design, size, w: n, h: n } as Facility);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return;
  }
  const n = size === 'L' ? 2 : 1;
  const f = { type, design, size, w: n, h: n } as Facility;
  // Put the foot centre toward the bottom of the canvas ((px,py) of drawFacilitySprite is the top vertex of the front tile)
  const centreY = canvas.height - 40;
  const py = size === 'L' ? centreY : centreY - 16;
  drawFacilitySprite(ctx, canvas.width / 2, py, f);
}
