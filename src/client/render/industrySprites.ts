import atlasUrl from '../assets/industries.webp';
import table from '../../shared/data/industryDesigns.json';
import { IND_SIZE, type IndustryKind } from '../../shared/sim/industry/config';
import type { IndustryView } from '../../shared/sim/industry/types';
import type { GameMap } from '../../shared/world/gameMap';
import { hash2 } from './terrainDraw';

/**
 * Industry sites drawn from 3D models (R-08, tools/industry-3d): industries.webp holds, for each design, the base picture and three overlays
 * that add the equipment of the investment stages 1..3, and one "work" part per site size (a fence and materials while an investment is being built).
 * The table industryDesigns.json: { sc, w, h, <kind>: [design] -> [base, stage1, stage2, stage3], work: { size -> frame } },
 * frames [x, y, w, h, anchorX, anchorY] in sheet pixels (2 per game pixel), the anchor being the centre of the site.
 * They are drawn into the chunks (the layer of town buildings), and a site's chunks are redrawn when its stage or its work changes.
 */
export type IndustryFrame = [number, number, number, number, number, number];
type Table = { sc: number; w: number; h: number; work: Record<string, IndustryFrame> } & Record<IndustryKind, (IndustryFrame | null)[][]>;
const T = table as unknown as Table;

/** What drawing needs of an industry. tier (investment stage 0..3) and buildLeft (days left of an investment under way) come with bundle G's investments */
export type IndustrySite = Pick<IndustryView, 'id' | 'kind' | 'x' | 'y' | 'unreserved'> & { tier?: number; buildLeft?: number };

const KIND_SALT: Record<IndustryKind, number> = { mine: 1, mill: 2, factory: 3, farm: 4, port: 5, foodplant: 6, forest: 7, sawmill: 8 };

export const industryDesignCount = (kind: IndustryKind): number => T[kind]?.length ?? 0;

/** The design of an industry: decided by its id and the world seed only, so it stays the same after a restart and needs nothing in the save */
export function industryDesign(kind: IndustryKind, id: number, seed: number): number {
  const n = industryDesignCount(kind);
  return n ? Math.min(n - 1, Math.floor(hash2(id, KIND_SALT[kind], seed + 71) * n)) : 0;
}

/** The frames to draw for a site, back to front: the base, the equipment of each stage reached, and the work part while an investment is under way */
export function industryFrames(site: IndustrySite, seed: number): IndustryFrame[] {
  const frames = T[site.kind]?.[industryDesign(site.kind, site.id, seed)];
  if (!frames?.[0]) return [];
  const tier = Math.max(0, Math.min(3, Math.floor(site.tier ?? 0)));
  const out: IndustryFrame[] = [];
  for (let s = 0; s <= tier; s++) if (frames[s]) out.push(frames[s]!);
  const work = (site.buildLeft ?? 0) > 0 ? T.work[String(IND_SIZE[site.kind])] : undefined;
  if (work) out.push(work);
  return out;
}

/** One part of a site in game pixels: the source rectangle, and where its top left goes relative to the top vertex of the site's front tile (largest x and y) */
export interface IndustryPart {
  img: HTMLImageElement;
  sx: number;
  sy: number;
  w: number;
  h: number;
  sc: number;
  dx: number;
  dy: number;
}

let atlas: HTMLImageElement | null = null;
let pending: Promise<HTMLImageElement | null> | null = null;

/** Loads the atlas once, when the first industry comes into view (decoded before use, so the first chunk with it does not stall). null on failure */
export function loadIndustrySprites(): Promise<HTMLImageElement | null> {
  pending ??= new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    const done = () => resolve((atlas = img));
    img.onload = () => img.decode().then(done, done);
    img.onerror = () => resolve(null);
    img.src = atlasUrl;
  });
  return pending;
}

export const industrySpritesReady = (): boolean => atlas !== null;

/** The parts of a site to draw. Empty before the atlas is loaded (or when it failed): then the labels draw the old outline instead */
export function industryParts(site: IndustrySite, seed: number): IndustryPart[] {
  const img = atlas;
  if (!img) return [];
  // The centre of an n x n site lies (2 - n) * 16 px below the top vertex of its front tile
  const foot = (2 - IND_SIZE[site.kind]) * 16;
  return industryFrames(site, seed).map(([sx, sy, w, h, ax, ay]) => ({ img, sx, sy, w, h, sc: T.sc, dx: -ax * T.sc, dy: foot - ay * T.sc }));
}

/**
 * Draw a site. (px, py) is the top vertex of the site's front tile.
 * @returns true if drawn (false before the atlas is loaded)
 */
export function drawIndustry(ctx: CanvasRenderingContext2D, px: number, py: number, site: IndustrySite, seed: number): boolean {
  const parts = industryParts(site, seed);
  for (const p of parts) ctx.drawImage(p.img, p.sx, p.sy, p.w, p.h, Math.round(px + p.dx), Math.round(py + p.dy), p.w * p.sc, p.h * p.sc);
  return parts.length > 0;
}

/**
 * The industries the screen knows, by tile. Fed with the list the server sends every second (the industries near the view):
 * a site that is new or whose stage or work changed gets its chunks redrawn. Sites that leave the list are kept (they do not move).
 * Legacy sites kept where no footprint was free (unreserved) are not drawn: their tiles may hold other things.
 */
export class IndustrySites {
  private byId = new Map<number, { site: IndustrySite; key: string }>();
  private tiles = new Map<number, IndustrySite>();
  private front = new Map<number, IndustrySite>();
  private last: readonly IndustrySite[] | null = null;
  private loading = false;
  /** Goes up whenever a site is added or changed (for caches of the front overlay) */
  ver = 0;

  constructor(
    private readonly map: GameMap,
    private readonly markDirty: (x: number, y: number) => void,
    private readonly load: () => Promise<unknown> = loadIndustrySprites,
  ) {}

  sync(list: readonly IndustrySite[]): void {
    if (list === this.last) return;
    this.last = list;
    for (const site of list) {
      if (site.unreserved) continue;
      const key = `${site.kind},${site.x},${site.y},${Math.floor(site.tier ?? 0)},${(site.buildLeft ?? 0) > 0 ? 1 : 0}`;
      const prev = this.byId.get(site.id);
      if (prev?.key === key) continue;
      if (prev) {
        this.remove(prev.site);
        // Moved (a legacy site placed again): the old place is drawn again too
        if (prev.site.x !== site.x || prev.site.y !== site.y || prev.site.kind !== site.kind) this.dirty(prev.site);
      }
      const copy = { ...site };
      this.byId.set(site.id, { site: copy, key });
      this.index(copy);
      this.dirty(copy);
      this.ver++;
    }
    if (!this.loading && this.byId.size) {
      this.loading = true;
      // Chunks drawn before the atlas arrived show bare ground: draw them again
      void this.load().then((img) => {
        if (img) for (const { site } of this.byId.values()) this.dirty(site);
      });
    }
  }

  /** The site on tile index i */
  at(i: number): IndustrySite | undefined {
    return this.tiles.get(i);
  }

  /** The sites by their front tile index (the site tile with the largest x and y) */
  get byFront(): ReadonlyMap<number, IndustrySite> {
    return this.front;
  }

  private index(site: IndustrySite): void {
    const n = IND_SIZE[site.kind];
    for (let y = site.y; y < site.y + n; y++) for (let x = site.x; x < site.x + n; x++) if (this.map.inBounds(x, y)) this.tiles.set(this.map.idx(x, y), site);
    if (this.map.inBounds(site.x + n - 1, site.y + n - 1)) this.front.set(this.map.idx(site.x + n - 1, site.y + n - 1), site);
  }

  private remove(site: IndustrySite): void {
    const n = IND_SIZE[site.kind];
    for (let y = site.y; y < site.y + n; y++) {
      for (let x = site.x; x < site.x + n; x++) {
        if (!this.map.inBounds(x, y)) continue;
        const i = this.map.idx(x, y);
        if (this.tiles.get(i) === site) this.tiles.delete(i);
      }
    }
    const f = this.map.idx(site.x + n - 1, site.y + n - 1);
    if (this.front.get(f) === site) this.front.delete(f);
  }

  private dirty(site: IndustrySite): void {
    const n = IND_SIZE[site.kind];
    for (let y = site.y; y < site.y + n; y++) for (let x = site.x; x < site.x + n; x++) if (this.map.inBounds(x, y)) this.markDirty(x, y);
  }
}
