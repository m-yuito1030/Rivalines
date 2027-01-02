import { CanvasSource, Container, RendererType, Sprite, Texture, type Renderer, type WebGLRenderer } from 'pixi.js';
import { LEVEL_PX, MAX_LEVEL, TILE_H, TILE_W } from '../../shared/world/constants';
import type { GameMap } from '../../shared/world/gameMap';
import { SPAN_TUNNEL } from '../../shared/world/spans';
import { FACILITY_TILE, facilityAnchor, facilityTileMap, isSpriteFacility } from '../../shared/world/facilities';
import { drawFacilitySprite } from './buildingSprites';
import { drawAirTile, drawBridgeTile, drawBuilding, drawConstruction, drawRail, drawRamp, drawRoad, drawTunnelPortal } from './drawTile';
import { chunkBudget } from './frameBudget';
import { drawRail3d, drawRamp3d, drawRoad3d } from './groundSprites';
import { drawIndustry, type IndustrySite, type IndustrySites } from './industrySprites';
import { IND_SIZE } from '../../shared/sim/industry/config';
import { PerfStat } from './perfStat';
import { drawTerrainTile, hash2, lodCellColor } from './terrainDraw';

/** How strongly buildings are drawn while they are see-through: faint enough to read the roads behind several of them */
export const GHOST_BUILDING_ALPHA = 0.35;
/** One chunk = CELLS x CELLS cells. As the LOD rises, one cell becomes step x step tiles */
export const CELLS = 16;
export const LOD_STEPS = [1, 4, 16] as const;
const MARGIN_TOP = MAX_LEVEL * LEVEL_PX + 176; // top margin for elevation + building height (px): a 3x3 housing-complex block can stand up to ~165 px above its anchor
const CANVAS_W = CELLS * TILE_W + 128; // left/right margin for 2x2 buildings (128 px wide) that overhang
const CANVAS_H = CELLS * TILE_H + MARGIN_TOP + MAX_LEVEL * LEVEL_PX; // the bottom allows for cliff walls
/** Phones: memory the chunk textures in view may use (bytes) */
const PHONE_VIEW_BUDGET = 190 * 1024 * 1024;
const DIRTY_GAP_MS = 100;
/** The same while part of the view is still blank: an old picture is better than none, so the blank chunks go first */
const DIRTY_GAP_BLANK_MS = 500;

/**
 * Texture resolution of the chunks. Desktop: close (2x) is high detail, middle (1x), far (0.5x) by zoom.
 * Phones: the sharpest of 2x / 1.5x / 1x / 0.5x whose chunks in view still fit the memory budget (a chunk is about 4 MB at 1x, 4x that at 2x),
 * so the map stays sharp at any zoom the device can afford and never thrashes the cache.
 */
export function pickResolution(view: View, lowMem: boolean, hiResZoom: number): number {
  if (!lowMem) return view.zoom >= 1.15 ? 2 : view.zoom >= hiResZoom ? 1 : 0.5;
  const footprint = CELLS * CELLS * TILE_W * (TILE_H / 2); // map area one chunk covers (px^2)
  const margin = 128;
  const n = Math.ceil(((view.right - view.left + 2 * margin) * (view.bottom - view.top + 2 * margin)) / footprint) + 4; // + the chunks cut by the edges
  const bytes1x = CANVAS_W * CANVAS_H * 4;
  for (const res of [2, 1.5, 1]) if (n * bytes1x * res * res <= PHONE_VIEW_BUDGET) return res;
  return view.zoom >= hiResZoom ? 1 : 0.5;
}

interface Entry {
  key: string;
  sprite: Sprite;
  bytes: number;
  lastUsed: number;
  lod: number;
  cx: number;
  cy: number;
  res: number;
  dirty: boolean;
}

/** A chunk some view needs */
interface Want {
  key: string;
  lod: number;
  cx: number;
  cy: number;
  res: number;
  dist: number;
}

/** The one chunk being drawn. Drawing it takes longer than a frame may, so it goes on cell by cell over several frames */
interface Job {
  /** Time spent drawing it so far, over all the frames (ms) */
  ms: number;
  key: string;
  lod: number;
  cx: number;
  cy: number;
  res: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** The next cell to draw (0 .. CELLS * CELLS) */
  cell: number;
  /** A tile of the chunk changed after drawing began: the finished chunk is drawn once more */
  changed: boolean;
}

export interface View {
  /** The rectangle visible in world coordinates */
  left: number;
  top: number;
  right: number;
  bottom: number;
  zoom: number;
}

/** Decide the LOD from the screen zoom */
export function lodForZoom(zoom: number): number {
  if (zoom >= 0.25) return 0;
  if (zoom >= 0.06) return 1;
  return 2;
}

export class ChunkRenderer {
  readonly container = new Container();
  private cache = new Map<string, Entry>();
  private pending: Want[] = [];
  private bytes = 0;
  private frame = 0;
  private dirtyAt = 0;
  private lastAt = 0;
  private lastGap = 0;
  private markedBlock = -1;
  private markedFrame = -1;
  private job: Job | null = null;
  /** LOD and resolution of the last frame, and whether the chunks of the previous ones still cover the screen */
  private scale = '';
  private covered = false;
  private look = '';
  chunksVisible = 0;
  /** Industry sites (worlds with industry only): drawn with the town buildings */
  industries: IndustrySites | null = null;
  /** Buildings are drawn see-through, so that the roads and tracks behind them can be seen. Such chunks are kept apart in the cache (the key ends in g) */
  seeThrough = false;
  pendingCount = 0;
  /** Chunks of the view ahead that are not drawn yet */
  aheadCount = 0;
  /** Time to draw one whole chunk (ms, summed over the frames it took). Only chunks drawn at LOD 0 count: the far ones are plain colour */
  readonly drawStat = new PerfStat();
  /** Time until a mostly blank screen is filled (ms): after opening, or after a jump to a far place */
  readonly fillStat = new PerfStat();
  private fillFrom = -1;

  private maxCacheBytes: number;
  private hiResZoom: number;
  private lowMem: boolean;
  private renderer?: Renderer;
  private fixedRes?: number;

  /**
   * lowMem: for phones. Lowers the cache cap and narrows the zoom range that uses 1x textures (below it, 0.5x).
   * renderer: with WebGL, each chunk is sent to the GPU as soon as it is drawn and its canvas is freed (see makeTexture)
   * maxCacheMB: the memory the chunk textures may use (MB). Given, it wins over the value lowMem decides
   * resolution: given, every chunk is drawn at this scale instead of the one pickResolution chooses (the far LODs stay plain colour)
   */
  constructor(
    private map: GameMap,
    opts: { lowMem?: boolean; renderer?: Renderer; maxCacheMB?: number; resolution?: number } = {},
  ) {
    this.container.sortableChildren = true;
    this.maxCacheBytes = (opts.maxCacheMB ?? (opts.lowMem ? 260 : 320)) * 1024 * 1024;
    this.fixedRes = opts.resolution && opts.resolution > 0 ? opts.resolution : undefined;
    this.hiResZoom = opts.lowMem ? 0.4 : 0.5;
    this.lowMem = !!opts.lowMem;
    this.renderer = opts.renderer;
    // The GPU held the only copy of the chunks, so after a lost context they are drawn again
    this.renderer?.canvas.addEventListener?.('webglcontextrestored', () => this.clear());
  }

  private resFor(view: View): number {
    return this.fixedRes ?? pickResolution(view, this.lowMem, this.hiResZoom);
  }

  /** The chunks whose picture touches a view, with their distance from its middle */
  private chunksIn(view: View): Want[] {
    const lod = lodForZoom(view.zoom);
    const step = LOD_STEPS[lod];
    const res = this.resFor(view); // texture resolution (saves memory)
    const span = CELLS * step; // number of tiles a chunk covers
    const look = this.seeThrough && lod === 0 ? 'g' : ''; // buildings are drawn one by one only at LOD 0
    const chunksPerAxis = Math.ceil(this.map.size / span);

    // Tile bounding box of the visible area (with margin)
    const m = 128 * step;
    const corners = [
      [view.left - m, view.top - m],
      [view.right + m, view.top - m],
      [view.left - m, view.bottom + m],
      [view.right + m, view.bottom + m],
    ].map(([x, y]) => [(y / 16 + x / 32) / 2, (y / 16 - x / 32) / 2]);
    const x0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[0])) / span));
    const x1 = Math.min(chunksPerAxis - 1, Math.floor(Math.max(...corners.map((c) => c[0])) / span));
    const y0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[1])) / span));
    const y1 = Math.min(chunksPerAxis - 1, Math.floor(Math.max(...corners.map((c) => c[1])) / span));

    const cxm = (view.left + view.right) / 2;
    const cym = (view.top + view.bottom) / 2;
    const out: Want[] = [];
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        // Intersection test between the chunk's sprite rectangle and the view
        const ox = (cx * span - cy * span) * 32;
        const oy = (cx * span + cy * span) * 16;
        const sl = ox - (CANVAS_W / 2) * step;
        const st = oy - MARGIN_TOP * step;
        if (sl > view.right || sl + CANVAS_W * step < view.left) continue;
        if (st > view.bottom || st + CANVAS_H * step < view.top) continue;
        const dx = sl + (CANVAS_W * step) / 2 - cxm;
        const dy = st + (CANVAS_H * step) / 2 - cym;
        out.push({ key: `${lod}:${res}:${cx}:${cy}${look}`, lod, cx, cy, res, dist: dx * dx + dy * dy });
      }
    }
    return out;
  }

  /**
   * Call every frame. Ensure the visible chunks exist and tidy away the unneeded ones.
   * ahead: a view that will be shown soon. Its chunks are drawn in the time that is left, once the present view is complete
   */
  update(view: View, ahead?: View): void {
    this.frame++;
    const lod = lodForZoom(view.zoom);
    const step = LOD_STEPS[lod];
    const res = this.resFor(view);
    const look = this.seeThrough && lod === 0 ? 'g' : '';
    const visible = new Set<string>();
    const dirty: Entry[] = [];
    this.pending = [];
    for (const want of this.chunksIn(view)) {
      visible.add(want.key);
      const e = this.cache.get(want.key);
      if (e) {
        e.lastUsed = this.frame;
        // Enlarged a lot on screen: keep the pixels hard. Shrunk, 1:1 or slightly enlarged: smooth (the art is smooth 2x art), so it does not shimmer or look blocky
        const mode = (step / res) * view.zoom > 1.4 ? 'nearest' : 'linear';
        if (e.sprite.texture.source.scaleMode !== mode) e.sprite.texture.source.scaleMode = mode;
        if (!e.sprite.parent) this.container.addChild(e.sprite);
        if (e.dirty) dirty.push(e);
      } else this.pending.push(want);
    }
    const wanted = new Set(visible);
    const later: Want[] = [];
    for (const want of ahead ? this.chunksIn(ahead) : []) {
      if (wanted.has(want.key)) continue;
      wanted.add(want.key);
      const e = this.cache.get(want.key);
      if (!e) later.push(want);
      else {
        e.lastUsed = this.frame;
        if (e.dirty) dirty.push(e);
      }
    }
    this.aheadCount = later.length;
    this.chunksVisible = visible.size;
    this.pendingCount = this.pending.length;

    const scale = `${lod}:${res}${look}`;
    if (this.scale !== scale) {
      // The see-through switch must not leave a mix of solid and faded buildings for long, so it is drawn as fast as a blank screen
      this.covered = this.scale !== '' && this.look === look;
      this.look = look;
      this.scale = scale;
    }
    // Build nearest first, within the time budget. Mostly blank screen (start, jump to a far place): there is no motion to keep smooth yet, so fill it faster
    this.pending.sort((a, b) => a.dist - b.dist);
    later.sort((a, b) => a.dist - b.dist);
    const blank = this.covered || !visible.size ? 0 : this.pending.length / visible.size;
    const now = performance.now();
    if (blank >= 0.5 && this.fillFrom < 0) this.fillFrom = now;
    const gap = now - this.lastAt;
    this.lastAt = now;
    this.work(wanted, dirty, [...this.pending, ...later], chunkBudget(Math.min(gap, this.lastGap), blank)); // the shorter of two gaps: a single stall does not count as a slow device
    this.lastGap = gap;

    // Keep the old sprites until the new LOD is complete, then remove the invisible ones
    const allReady = this.pending.every((p) => this.cache.has(p.key));
    if (allReady) {
      if (this.fillFrom >= 0) this.fillStat.add(performance.now() - this.fillFrom);
      this.fillFrom = -1;
      this.covered = false;
      for (const e of this.cache.values()) {
        if (!visible.has(e.key) && e.sprite.parent) this.container.removeChild(e.sprite);
      }
    }
    this.evict(wanted);
  }

  /** Draw for up to budgetMs: go on with the chunk begun in an earlier frame, then take the next ones */
  private work(wanted: Set<string>, dirty: Entry[], list: Want[], budgetMs: number): void {
    const t0 = performance.now();
    if (this.job && !wanted.has(this.job.key)) this.dropJob(); // it left the screen, or the zoom changed the resolution
    let next = 0;
    do {
      if (!this.job) {
        // In a growing world some chunk in view changes all the time, so at most one is redrawn every DIRTY_GAP_MS
        while (next < list.length && this.cache.has(list[next].key)) next++;
        const redraw = t0 - this.dirtyAt >= (list[next] ? DIRTY_GAP_BLANK_MS : DIRTY_GAP_MS) ? dirty.find((e) => e.dirty) : undefined;
        const target = redraw ?? list[next];
        if (!target) return;
        this.job = this.startJob(target);
      }
      const job = this.job;
      const c0 = performance.now();
      this.drawCell(job.ctx, job.cx, job.cy, job.cell % CELLS, Math.floor(job.cell / CELLS), LOD_STEPS[job.lod], job.res >= 1, job.key.endsWith('g'));
      job.ms += performance.now() - c0;
      if (++job.cell === CELLS * CELLS) {
        if (job.lod === 0) this.drawStat.add(job.ms);
        this.job = null;
        this.finishJob(job);
      }
    } while (performance.now() - t0 < budgetMs);
  }

  private startJob({ key, lod, cx, cy, res }: { key: string; lod: number; cx: number; cy: number; res: number }): Job {
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(CANVAS_W * res);
    canvas.height = Math.ceil(CANVAS_H * res);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(res, res);
    const job: Job = { key, lod, cx, cy, res, canvas, ctx, cell: 0, changed: false, ms: 0 };
    // The browser may take the canvas memory back between two frames (phone in the background): what was drawn is gone, so begin again
    canvas.addEventListener('contextlost', () => {
      if (this.job === job) this.dropJob();
    });
    return job;
  }

  private dropJob(): void {
    if (this.job) this.job.canvas.width = this.job.canvas.height = 0; // free the memory now (see toTexture)
    this.job = null;
  }

  /** The whole chunk is drawn: show it (a redrawn chunk keeps its old picture until here) */
  private finishJob(job: Job): void {
    const { key, lod, cx, cy, res } = job;
    const bytes = job.canvas.width * job.canvas.height * 4;
    const texture = this.toTexture(job.canvas);
    const e = this.cache.get(key);
    if (e) {
      const old = e.sprite.texture;
      e.sprite.texture = texture;
      old.destroy(true);
      this.bytes += bytes - e.bytes;
      e.bytes = bytes;
      e.dirty = job.changed;
      this.dirtyAt = performance.now();
      return;
    }
    const step = LOD_STEPS[lod];
    const sprite = new Sprite(texture);
    const span = CELLS * step;
    sprite.x = (cx * span - cy * span) * 32 - (CANVAS_W / 2) * step;
    sprite.y = (cx * span + cy * span) * 16 - MARGIN_TOP * step;
    sprite.scale.set(step / res);
    sprite.zIndex = (2 - lod) * 100000 + cx + cy;
    this.container.addChild(sprite);
    this.bytes += bytes;
    this.cache.set(key, { key, sprite, bytes, lastUsed: this.frame, lod, cx, cy, res, dirty: job.changed });
  }

  private toTexture(canvas: HTMLCanvasElement): Texture {
    const gl = this.renderer?.type === RendererType.WEBGL ? (this.renderer as WebGLRenderer) : null;
    // Once the canvas is freed the texture cannot be uploaded again, so Pixi must not unload it when it is idle (evict() does the tidying)
    const source = new CanvasSource({ resource: canvas, scaleMode: 'linear', autoGarbageCollect: false });
    if (gl) {
      // Free the canvas now. Left to the garbage collector, the canvases of a fast pan pile up to gigabytes and iOS Safari kills the page
      gl.texture.initSource(source);
      canvas.width = canvas.height = 0;
    }
    return new Texture({ source });
  }

  /** Tile (x,y) changed: mark the cached chunks of every LOD that contain it for regeneration */
  markDirty(x: number, y: number): void {
    // Terrain arrives as thousands of tiles in a row: one mark per chunk and frame is enough (marks are only cleared in update)
    const block = Math.floor(y / CELLS) * 65536 + Math.floor(x / CELLS);
    if (block === this.markedBlock && this.frame === this.markedFrame) return;
    this.markedBlock = block;
    this.markedFrame = this.frame;
    for (let lod = 0; lod < LOD_STEPS.length; lod++) {
      const span = CELLS * LOD_STEPS[lod];
      const cx = Math.floor(x / span);
      const cy = Math.floor(y / span);
      for (const res of this.fixedRes ? [this.fixedRes] : [2, 1.5, 1, 0.5]) {
        for (const look of ['', 'g']) {
          const e = this.cache.get(`${lod}:${res}:${cx}:${cy}${look}`);
          if (e) e.dirty = true;
        }
      }
      if (this.job?.lod === lod && this.job.cx === cx && this.job.cy === cy) this.job.changed = true;
    }
  }

  /** Draw one cell (i, j) of a chunk. The cells are drawn row by row, back to front */
  private drawCell(ctx: CanvasRenderingContext2D, cx: number, cy: number, i: number, j: number, step: number, detail: boolean, ghost: boolean): void {
    const map = this.map;
    const half = step >> 1;
    const hw = TILE_W / 2;
    const hh = TILE_H / 2;
    const seed = map.seed;

    const tx = (cx * CELLS + i) * step;
    const ty = (cy * CELLS + j) * step;
    if (tx >= map.size || ty >= map.size) return;
    const sx = tx + half;
    const sy = ty + half;
    const h = map.heightAt(sx, sy);
    const lvl = map.levelAt(sx, sy);
    const px = (i - j) * hw + CANVAS_W / 2;
    const py = (i + j) * hh - lvl * LEVEL_PX + MARGIN_TOP;
    const nb = { n: map.levelAt(sx, sy - step), e: map.levelAt(sx + step, sy), s: map.levelAt(sx, sy + step), w: map.levelAt(sx - step, sy) };

    if (step === 1) {
      const k = map.idx(tx, ty);
      const built = map.building.get(k) !== 0 || map.air.get(k) !== 0;
      const crossed = map.road.get(k) !== 0 || map.rail.get(k) !== 0 || map.over.get(k) !== 0;
      const sp = map.span.get(k);
      drawTerrainTile(
        ctx,
        map,
        tx,
        ty,
        px,
        py,
        lvl,
        h,
        nb,
        detail,
        sp & SPAN_TUNNEL ? 'none' : built && !(ghost && map.building.get(k)) ? 'full' : built || crossed ? 'partly' : 'none',
      );
      if (sp & 16) {
        // Bridge: draw the road surface lifted above the ground
        drawBridgeTile(ctx, px, py, ((sp & 15) - lvl) * LEVEL_PX, map.road.get(k), map.rail.get(k), hash2(tx, ty, seed + 13));
      } else if (sp & 32) {
        // Tunnel: the road surface is not visible. The portal is drawn on the side where the neighbour is a normal tile
        for (let d = 0; d < 4; d++) {
          const nx2 = tx + [0, 1, 0, -1][d];
          const ny2 = ty + [-1, 0, 1, 0][d];
          if ((map.road.get(k) | map.rail.get(k)) & (1 << d) && map.inBounds(nx2, ny2) && !(map.span.get(map.idx(nx2, ny2)) & 32))
            drawTunnelPortal(ctx, px, py, d, (lvl - (sp & 15)) * LEVEL_PX);
        }
      } else {
        if (map.air.get(k)) {
          const at = (x: number, y: number) => (map.inBounds(x, y) ? map.air.get(map.idx(x, y)) : 0);
          drawAirTile(ctx, px, py, map.air.get(k), { u0: at(tx - 1, ty), u1: at(tx + 1, ty), v0: at(tx, ty - 1), v1: at(tx, ty + 1) }, tx, ty);
        }
        // 3D prototype (?ground3d): the kit's parts when they are loaded, otherwise the old drawing
        const road = map.road.get(k);
        const rail = map.rail.get(k);
        if (road && !drawRoad3d(ctx, px, py, road, hash2(tx, ty, seed + 13), tx, ty)) drawRoad(ctx, px, py, road, hash2(tx, ty, seed + 13), detail, tx, ty);
        if (rail && !drawRail3d(ctx, px, py, rail)) drawRail(ctx, px, py, rail);
        // A road/rail connecting to a neighbour one level higher is drawn as a slope
        for (let d = 0; d < 4; d++) {
          const nx2 = tx + [0, 1, 0, -1][d];
          const ny2 = ty + [-1, 0, 1, 0][d];
          if (!map.inBounds(nx2, ny2) || map.span.get(map.idx(nx2, ny2)) || map.levelAt(nx2, ny2) !== lvl + 1) continue;
          if (road & (1 << d) && !drawRamp3d(ctx, px, py, d, 'road')) drawRamp(ctx, px, py, d, 'road');
          if (rail & (1 << d) && !drawRamp3d(ctx, px, py, d, 'rail')) drawRamp(ctx, px, py, d, 'rail');
        }
      }
      // A bridge deck passing over the track or road just drawn
      const ov = map.over.get(k);
      if (ov) drawBridgeTile(ctx, px, py, ((ov >> 8) - lvl) * LEVEL_PX, 0, ov & 15, 0, false);
      if (map.subwayVer !== 0 && !sp) {
        // A subway portal: the tile where a subway comes up to a surface rail gets a tunnel mouth facing that rail
        if (map.subway.get(k) & 0x80)
          for (let d = 0; d < 4; d++) {
            const next = map.railNext(map.node(k, true), d);
            if (next >= 0 && !map.isUnderNode(next)) drawTunnelPortal(ctx, px, py, d, LEVEL_PX);
          }
      }
      if (ghost) ctx.globalAlpha = GHOST_BUILDING_ALPHA;
      if (map.building.get(k) === FACILITY_TILE) {
        // Schools, town halls, department stores, and malls are sprites (drawn at the front tile of the site). Stadiums and the like are drawn on another layer
        const f = facilityTileMap(map).get(k);
        if (f && isSpriteFacility(f) && facilityAnchor(map, f) === k) drawFacilitySprite(ctx, px, py, f);
      } else if (map.building.get(k) && map.construction.get(k)) drawConstruction(ctx, px, py, map.building.get(k) & 3, hash2(tx, ty, seed + 19));
      else if (map.building.get(k)) drawBuilding(ctx, px, py, map.building.get(k), hash2(tx, ty, seed + 17), detail);
      const site = this.industries?.at(k);
      if (site) this.drawSite(ctx, cx, cy, tx, ty, px, py, lvl, site);
      if (ghost) ctx.globalAlpha = 1;
    } else {
      const color = this.blockBuilt(tx, ty, step) ? '#9b9a96' : lodCellColor(map, sx, sy, lvl, h);
      drawTerrainTile(ctx, map, sx, sy, px, py, lvl, h, nb, false, 'full', color);
    }
  }

  /**
   * An industry site is drawn once per chunk it touches, at its last tile inside the chunk (in drawing order), so the tiles in front of it
   * are drawn over it and the part of it that reaches into a neighbouring chunk is drawn there too
   */
  private drawSite(ctx: CanvasRenderingContext2D, cx: number, cy: number, tx: number, ty: number, px: number, py: number, lvl: number, site: IndustrySite): void {
    const n = IND_SIZE[site.kind];
    const ax = site.x + n - 1;
    const ay = site.y + n - 1;
    if (tx !== Math.min(ax, (cx + 1) * CELLS - 1) || ty !== Math.min(ay, (cy + 1) * CELLS - 1)) return;
    const du = ax - tx;
    const dv = ay - ty;
    drawIndustry(ctx, px + (du - dv) * (TILE_W / 2), py + (du + dv) * (TILE_H / 2) - (this.map.levelAt(ax, ay) - lvl) * LEVEL_PX, site, this.map.seed);
  }

  /** LOD>0: whether the block a cell covers has a road/building (coarse sampling) */
  private blockBuilt(tx: number, ty: number, step: number): boolean {
    const m = this.map;
    if (m.towns.length === 0) return false;
    const s = Math.max(1, step >> 2);
    for (let y = ty; y < Math.min(ty + step, m.size); y += s) {
      for (let x = tx; x < Math.min(tx + step, m.size); x += s) {
        const k = y * m.size + x;
        if (m.road.get(k) || m.building.get(k) || m.rail.get(k) || m.air.get(k)) return true;
      }
    }
    return false;
  }

  /** Throw every chunk away (the visible ones are built again from the next frame) */
  private clear(): void {
    this.dropJob();
    for (const e of this.cache.values()) e.sprite.destroy({ texture: true, textureSource: true });
    this.cache.clear();
    this.bytes = 0;
  }

  private evict(wanted: Set<string>): void {
    if (this.bytes <= this.maxCacheBytes) return;
    const candidates = [...this.cache.values()].filter((e) => !wanted.has(e.key)).sort((a, b) => a.lastUsed - b.lastUsed);
    for (const e of candidates) {
      if (this.bytes <= this.maxCacheBytes * 0.8) break;
      if (e.sprite.parent) this.container.removeChild(e.sprite);
      e.sprite.destroy({ texture: true, textureSource: true });
      this.bytes -= e.bytes;
      this.cache.delete(e.key);
    }
  }

  get cacheMB(): number {
    return this.bytes / 1048576;
  }
}
