import { DX8, DY8, opposite8 } from './directions';
import { levelOf } from './constants';
import type { Town } from './town';
import type { Facility } from './facilities';
import { CHUNK, CHUNK_SHIFT, type TileLayer, u16Layer, u8Layer } from './tileLayer';

/** A generator returning the heights of a chunk (64x64). On a huge map, terrain is built only for chunks that are needed */
export type HeightChunkGen = (cx: number, cy: number) => Uint8Array;
/** Height at one point (uncached; for coarse lookups such as the minimap) */
export type HeightPoint = (x: number, y: number) => number;

/** A simple hash of the height array (FNV-1a, sampled sparsely). Used to check terrain matches at save time */
export function heightHash(h: Uint8Array): number {
  let x = 0x811c9dc5;
  const step = Math.max(1, Math.floor(h.length / 65536) | 1);
  for (let i = 0; i < h.length; i += step) x = Math.imul(x ^ h[i], 0x01000193);
  return x >>> 0;
}

/** The game map (tile data, held in typed arrays) */
export class GameMap {
  /** Road: low 4 bits = connections (N,E,S,W), high 4 bits = passable in that direction. 0 means no road */
  readonly road: TileLayer;
  /** Rail: low 4 bits = connections (N,E,S,W). Two-way only. 0 means no rail */
  readonly rail: TileLayer;
  /** Middle tiles of a bridge/tunnel: bit4 = bridge, bit5 = tunnel, low 4 bits = the road-surface level (bridge height). 0 is normal */
  readonly span: TileLayer;
  /**
   * Rail decks of bridges that pass over surface tracks or roads. Separate from `rail`, so the track below keeps working on the same tile.
   * Bits 0-3 = connections (N,E,S,W), bit 7 = present, bits 8-11 = the deck's level. The other tiles of the same bridge are ordinary span tiles
   */
  readonly over: TileLayer<Uint16Array>;
  /** Multiplayer: the company that owns each deck tile of `over` (0 = none). The track or road below keeps its own owner in infraOwner */
  readonly overOwner: TileLayer<Uint16Array>;
  /** Airport tile: 0 = none, 1 = apron, 2 = runway, 3 = terminal */
  readonly air: TileLayer;
  /** Building: 0 = none, bits 0-1 = level (1..3), bits 2-5 = look variant */
  readonly building: TileLayer;
  /** Subway tiles (see subway.ts): connections, depth, and a present flag. Separate from the surface layers, so it can lie under buildings and roads */
  readonly subway: TileLayer<Uint16Array>;
  /** Multiplayer: the company that owns each subway tile (0 = none) */
  readonly subwayOwner: TileLayer<Uint16Array>;
  /** Increases whenever any subway tile changes (so the underground view knows to redraw) */
  subwayVer = 0;
  /** Counts every touch() (a tile's contents changed). Not saved: the screen uses it to know when a plan of the map must be made again */
  touchVer = 0;

  // ---------------------------------------------------------------- Rail nodes
  // The surface rail, the subway, and the bridge decks over other tracks are separate networks, even where they are on the same tile.
  // A "rail node" says which one: the surface node of a tile is the tile index itself, the subway node is the tile index plus size*size,
  // and the deck node (see `over`) is the tile index plus 2*size*size.
  // Everything that follows the track (paths, trains, reservations, signals, where stations and depots are) uses nodes.
  // Nodes of a huge map do not fit in 32 bits, so keep them in plain numbers or Float64Array.

  /** The node of a tile on the surface (under = false) or in the subway */
  node(i: number, under: boolean): number {
    return under ? i + this.size * this.size : i;
  }

  isUnderNode(n: number): boolean {
    const base = this.size * this.size;
    return n >= base && n < base * 2;
  }

  /** The node of the bridge deck above a tile (see `over`) */
  overNode(i: number): number {
    return i + 2 * this.size * this.size;
  }

  isOverNode(n: number): boolean {
    return n >= 2 * this.size * this.size;
  }

  /** The level of the bridge deck above a tile (0 = no deck) */
  overLevel(i: number): number {
    return this.over.get(i) >> 8;
  }

  /** Whether any part of a bridge or tunnel is on this tile, including a deck passing over it */
  hasSpan(i: number): boolean {
    return this.span.get(i) !== 0 || this.over.get(i) !== 0;
  }

  /** The tile index of a node */
  tileOf(n: number): number {
    return n % (this.size * this.size);
  }

  /** x of a node or tile index */
  xOf(n: number): number {
    return n % this.size;
  }

  /** y of a node or tile index */
  yOf(n: number): number {
    return Math.floor(n / this.size) % this.size;
  }

  /** The rail connections (bit d = direction d, 0-7) of a node */
  railAt(n: number): number {
    const base = this.size * this.size;
    if (n < base) return this.rail.get(n);
    if (n >= base * 2) return this.over.get(n - base * 2) & 15;
    const s = this.subway.get(n - base);
    // Orthogonal connections are bits 0-3 of both; the subway's diagonals (bits 8-11) are the rail's bits 4-7
    return s & 0x80 ? (s & 15) | (((s >> 8) & 15) << 4) : 0;
  }

  /** Whether this node is on a bridge or in a tunnel (never in the subway). The track below a deck is not */
  spanAt(n: number): number {
    if (this.isOverNode(n)) return this.over.get(this.tileOf(n));
    return this.isUnderNode(n) ? 0 : this.span.get(n);
  }

  /**
   * The node reached by leaving node n in direction d, or -1 when the track does not go on that way.
   * It stays in its own network where it can. The surface joins the subway only at a portal, and a deck only at the ends of the stretch that crosses
   * other tracks: there, the neighbouring tile has no track of the same network that joins this way. A deck and the subway never join.
   */
  railNext(n: number, d: number): number {
    if (!(this.railAt(n) & (1 << d))) return -1;
    const x = this.xOf(n) + DX8[d];
    const y = this.yOf(n) + DY8[d];
    if (!this.inBounds(x, y)) return -1;
    const under = this.isUnderNode(n);
    const i = this.idx(x, y);
    const back = 1 << opposite8(d);
    if (!under) {
      const deck = (this.over.get(i) & 15 & back) !== 0;
      if (this.isOverNode(n)) return deck ? this.overNode(i) : this.rail.get(i) & back ? i : -1;
      if (deck && !(this.rail.get(i) & back)) return this.overNode(i);
    }
    if (this.railAt(this.node(i, under)) & back) return this.node(i, under);
    return this.railAt(this.node(i, !under)) & back ? this.node(i, !under) : -1;
  }

  /** Building under construction: 1 = under construction (the building is placed but not yet usable). Saves are restored from SimState.sites */
  readonly construction: TileLayer;
  /** Server: tiles under construction (index) -> the tick they finish */
  readonly sites = new Map<number, number>();
  /** Surface tiles reserved by industry. Rebuilt from industry state on load and from the visible industries on the client. */
  readonly industryTiles = new Set<number>();

  /** A building or industrial site blocks use of this tile at the surface. */
  surfaceBuildingAt(i: number): boolean {
    return this.building.get(i) !== 0 || this.industryTiles.has(i);
  }

  reserveIndustrySite(x0: number, y0: number, size: number): void {
    for (let y = y0; y < y0 + size; y++) {
      for (let x = x0; x < x0 + size; x++) this.industryTiles.add(this.idx(x, y));
    }
  }
  /** ID of the town a building belongs to (0 = none) */
  readonly owner: TileLayer<Uint16Array>;
  /** Multiplayer: the company (account ID) that laid the road or rail. 0 = none / unowned */
  readonly infraOwner: TileLayer<Uint16Array>;
  readonly towns: Town[] = [];
  /** Huge map: regions whose towns are generated (ry * region count + rx) */
  readonly townRegions = new Set<number>();
  /** Large facilities (stadium, etc.). Their sites are placed in the building layer as FACILITY_TILE */
  readonly facilities: Facility[] = [];
  /** Increase whenever facilities are added or removed (to decide when to rebuild the drawing index) */
  facilityVer = 0;
  /** Increase whenever airport tiles change (to decide when to rebuild what an airport is: runways, stands, hangars) */
  airVer = 0;
  /** Notification when a tile changes (to regenerate drawing) */
  onTouch: ((x: number, y: number) => void) | null = null;
  /**
   * Called by `connect` (roads.ts) and `connectRail` (rails.ts) when a surface tile becomes a level crossing (road and rail on it) that was not one before.
   * The simulation passes it on as `crossingAdded` (00-interfaces.md 5.1). Empty on the screen and in tests. Not saved
   */
  onCrossing?: (x: number, y: number) => void;

  /** Whether a surface tile is a level crossing: a road and a surface rail on it (not on a bridge or in a tunnel). A deck or subway on the same tile is another layer */
  isLevelCrossing(i: number): boolean {
    return (this.road.get(i) & 15) !== 0 && (this.rail.get(i) & 15) !== 0 && this.span.get(i) === 0;
  }
  /** Tiles edited by terraforming (index -> height). Terrain is regenerated from the seed, so only the differences are saved */
  readonly edits = new Map<number, number>();
  /** Which tiles of each chunk are edited (so one chunk can be looked up without going through every edit in the world) */
  private readonly editChunks = new Map<number, Set<number>>();
  editVersion = 0;
  /** Terrain hash right after seed generation (before edits) */
  readonly baseHash: number;

  /** Heights: a whole array for small and medium maps; chunks generated lazily for huge maps */
  private dense: Uint8Array | null = null;
  private hchunks = new Map<number, Uint8Array>();
  /**
   * How many height chunks (4 KB each) to keep. Past it the oldest are dropped, and made again from the seed and the edits when needed.
   * No limit by default (the server); the game screen sets one, since it would otherwise keep every place the player has looked at
   */
  maxHeightChunks = Infinity;
  private readonly cw: number;
  /** A single-point height lookup for huge maps (for the minimap) */
  readonly heightPoint: HeightPoint | null;

  constructor(
    readonly size: number,
    readonly seed: number,
    height: Uint8Array | HeightChunkGen,
    heightPoint?: HeightPoint,
    /** Huge maps: the exact height of one tile straight from the seed (without edits), for peekLevel */
    private readonly heightExact?: HeightPoint,
  ) {
    this.cw = Math.ceil(size / CHUNK);
    this.heightPoint = heightPoint ?? null;
    if (typeof height === 'function') {
      this.gen = height;
      this.baseHash = 0;
    } else {
      this.dense = height;
      this.baseHash = heightHash(height);
    }
    this.road = u8Layer(size);
    this.rail = u8Layer(size);
    this.air = u8Layer(size);
    this.span = u8Layer(size);
    this.over = u16Layer(size);
    this.overOwner = u16Layer(size);
    this.building = u8Layer(size);
    this.construction = u8Layer(size);
    this.subway = u16Layer(size);
    this.subwayOwner = u16Layer(size);
    this.owner = u16Layer(size);
    this.infraOwner = u16Layer(size);
  }

  private gen: HeightChunkGen | null = null;

  /** Whether it is a huge map (chunked) */
  get chunked(): boolean {
    return this.dense === null;
  }

  private heightIdx(x: number, y: number): number {
    if (this.dense) return this.dense[y * this.size + x];
    const key = (y >> CHUNK_SHIFT) * this.cw + (x >> CHUNK_SHIFT);
    let c = this.hchunks.get(key);
    if (!c) {
      c = this.gen!(x >> CHUNK_SHIFT, y >> CHUNK_SHIFT).slice();
      for (const [i, h] of this.editsIn(x >> CHUNK_SHIFT, y >> CHUNK_SHIFT)) {
        const ex = i % this.size;
        const ey = (i - ex) / this.size;
        c[((ey & (CHUNK - 1)) << CHUNK_SHIFT) | (ex & (CHUNK - 1))] = h;
      }
      if (this.hchunks.size >= this.maxHeightChunks) this.dropOldHeights();
      this.hchunks.set(key, c);
    }
    return c[((y & (CHUNK - 1)) << CHUNK_SHIFT) | (x & (CHUNK - 1))];
  }

  /** Drop the oldest quarter (many at once, so it is not done for every new chunk) */
  private dropOldHeights(): void {
    let n = Math.ceil(this.maxHeightChunks / 4);
    for (const key of this.hchunks.keys()) {
      if (n-- <= 0) break;
      this.hchunks.delete(key);
    }
  }

  /** The whole height array (small and medium maps only; for saving and caching) */
  get height(): Uint8Array {
    if (!this.dense) throw new Error('巨大マップは高度の全体配列を持ちません');
    return this.dense;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.size && y < this.size;
  }

  idx(x: number, y: number): number {
    return y * this.size + x;
  }

  /** Returns the height, clamping out-of-range coordinates to the nearest tile */
  heightAt(x: number, y: number): number {
    const s = this.size - 1;
    const cx = x < 0 ? 0 : x > s ? s : x;
    const cy = y < 0 ? 0 : y > s ? s : y;
    return this.heightIdx(cx, cy);
  }

  levelAt(x: number, y: number): number {
    return levelOf(this.heightAt(x, y));
  }

  /**
   * The same height as heightAt, but on a huge map it does not generate (and keep) the 64x64 chunk around the tile when that chunk is not there yet.
   * For looking at scattered tiles, such as when searching for the site of a town: a chunk costs as much as 4096 tiles
   */
  peekHeight(x: number, y: number): number {
    const s = this.size - 1;
    const cx = x < 0 ? 0 : x > s ? s : x;
    const cy = y < 0 ? 0 : y > s ? s : y;
    if (!this.heightExact || this.dense || this.hchunks.has((cy >> CHUNK_SHIFT) * this.cw + (cx >> CHUNK_SHIFT))) return this.heightIdx(cx, cy);
    return this.edits.get(this.idx(cx, cy)) ?? this.heightExact(cx, cy);
  }

  peekLevel(x: number, y: number): number {
    return levelOf(this.peekHeight(x, y));
  }

  /** Height (levels) at which vehicles and road surfaces sit. The middle tiles of a bridge or tunnel use the road-surface height */
  surfaceLevel(x: number, y: number): number {
    const sp = this.span.get(this.idx(Math.max(0, Math.min(this.size - 1, x)), Math.max(0, Math.min(this.size - 1, y))));
    return sp ? sp & 15 : this.levelAt(x, y);
  }

  /**
   * The continuous road-surface height (levels). (fx,fy) is the position within the tile (0..1).
   * When a road/rail connects to a neighbour one level higher, it climbs one level from the centre to the edge in that direction (a slope).
   */
  smoothLevel(x: number, y: number, fx: number, fy: number): number {
    if (!this.inBounds(x, y)) return this.levelAt(x, y);
    const i = this.idx(x, y);
    const base = this.surfaceLevel(x, y);
    if (this.span.get(i)) return base;
    const conn = this.road.get(i) | this.rail.get(i);
    if (!(conn & 15)) return base;
    let up = 0;
    const t = [(0.5 - fy) * 2, (fx - 0.5) * 2, (fy - 0.5) * 2, (0.5 - fx) * 2];
    const dxs = [0, 1, 0, -1];
    const dys = [-1, 0, 1, 0];
    for (let d = 0; d < 4; d++) {
      if (!(conn & (1 << d)) || t[d] <= 0) continue;
      const nx = x + dxs[d];
      const ny = y + dys[d];
      if (!this.inBounds(nx, ny) || this.span.get(this.idx(nx, ny))) continue;
      if (this.levelAt(nx, ny) === base + 1) up = Math.max(up, Math.min(1, t[d]));
    }
    return base + up;
  }

  touch(x: number, y: number): void {
    this.touchVer++;
    this.onTouch?.(x, y);
  }

  private noteEdit(x: number, y: number, i: number, h: number): void {
    this.edits.set(i, h);
    const key = (y >> CHUNK_SHIFT) * this.cw + (x >> CHUNK_SHIFT);
    const set = this.editChunks.get(key);
    if (set) set.add(i);
    else this.editChunks.set(key, new Set([i]));
  }

  /** The edited tiles of one chunk, with their heights */
  editsIn(cx: number, cy: number): [i: number, h: number][] {
    return [...(this.editChunks.get(cy * this.cw + cx) ?? [])].map((i) => [i, this.edits.get(i)!]);
  }

  /** Restore terraforming differences from a save (no drawing notification) */
  restoreEdit(i: number, h: number): void {
    const x = i % this.size;
    const y = (i - x) / this.size;
    if (this.dense) this.dense[i] = h;
    else {
      this.heightIdx(x, y);
      this.hchunks.get((y >> CHUNK_SHIFT) * this.cw + (x >> CHUNK_SHIFT))![((y & (CHUNK - 1)) << CHUNK_SHIFT) | (x & (CHUNK - 1))] = h;
    }
    this.noteEdit(x, y, i, h);
  }

  /** Terraform: change the height and also mark neighbouring tiles that affect wall drawing for redrawing */
  setHeight(x: number, y: number, h: number): void {
    const i = this.idx(x, y);
    if (this.dense) this.dense[i] = h;
    else {
      this.heightIdx(x, y); // allocate the chunk
      this.hchunks.get((y >> CHUNK_SHIFT) * this.cw + (x >> CHUNK_SHIFT))![((y & (CHUNK - 1)) << CHUNK_SHIFT) | (x & (CHUNK - 1))] = h;
    }
    this.noteEdit(x, y, i, h);
    this.editVersion++;
    this.touch(x, y);
    this.touch(x - 1, y);
    this.touch(x, y - 1);
  }
}
