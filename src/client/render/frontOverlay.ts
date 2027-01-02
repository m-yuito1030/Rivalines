import { Container, Rectangle, Sprite, Texture } from 'pixi.js';
import type { Transit } from '../../shared/sim/network/transit';
import type { GameMap } from '../../shared/world/gameMap';
import { FACILITY_TILE, type Facility, isSpriteFacility } from '../../shared/world/facilities';
import { allStationTiles } from '../../shared/world/stations';
import { LEVEL_PX } from '../../shared/world/constants';
import { IND_SIZE } from '../../shared/sim/industry/config';
import { buildingSpriteRect, facilitySpriteFrame } from './buildingSprites';
import { hash2 } from './terrainDraw';
import { industryParts, type IndustrySite, type IndustrySites } from './industrySprites';
import type { View } from './chunkRenderer';

/** How far in front of a bus stop a building's front tile may be and still reach over the stop (tall buildings, wide facilities) */
const STOP_REACH = 12;
/** How far a bus stop (its sign, the people, the waiting bar) rises above the top corner of its tile, in px */
const STOP_RISE = 32;

/** Part of a building's or facility's sprite: the source rectangle, and where its top left corner goes in the world */
interface Crop {
  img: HTMLImageElement;
  sx: number;
  sy: number;
  w: number;
  h: number;
  sc: number;
  x: number;
  y: number;
  z: number;
  /** The tile and the building it was made for (it is not drawn once the building has changed). null = a facility */
  tile: number | null;
  b: number;
}

/** The part of a sprite inside a world rectangle, in whole source pixels. null = they do not overlap */
export function cropSprite(
  sp: { sx: number; sy: number; w: number; h: number; sc: number; x: number; y: number },
  clip: { x0: number; y0: number; x1: number; y1: number },
): { sx: number; sy: number; w: number; h: number; x: number; y: number } | null {
  const x0 = Math.max(0, Math.floor((clip.x0 - sp.x) / sp.sc));
  const y0 = Math.max(0, Math.floor((clip.y0 - sp.y) / sp.sc));
  const x1 = Math.min(sp.w, Math.ceil((clip.x1 - sp.x) / sp.sc));
  const y1 = Math.min(sp.h, Math.ceil((clip.y1 - sp.y) / sp.sc));
  if (x1 <= x0 || y1 <= y0) return null;
  return { sx: sp.sx + x0, sy: sp.sy + y0, w: x1 - x0, h: y1 - y0, x: sp.x + x0 * sp.sc, y: sp.y + y0 * sp.sc };
}

/**
 * Front buildings: stations, depots, large facilities, and vehicles are drawn on a layer separate from town buildings, so as-is they would cover even the buildings in front of them.
 * Only the buildings in front of those (town buildings and sprite facilities) are redrawn on an upper layer so the front/back order is right.
 */
export class FrontOverlay {
  readonly container = new Container();
  private sprites: Sprite[] = [];
  private frameTex = new Map<string, Texture>();
  /** Industry sites (worlds with industry only): tall ones (chimneys, cranes) must cover the vehicles and stations behind them */
  industries: IndustrySites | null = null;

  constructor(
    private readonly map: GameMap,
    private readonly transit: Transit,
  ) {}

  /** Report the tiles where a vehicle was drawn in the current frame (u,v are tile coordinates) */
  addVehicleTile(u: number, v: number): void {
    this.vehTiles.push(Math.floor(u), Math.floor(v));
  }

  /** Hide everything (when zoomed too far out) */
  clear(): void {
    this.hideFrom(0);
    this.staticFront = [];
    this.staticFacs = [];
    this.staticInds = [];
    this.stopCrops = [];
    this.vehTiles.length = 0;
  }

  /** Buildings (tile indexes) in front of stations, depots, and large facilities. Recomputed only when the structure changes */
  private staticFront: number[] = [];
  /** Likewise, sprite facilities in front of stations, depots, and large facilities (so station roofs and the like do not cover them) */
  private staticFacs: Facility[] = [];
  /** Likewise, industry sites in front of stations and depots */
  private staticInds: IndustrySite[] = [];
  /** For each tile, the industry sites in front of it (for vehicles; cleared with nearCache or when the sites change) */
  private nearInds = new Map<number, IndustrySite[]>();
  private nearIndsVer = -1;
  /** The parts of buildings and facilities that hide a bus stop behind them */
  private stopCrops: Crop[] = [];
  /** Tiles where a vehicle was drawn in the current frame (with duplicates) */
  private vehTiles: number[] = [];
  /** For each tile, the list of "buildings in front" (for vehicles; rebuilt every few seconds) */
  private nearCache = new Map<number, number[]>();
  private nearCacheAt = 0;

  /**
   * Stations, depots, large facilities, and vehicles are drawn on a layer separate from town buildings, so as-is they always cover even the buildings in front of them.
   * Only the buildings in front of them (the side with larger x+y) are redrawn on top so the front/back order is right.
   * Here we work out the part for stations, depots, and facilities (the vehicle part is added every frame in renderFront).
   * It runs in steps (it pauses after each station, depot, or facility) so that it can be spread over several frames; the result is published only when it ends.
   */
  *computeStaticSteps(view: View): Generator<void, void, void> {
    const m = this.map;
    const inView = (wx: number, wy: number) => wx > view.left - 160 && wx < view.right + 160 && wy > view.top - 320 && wy < view.bottom + 160;
    const out = new Set<number>();
    const outFacs = new Set<Facility>();
    const outInds = new Set<IndustrySite>();
    const indAt = this.industries?.byFront;
    const spriteAt = this.spriteFacilityIndex();
    const R = 7; // how many tiles to the front and around to check, to allow for building height
    const scan = (tiles: [number, number][]) => {
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (const [x, y] of tiles) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
      if (!inView((x0 - y0) * 32, (x0 + y0) * 16)) return;
      for (let ty = Math.max(0, y0 - 2); ty <= Math.min(m.size - 1, y1 + R); ty++) {
        for (let tx = Math.max(0, x0 - 2); tx <= Math.min(m.size - 1, x1 + R); tx++) {
          const b = m.building.get(m.idx(tx, ty));
          if (!b || b === FACILITY_TILE) continue;
          // Only buildings in front of (larger x+y than) the nearest tile
          let best = Infinity;
          let bsum = 0;
          for (const [x, y] of tiles) {
            const d = Math.abs(tx - x) + Math.abs(ty - y);
            if (d < best) {
              best = d;
              bsum = x + y;
            }
          }
          if (tx + ty > bsum) out.add(m.idx(tx, ty));
        }
      }
      // Sprite facilities: only those whose front tile (the site tile with the largest x+y) is in front of the nearest tile.
      // Only the sprite facilities whose front tile is in the checked area are looked up, instead of testing every sprite facility of the world
      for (let ay = Math.max(0, y0 - 2); ay <= Math.min(m.size - 1, y1 + R); ay++) {
        for (let ax = Math.max(0, x0 - 2); ax <= Math.min(m.size - 1, x1 + R); ax++) {
          const f = spriteAt.get(m.idx(ax, ay));
          const ind = indAt?.get(m.idx(ax, ay));
          if (!f && !ind) continue;
          let best = Infinity;
          let bsum = 0;
          for (const [x, y] of tiles) {
            const d = Math.abs(ax - x) + Math.abs(ay - y);
            if (d < best) {
              best = d;
              bsum = x + y;
            }
          }
          if (ax + ay <= bsum) continue;
          if (f) outFacs.add(f);
          if (ind) outInds.add(ind);
        }
      }
    };
    const crops: Crop[] = [];
    for (const s of this.transit.stops.values()) {
      if (s.kind === 'road') {
        if (!inView((s.x - s.y) * 32, (s.x + s.y) * 16)) continue;
        this.cropsOverStop(s.x, s.y, spriteAt, crops);
        yield;
        continue;
      }
      if (s.waypoint || s.kind !== 'rail') continue;
      scan(s.station ? allStationTiles(s) : [[s.x, s.y]]);
      yield;
    }
    for (const d of this.transit.depots.values()) {
      scan([[d.x, d.y]]);
      yield;
    }
    for (const f of m.facilities) {
      if (isSpriteFacility(f)) continue; // sprite facilities are on the same layer as buildings
      if (!inView((f.x0 - f.y0) * 32, (f.x0 + f.y0) * 16)) continue; // off screen: skip before building the tile list
      const tiles: [number, number][] = [];
      for (let y = f.y0; y < f.y0 + f.h; y++) for (let x = f.x0; x < f.x0 + f.w; x++) tiles.push([x, y]);
      scan(tiles);
      yield;
    }
    this.staticFront = [...out];
    this.staticFacs = [...outFacs];
    this.staticInds = [...outInds];
    this.stopCrops = crops;
  }

  /**
   * The parts of the buildings in front of a bus stop that cover it. Only the part over the stop is redrawn, not the whole building:
   * bus stops are all over a town, and a whole building on this upper layer would cut off the vehicles and stops in front of that building.
   */
  private cropsOverStop(x: number, y: number, spriteAt: Map<number, Facility>, out: Crop[]): void {
    const m = this.map;
    const px = (x - y) * 32;
    const py = (x + y) * 16 - m.surfaceLevel(x, y) * LEVEL_PX;
    const clip = { x0: px - 32, y0: py - STOP_RISE, x1: px + 32, y1: py + 32 };
    const add = (sp: Pick<Crop, 'img' | 'sx' | 'sy' | 'w' | 'h' | 'sc' | 'x' | 'y'>, z: number, tile: number | null, b: number) => {
      const c = cropSprite(sp, clip);
      if (c) out.push({ ...c, img: sp.img, sc: sp.sc, z, tile, b });
    };
    // A building is in front when its front tile (the largest x and y) is on the near side in both directions
    for (let ty = y; ty <= Math.min(m.size - 1, y + STOP_REACH); ty++) {
      for (let tx = x; tx <= Math.min(m.size - 1, x + STOP_REACH); tx++) {
        const k = m.idx(tx, ty);
        const ox = (tx - ty) * 32;
        const oy = (tx + ty) * 16 - m.levelAt(tx, ty) * LEVEL_PX;
        const f = spriteAt.get(k);
        const fr = f && facilitySpriteFrame(f);
        if (fr) add({ ...fr, x: Math.round(ox + fr.dx), y: Math.round(oy + fr.dy) }, tx + ty, null, 0);
        const b = m.building.get(k);
        if (!b || b === FACILITY_TILE || m.construction.get(k)) continue;
        const r = buildingSpriteRect(b, hash2(tx, ty, m.seed + 17));
        if (r) add({ ...r, x: ox - r.cx * r.sc, y: oy + r.foot - r.cy * r.sc }, tx + ty, k, b);
      }
    }
  }

  /** The sprite facilities by their front tile (the site tile with the largest x+y), rebuilt only when the facility list changes */
  private spriteIndex = new Map<number, Facility>();
  private spriteIndexVer = -1;
  private spriteIndexLen = -1;
  private spriteFacilityIndex(): Map<number, Facility> {
    const m = this.map;
    if (this.spriteIndexVer === m.facilityVer && this.spriteIndexLen === m.facilities.length) return this.spriteIndex;
    this.spriteIndex = new Map();
    for (const f of m.facilities) if (isSpriteFacility(f)) this.spriteIndex.set(m.idx(f.x0 + f.w - 1, f.y0 + f.h - 1), f);
    this.spriteIndexVer = m.facilityVer;
    this.spriteIndexLen = m.facilities.length;
    return this.spriteIndex;
  }

  /** Buildings in front of the tile a vehicle is on (so the vehicle is hidden behind buildings) */
  private nearFront(tx: number, ty: number): number[] {
    const m = this.map;
    const key = ty * m.size + tx;
    let l = this.nearCache.get(key);
    if (l) return l;
    l = [];
    for (let y = Math.max(0, ty - 1); y <= Math.min(m.size - 1, ty + 7); y++) {
      for (let x = Math.max(0, tx - 1); x <= Math.min(m.size - 1, tx + 7); x++) {
        if (x + y <= tx + ty) continue;
        const b = m.building.get(m.idx(x, y));
        if (b && b !== FACILITY_TILE) l.push(m.idx(x, y));
      }
    }
    this.nearCache.set(key, l);
    return l;
  }

  /** Industry sites whose front tile is in front of a vehicle's tile and near enough for the site (up to 4x4, with tall parts) to reach over it */
  private indsInFront(tx: number, ty: number): IndustrySite[] {
    const sites = this.industries;
    if (!sites || sites.byFront.size === 0) return [];
    if (this.nearIndsVer !== sites.ver) {
      this.nearInds.clear();
      this.nearIndsVer = sites.ver;
    }
    const m = this.map;
    const key = ty * m.size + tx;
    let l = this.nearInds.get(key);
    if (l) return l;
    l = [];
    for (let y = Math.max(0, ty - 1); y <= Math.min(m.size - 1, ty + 10); y++) {
      for (let x = Math.max(0, tx - 1); x <= Math.min(m.size - 1, tx + 10); x++) {
        if (x + y <= tx + ty) continue;
        const s = sites.byFront.get(m.idx(x, y));
        if (s) l.push(s);
      }
    }
    this.nearInds.set(key, l);
    return l;
  }

  /** Update the sprites of buildings redrawn in front (every frame) */
  render(): void {
    const m = this.map;
    const now = performance.now();
    if (now - this.nearCacheAt > 3000 || this.nearCache.size > 20000) {
      this.nearCache.clear();
      this.nearInds.clear();
      this.nearCacheAt = now;
    }
    const want = new Set<number>(this.staticFront);
    const inds = new Set<IndustrySite>(this.staticInds);
    const doneTiles = new Set<number>();
    for (let i = 0; i < this.vehTiles.length; i += 2) {
      const tx = this.vehTiles[i];
      const ty = this.vehTiles[i + 1];
      if (!m.inBounds(tx, ty)) continue;
      const k = ty * m.size + tx;
      if (doneTiles.has(k)) continue;
      doneTiles.add(k);
      for (const b of this.nearFront(tx, ty)) want.add(b);
      for (const s of this.indsInFront(tx, ty)) inds.add(s);
    }
    this.vehTiles.length = 0;
    this.container.sortableChildren = true;
    let n = 0;
    for (const k of want) {
      if (n >= 3000) break;
      const tx = k % m.size;
      const ty = Math.floor(k / m.size);
      const b = m.building.get(k);
      if (!b || m.construction.get(k)) continue; // a construction site has no finished building to redraw
      const r = buildingSpriteRect(b, hash2(tx, ty, m.seed + 17));
      if (!r) continue;
      const lvl = m.levelAt(tx, ty);
      const px = (tx - ty) * 32;
      const py = (tx + ty) * 16 - lvl * LEVEL_PX;
      const cy = py + r.foot;
      const fk = `${r.img.src}|${r.sx}|${r.sy}`;
      let tex = this.frameTex.get(fk);
      if (!tex) {
        tex = new Texture({ source: Texture.from(r.img).source, frame: new Rectangle(r.sx, r.sy, r.w, r.h) });
        this.frameTex.set(fk, tex);
      }
      let sp = this.sprites[n];
      if (!sp) {
        sp = new Sprite();
        this.container.addChild(sp);
        this.sprites.push(sp);
      }
      n++;
      sp.visible = true;
      sp.texture = tex;
      sp.scale.set(r.sc);
      sp.position.set(px - r.cx * r.sc, cy - r.cy * r.sc);
      sp.zIndex = tx + ty;
    }
    // Sprite facilities (ordered with the same front/back relation as town buildings, relative to the site's front tile)
    for (const f of this.staticFacs) {
      const fr = facilitySpriteFrame(f);
      if (!fr) continue;
      const ax = f.x0 + f.w - 1;
      const ay = f.y0 + f.h - 1;
      const lvl = m.levelAt(ax, ay);
      const fk = `${fr.img.src}|${fr.sx}|${fr.sy}|${fr.w}|${fr.h}`;
      let tex = this.frameTex.get(fk);
      if (!tex) {
        tex = new Texture({ source: Texture.from(fr.img).source, frame: new Rectangle(fr.sx, fr.sy, fr.w, fr.h) });
        this.frameTex.set(fk, tex);
      }
      let sp = this.sprites[n];
      if (!sp) {
        sp = new Sprite();
        this.container.addChild(sp);
        this.sprites.push(sp);
      }
      n++;
      sp.visible = true;
      sp.texture = tex;
      sp.scale.set(fr.sc);
      sp.position.set(Math.round((ax - ay) * 32 + fr.dx), Math.round((ax + ay) * 16 - lvl * LEVEL_PX + fr.dy));
      sp.zIndex = ax + ay;
    }
    // Industry sites: every part (base, stage equipment, work), all at the front tile's place in the order
    for (const site of inds) {
      const ax = site.x + IND_SIZE[site.kind] - 1;
      const ay = site.y + IND_SIZE[site.kind] - 1;
      const ox = (ax - ay) * 32;
      const oy = (ax + ay) * 16 - m.levelAt(ax, ay) * LEVEL_PX;
      for (const p of industryParts(site, m.seed)) {
        const fk = `${p.img.src}|${p.sx}|${p.sy}|${p.w}|${p.h}`;
        let tex = this.frameTex.get(fk);
        if (!tex) {
          tex = new Texture({ source: Texture.from(p.img).source, frame: new Rectangle(p.sx, p.sy, p.w, p.h) });
          this.frameTex.set(fk, tex);
        }
        let sp = this.sprites[n];
        if (!sp) {
          sp = new Sprite();
          this.container.addChild(sp);
          this.sprites.push(sp);
        }
        n++;
        sp.visible = true;
        sp.texture = tex;
        sp.scale.set(p.sc);
        sp.position.set(Math.round(ox + p.dx), Math.round(oy + p.dy));
        sp.zIndex = ax + ay;
      }
    }
    for (const c of this.stopCrops) {
      if (c.tile !== null && (m.building.get(c.tile) !== c.b || m.construction.get(c.tile))) continue;
      const fk = `${c.img.src}|${c.sx}|${c.sy}|${c.w}|${c.h}`;
      let tex = this.frameTex.get(fk);
      if (!tex) {
        tex = new Texture({ source: Texture.from(c.img).source, frame: new Rectangle(c.sx, c.sy, c.w, c.h) });
        this.frameTex.set(fk, tex);
      }
      let sp = this.sprites[n];
      if (!sp) {
        sp = new Sprite();
        this.container.addChild(sp);
        this.sprites.push(sp);
      }
      n++;
      sp.visible = true;
      sp.texture = tex;
      sp.scale.set(c.sc);
      sp.position.set(c.x, c.y);
      sp.zIndex = c.z;
    }
    this.hideFrom(n);
  }

  private hideFrom(from: number): void {
    for (let i = from; i < this.sprites.length; i++) this.sprites[i].visible = false;
  }
}
