import { SEA_LEVEL } from './constants';
import { FACILITY_TILE } from './facilities';
import { DX, DY } from './directions';
import type { GameMap } from './gameMap';
import { canConnect, connect, hasRoad, removeBuilding } from './roads';
import { CONN, opposite } from './directions';
import { roadPlanOf, type PlannedSeg } from './roadPlan';
import { DANCHI_L_VARIANT, DANCHI_S_VARIANT, DANCHI_VARIANT, SPRITE_VARIANTS, fillerAnchorOffset, fillerOf, fillerOf3, makeBuilding, popFactorOf } from './buildings';
import { hospitalGrowth } from './hospital';
import {
  CARGO_NEED,
  DECLINE_DAYS,
  DECLINE_FOOD_SHARE_MUL,
  DECLINE_FOOD_STRETCH,
  DECLINE_PICKS,
  DECLINE_SHARE,
  FOOD_GROWTH,
  LOG_DAYS,
  PAX_NEED,
  POP_PER_LEVEL,
  RISE_DAYS,
  RISE_POP_SHARE,
  SERVED_MIN,
  TIERS,
  TOWN_CENTRE_GAP,
  popMul,
  townRadius,
  townTier,
  type District,
  type Town,
} from './town';
import type { SimBus } from '../sim/events';
import type { DayTownFigures } from '../sim/records';
import { isNumberedTownName, pickTownName } from './townNames';
import { demolishMisfit, notePopMarks, districtAt, districtVariant, noteBuilt, planDistrict, type NewsSink } from './districts';

/** The shares of the three sizes of housing-complex block: small (1x1), medium (2x2), large (3x3) */
const DANCHI_SIZE_SHARE = [0.22, 0.43] as const; // the rest (35%) is large

/** Deterministic random numbers (mulberry32). The state can be saved and restored */
export interface Rng {
  (): number;
  getState(): number;
  setState(s: number): void;
}
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  const f = (() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  f.getState = () => a;
  f.setState = (s) => {
    a = s >>> 0;
  };
  return f;
}

/** Give the towns still named with a number ("街621") a real name; towns that already have a name are left as they are. Returns how many were renamed */
export function renameNumberedTowns(map: GameMap): number {
  const used = new Set(map.towns.map((t) => t.name));
  let n = 0;
  for (const t of map.towns) {
    if (!isNumberedTownName(t.name)) continue;
    used.delete(t.name);
    // The same town always gets the same name, whatever the order
    t.name = pickTownName(makeRng((map.seed ^ Math.imul(t.id + 1, 0x9e3779b1)) >>> 0), used);
    n++;
  }
  return n;
}

/** Whether it is open ground where a building can go (land, no road, no building) */
function isFree(map: GameMap, x: number, y: number): boolean {
  if (!map.inBounds(x, y)) return false;
  const i = map.idx(x, y);
  return map.levelAt(x, y) > 0 && map.road.get(i) === 0 && !map.surfaceBuildingAt(i) && map.rail.get(i) === 0 && map.over.get(i) === 0 && map.air.get(i) === 0;
}

/** Baseline (ticks) for a town to grow by one building. The larger, the slower it grows */
export const GROWTH_BASE_TICKS = 600;
/** Days a building takes to construct (minimum to maximum; random within the range) */
export const BUILD_DAYS_MIN = 2;
export const BUILD_DAYS_MAX = 3;
/** For road tile lookups (so that a town with tens of thousands of road tiles does not turn into a brute-force includes) */
const roadSets = new WeakMap<Town, Set<number>>();
const roadSet = (t: Town): Set<number> => {
  let s = roadSets.get(t);
  if (!s || s.size !== t.roads.length) {
    s = new Set(t.roads);
    roadSets.set(t, s);
  }
  return s;
};

/** The largest tier a town may be born with, by map size (a narrow map cannot fit a capital) */
export const maxTierFor = (size: number): number => (size < 512 ? 1 : size < 2048 ? 2 : size < 8192 ? 3 : 4);

/** Whether enough flat land (land within one level of the centre's height) spreads out as the planned site of a big town */
function roomFor(map: GameMap, x: number, y: number, tier: number): boolean {
  if (tier === 0) return true;
  const rr = Math.min(36, Math.floor(TIERS[tier].radius * 0.6));
  const lv = map.peekLevel(x, y);
  let ok = 0;
  let n = 0;
  for (let dy = -rr; dy <= rr; dy += 3) {
    for (let dx = -rr; dx <= rr; dx += 3) {
      if (dx * dx + dy * dy > rr * rr) continue;
      n++;
      const l = map.peekLevel(x + dx, y + dy);
      if (l > 0 && Math.abs(l - lv) <= (dx * dx + dy * dy < (rr * rr) / 4 ? 0 : 1)) ok++; // near the centre, the same height (roads and houses can only be placed at the same height)
    }
  }
  return ok >= n * 0.7;
}

/** Minimum spacing between towns (80% of the sum of their extents; tighter on narrow maps) */
const spacing = (map: GameMap, a: number, b: number, base: number) => Math.min(Math.max(base, (TIERS[a].radius + TIERS[b].radius) * 0.8), map.size / 3);

/** Pick a tier by weight */
export function pickTier(rng: () => number, maxTier: number): number {
  let total = 0;
  for (let i = 0; i <= maxTier; i++) total += TIERS[i].weight;
  let r = rng() * total;
  for (let i = 0; i <= maxTier; i++) {
    r -= TIERS[i].weight;
    if (r < 0) return i;
  }
  return 0;
}

/** Decide the time of the next growth. bonus: extra growth speed from hospitals, etc. (0.25 means 25% faster) */
export function scheduleNext(town: Town, now: number, rng: () => number, bonus = 0): void {
  const slow = 1 + town.houses / 150;
  const boost = (1 + Math.min(3, town.pax / 40)) * (1 + bonus); // up to 4x faster with transit service. Hospitals make it faster still
  town.nextGrowth = now + Math.round((GROWTH_BASE_TICKS * (0.6 + rng() * 0.8) * slow) / boost);
}

/** Place a town (a crossroads in the middle + a few houses). Returns the Town on success */
/** Called right after a town is born (after the crossroads and a few houses, before the population is grown). Used to place the town hall first */
export type FoundHook = (town: Town) => void;

function foundTown(map: GameMap, x: number, y: number, used: Set<string>, rng: () => number, tier = 0, hook?: FoundHook): Town {
  const town: Town = {
    id: map.towns.length + 1,
    name: pickTownName(rng, used),
    x,
    y,
    pop: 0,
    houses: 0,
    roads: [],
    nextGrowth: 0,
    pax: 0,
    tier,
    everServed: false,
  };
  map.towns.push(town);
  for (let d = 0; d < 4; d++) {
    let cx = x;
    let cy = y;
    for (let i = 0; i < 4; i++) {
      if (!connect(map, cx, cy, d, false)) break;
      cx += DX[d];
      cy += DY[d];
      addRoadTile(map, town, cx, cy);
    }
  }
  addRoadTile(map, town, x, y);
  for (let i = 0; i < 4; i++) tryPlaceHouse(map, town, rng);
  hook?.(town);
  // Grow it all at once up to the tier's minimum population (give up if there is no place left)
  const want = TIERS[tier].min;
  for (let it = 0, stall = 0; town.pop < want && it < Math.min(40000, want) && stall < 600; it++) {
    if (tryPlaceHouse(map, town, rng)) stall = 0;
    else {
      stall++;
      tryExtendRoad(map, town, rng);
    }
  }
  return town;
}

function addRoadTile(map: GameMap, town: Town, x: number, y: number): void {
  const i = map.idx(x, y);
  const set = roadSet(town);
  if (!set.has(i)) {
    set.add(i);
    town.roads.push(i);
  }
}

/** Place a building on open ground next to the town's roads */
export interface PlaceOpts {
  /** Places where building is allowed (e.g. the catchment of an operating stop) */
  filter?: (x: number, y: number) => boolean;
  /** Specify the tier (1-3). If a 2x2 cannot be secured, it becomes 2 */
  level?: number;
  /** Place it as under construction (finishes in 2-3 days). now = the current tick, ticksPerDay = ticks in a day */
  site?: { now: number; ticksPerDay: number };
  /** Build only inside this district, by its rules (redevelopment and the filling of a district) */
  district?: District;
  /** Where the news of a district that starts or finishes goes */
  news?: NewsSink;
}

export function tryPlaceHouse(map: GameMap, town: Town, rng: () => number, opts: PlaceOpts = {}): boolean {
  for (let tries = 0; tries < (opts.filter || opts.district ? 60 : 12) && town.roads.length; tries++) {
    const ri = (rng() * town.roads.length) | 0;
    const idx = town.roads[ri];
    if (map.road.get(idx) === 0) {
      // Demolished roads are dropped from the picking list
      town.roads[ri] = town.roads[town.roads.length - 1];
      town.roads.pop();
      continue;
    }
    const rx = idx % map.size;
    const ry = Math.floor(idx / map.size);
    const d = (rng() * 4) | 0;
    const x = rx + DX[d];
    const y = ry + DY[d];
    if (!isFree(map, x, y) || map.levelAt(x, y) !== map.levelAt(rx, ry) || foreignTile(map, town, x, y)) continue;
    if (opts.filter && !opts.filter(x, y)) continue;
    const dis = districtAt(town, x, y);
    // Tiles the road plan keeps for a road get no building (R-13. Districts keep their own roads)
    if (!dis && roadPlanOf(map, town).tiles.has(map.idx(x, y))) continue;
    if (opts.district && dis !== opts.district) continue;
    const dist = Math.abs(x - town.x) + Math.abs(y - town.y);
    // The bigger the city, the wider its high-rise area at the centre
    const rs = townRadius(town) / 10;
    const T = TIERS[townTier(town)];
    const maxLevel = Math.min(T.maxLevel, dist < 8 * rs ? 3 : dist < 20 * rs ? 2 : 1);
    // Mostly low-rise, with high-rise rarely, near the centre
    const r = rng();
    let level = opts.level ?? Math.min(maxLevel, r < T.l1 ? 1 : r < T.l2 ? 2 : 3);
    // More offices toward the centre, houses toward the outside
    let office = rng() < Math.max(0, T.office - dist / (22 * rs));
    let variant = (rng() * SPRITE_VARIANTS) | 0;
    if (dis && opts.level === undefined) {
      // Inside a district the buildings follow its character: the same big blocks, offices, or small shops
      office = dis.kind === 'office';
      level = dis.kind === 'danchi' ? 3 : dis.kind === 'office' ? (rng() < 0.6 ? 3 : 2) : rng() < 0.8 ? 1 : 2;
      variant = districtVariant(town, dis, (rng() * 1000) | 0);
      if (dis.kind === 'danchi') {
        // A housing complex mixes three sizes of block (each with its own sprites): small 1x1, medium 2x2, large 3x3
        const r2 = rng();
        if (r2 < DANCHI_SIZE_SHARE[0]) ((level = 2), (variant = DANCHI_S_VARIANT));
        else if (r2 < DANCHI_SIZE_SHARE[0] + DANCHI_SIZE_SHARE[1]) ((level = 3), (variant = DANCHI_VARIANT));
        else ((level = 3), (variant = DANCHI_L_VARIANT));
      }
    }
    let ax = x;
    let ay = y;
    // The side of the block: 3 for a large housing-complex block, 2 for any other level-3 building, otherwise 1
    let n = variant === DANCHI_L_VARIANT && level === 3 && !office ? 3 : level === 3 ? 2 : 1;
    const fits = (k: number): { x: number; y: number } | null => {
      // A k x k open site with (x,y) in it: try the k*k placements, starting from a random one
      const start = (rng() * k * k) | 0;
      for (let q = 0; q < k * k; q++) {
        const o = (start + q) % (k * k);
        const bx = x - (o % k); // top-left of the block
        const by = y - Math.floor(o / k);
        let ok = true;
        for (let u = 0; u < k && ok; u++)
          for (let v = 0; v < k && ok; v++) ok = isFree(map, bx + u, by + v) && map.levelAt(bx + u, by + v) === map.levelAt(rx, ry) && !foreignTile(map, town, bx + u, by + v);
        if (ok) return { x: bx + k - 1, y: by + k - 1 };
      }
      return null;
    };
    if (n === 3) {
      const site = fits(3);
      if (site) ((ax = site.x), (ay = site.y));
      else ((n = 2), (variant = DANCHI_VARIANT)); // no room for a large block: try a medium one
    }
    if (n === 2) {
      const site = fits(2);
      if (site) ((ax = site.x), (ay = site.y));
      else if (dis?.kind === 'danchi' && opts.level === undefined)
        ((n = 1), (level = 2), (variant = DANCHI_S_VARIANT)); // a small block always fits
      else ((n = 1), (level = 2));
    }
    const i = map.idx(ax, ay);
    map.building.set(i, makeBuilding(level, variant, office));
    map.owner.set(i, town.id);
    if (n > 1) {
      // The attached tiles lie behind the anchor (the frontmost tile)
      for (let oy = 0; oy < n; oy++) {
        for (let ox = 0; ox < n; ox++) {
          if (ox === 0 && oy === 0) continue;
          const k = map.idx(ax - ox, ay - oy);
          map.building.set(k, n === 3 ? fillerOf3(ox, oy) : fillerOf(ox, oy));
          map.owner.set(k, town.id);
          map.touch(ax - ox, ay - oy);
        }
      }
    }
    town.pop += POP_PER_LEVEL[level] * popFactorOf(map.building.get(i)) * popMul(town);
    town.houses++;
    if (opts.site) {
      map.construction.set(i, 1);
      map.sites.set(i, opts.site.now + Math.round(opts.site.ticksPerDay * (BUILD_DAYS_MIN + rng() * (BUILD_DAYS_MAX - BUILD_DAYS_MIN))));
    }
    map.touch(ax, ay);
    if (dis && dis.state !== 'done') noteBuilt(town, dis, opts.news);
    return true;
  }
  return false;
}

/** Side of a cell of the towns' position index. Bigger than the largest extent plus the centre gap, so the 3x3 cells around a tile hold every town that can reach it */
const TOWN_CELL = 128;
interface TownIndex {
  count: number;
  cells: Map<number, Town[]>;
}
const townIndexes = new WeakMap<GameMap, TownIndex>();
const cellKey = (cx: number, cy: number) => cy * 65536 + cx;

/** The towns' position index (towns listed per cell). Built again at the start of each day close, and when a town is born */
export function townIndex(map: GameMap, rebuild = false): TownIndex {
  let ix = townIndexes.get(map);
  if (!ix || rebuild || ix.count !== map.towns.length) {
    ix = { count: map.towns.length, cells: new Map() };
    for (const t of map.towns) {
      const k = cellKey(Math.floor(t.x / TOWN_CELL), Math.floor(t.y / TOWN_CELL));
      let list = ix.cells.get(k);
      if (!list) ix.cells.set(k, (list = []));
      list.push(t);
    }
    townIndexes.set(map, ix);
  }
  return ix;
}

/**
 * Whether tile (x,y) belongs to another town, so that this town lays no road and puts no building there (R-10).
 * It does if it is within TOWN_CENTRE_GAP of another town's centre, or inside another town's extent and deeper in it (as a share of the extent)
 * than in this town's own (a small town that was born inside a big town's extent can still grow around its own centre)
 */
export function foreignTile(map: GameMap, town: Town, x: number, y: number): boolean {
  const ix = townIndex(map);
  const cx = Math.floor(x / TOWN_CELL);
  const cy = Math.floor(y / TOWN_CELL);
  let own = -1;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const list = ix.cells.get(cellKey(cx + dx, cy + dy));
      if (!list) continue;
      for (const o of list) {
        if (o === town) continue;
        const d = Math.hypot(x - o.x, y - o.y);
        if (d <= TOWN_CENTRE_GAP) return true;
        const r = townRadius(o);
        if (d > r) continue;
        if (own < 0) own = Math.hypot(x - town.x, y - town.y) / townRadius(town);
        if (d / r < own) return true;
      }
    }
  }
  return false;
}

/** The cap on a town's road tiles */
const roadCap = (town: Town): number => TIERS[townTier(town)].roads;
/** Pieces of the plan looked at in one call at most (the rest wait for the next call) */
const PLAN_SCAN = 48;

/** Whether tile (x,y) has a road running along the axis of direction d (a road parallel to a line in that direction) */
const runsAlong = (map: GameMap, x: number, y: number, d: number): boolean => {
  if (!map.inBounds(x, y)) return false;
  const r = map.road.get(map.idx(x, y));
  return (r & (CONN(d) | CONN(opposite(d)))) !== 0;
};

/**
 * How many tiles a straight road from (x,y) in direction d can be laid, up to len (H-towns.md 8 "引き方"):
 * it stays inside the extent, out of the districts and other towns, and stops where canConnect says no (a slope, water, a building,
 * a facility, a viaduct, a station or a switch; a company's track may be crossed where a level crossing is allowed).
 * Running into a company's road, it joins it and stops. join: whether the last tile reached has a road (not a dead end)
 */
interface Reach {
  n: number;
  join: boolean;
  parallel: boolean;
  /** Tiles after the last one that already had a road (the start counts as one) */
  tail: number;
}
function reach(map: GameMap, town: Town, x: number, y: number, d: number, len: number): Reach {
  const R = townRadius(town);
  let n = 0;
  let tail = 0;
  let join = false;
  let parallel = false;
  const side = (d + 1) & 3;
  for (; n < len; n++) {
    const nx = x + DX[d];
    const ny = y + DY[d];
    if ((nx - town.x) * (nx - town.x) + (ny - town.y) * (ny - town.y) > R * R) break;
    if (districtAt(town, nx, ny) || foreignTile(map, town, nx, ny) || !canConnect(map, x, y, d)) break;
    // A road already within two tiles on either side, running the same way: an old road would run alongside
    for (let k = 1; k <= 2 && !parallel; k++)
      for (const s of [-1, 1]) if (runsAlong(map, nx + DX[side] * k * s, ny + DY[side] * k * s, d) && !hasRoad(map, nx, ny)) parallel = true;
    x = nx;
    y = ny;
    join = hasRoad(map, x, y);
    tail = join ? 0 : tail + 1;
    if (join && map.infraOwner.get(map.idx(x, y)) !== 0) {
      n++;
      break; // a company's road: join it and stop
    }
  }
  return { n, join, parallel, tail };
}

/** How many of the reached tiles to lay: a stub shorter than 3 tiles past the last road it crossed is left off, where nothing carries the line on */
const keepOf = (r: Reach, carriedOn: boolean): number => (!carriedOn && r.tail > 0 && r.tail < 3 ? r.n - r.tail : r.n);

/** Lay n tiles of road from (x,y) in direction d (checked with reach first), up to the town's road cap */
function layStraight(map: GameMap, town: Town, x: number, y: number, d: number, n: number): number {
  let built = 0;
  for (let i = 0; i < n && town.roads.length < roadCap(town); i++) {
    if (!connect(map, x, y, d, false)) break;
    x += DX[d];
    y += DY[d];
    addRoadTile(map, town, x, y);
    built++;
  }
  return built;
}

/** Whether a piece already has a road over its whole length */
function laidAlready(map: GameMap, s: PlannedSeg): boolean {
  for (let i = 0; i < s.len; i++) if (!(map.road.get(map.idx(s.x + DX[s.d] * i, s.y + DY[s.d] * i)) & CONN(s.d))) return false;
  return true;
}

/**
 * Lay one piece of the plan: from its first tile, or a tile next to it where the line before was moved over (a main street moved over a tile).
 * A main street that cannot get through tries the line a tile to either side. Pieces that would end in a dead end shorter than 3 tiles,
 * or would run alongside an old road, are not laid. Returns whether road was laid
 */
function layPiece(map: GameMap, town: Town, s: PlannedSeg): boolean {
  const side = (s.d + 1) & 3;
  // Where the piece can start: its own first tile, a tile to either side, or a tile back or forward along the line
  const starts: [number, number, number][] = [
    [s.x, s.y, s.len],
    [s.x + DX[side], s.y + DY[side], s.len],
    [s.x - DX[side], s.y - DY[side], s.len],
    [s.x - DX[s.d], s.y - DY[s.d], s.len + 1],
    [s.x + DX[s.d], s.y + DY[s.d], s.len - 1],
  ];
  const at = starts.find(([x, y, len]) => len > 0 && map.inBounds(x, y) && hasRoad(map, x, y));
  if (!at) return false;
  const [x, y, len] = at;
  const ok = (r: Reach) => !r.parallel && r.n > 0 && (r.n === len || r.n >= 3 || r.join);
  const r = reach(map, town, x, y, s.d, len);
  if (ok(r) && r.n === len) return layStraight(map, town, x, y, s.d, keepOf(r, !s.last)) > 0;
  if (s.rank === 0) {
    // A main street blocked on the way: try the line a tile over (a short step aside, then on)
    for (const k of [1, 3]) {
      const e = (s.d + k) & 3;
      if (!canConnect(map, x, y, e) || hasRoad(map, x + DX[e], y + DY[e])) continue;
      const bx = x + DX[e];
      const by = y + DY[e];
      if (districtAt(town, bx, by) || foreignTile(map, town, bx, by)) continue;
      const r2 = reach(map, town, bx, by, s.d, len);
      if (!ok(r2) || r2.n <= r.n) continue;
      if (layStraight(map, town, x, y, e, 1) === 0) return false;
      layStraight(map, town, bx, by, s.d, keepOf(r2, !s.last && r2.n === len));
      return true;
    }
  }
  return ok(r) ? layStraight(map, town, x, y, s.d, keepOf(r, false)) > 0 : false;
}

/**
 * Lay the next piece of the town's road plan (R-13): main streets first, then the rest, each from the centre out.
 * Returns whether road was laid. It carries on from where the last call stopped
 */
export function tryPlanRoad(map: GameMap, town: Town): boolean {
  if (town.roads.length >= roadCap(town)) return false;
  const p = roadPlanOf(map, town);
  for (let seen = 0; seen < PLAN_SCAN; seen++) {
    if (p.cursor >= p.segs.length) {
      // The end of a pass: go over the pieces left behind again only if this pass laid something (they may reach now)
      if (!p.laidInPass) return false;
      p.cursor = 0;
      p.laidInPass = false;
    }
    const i = p.cursor++;
    if (p.done[i]) continue;
    const s = p.segs[i];
    if (laidAlready(map, s)) {
      p.done[i] = 1;
      continue;
    }
    if (layPiece(map, town, s)) {
      p.done[i] = 1;
      p.laidInPass = true;
      return true;
    }
  }
  return false;
}

/**
 * When the plan has nothing more to lay (it ran into water, slopes or buildings): a side road from an existing road tile, by the same rules
 * (inside the extent, not alongside an old road, no dead end shorter than 3 tiles)
 */
function tryExtendRoad(map: GameMap, town: Town, rng: () => number): boolean {
  if (town.roads.length >= roadCap(town)) return false;
  if (tryPlanRoad(map, town)) return true;
  for (let tries = 0; tries < 12 && town.roads.length; tries++) {
    const idx = town.roads[(rng() * town.roads.length) | 0];
    const road = map.road.get(idx);
    if (road === 0) continue;
    const d = (rng() * 4) | 0;
    if (road & (1 << d)) continue;
    const len = 3 + ((rng() * 5) | 0);
    const x = idx % map.size;
    const y = Math.floor(idx / map.size);
    const r = reach(map, town, x, y, d, len);
    if (r.parallel || r.n === 0 || (r.n < 3 && !r.join)) continue;
    if (layStraight(map, town, x, y, d, keepOf(r, false)) > 0) return true;
  }
  return false;
}

/**
 * Lay up to len road tiles from (x,y) in direction d. Stops if the end is not open ground (running into another road is allowed: connect and finish),
 * or if inside is given and the next tile lies outside it. Returns how many tiles were laid.
 */
function laySegment(map: GameMap, town: Town, x: number, y: number, d: number, len: number, inside?: (x: number, y: number) => boolean): number {
  let built = 0;
  for (let i = 0; i < len; i++) {
    const nx = x + DX[d];
    const ny = y + DY[d];
    if (inside && !inside(nx, ny)) break;
    if (foreignTile(map, town, nx, ny)) break;
    if (!canConnect(map, x, y, d)) break;
    const hit = hasRoad(map, nx, ny);
    connect(map, x, y, d, false);
    x = nx;
    y = ny;
    built++;
    if (!hit) addRoadTile(map, town, x, y);
    else break;
  }
  return built;
}

/**
 * The roads of a district take the district's shape: the office district gets a grid (a street every 4 tiles, running across the whole district),
 * a housing complex gets short dead-end lanes every 6 tiles, and a shopping street gets one long street through the middle. Returns whether a road was laid.
 */
export function extendDistrictRoad(map: GameMap, town: Town, d: District, rng: () => number): boolean {
  if (town.roads.length >= TIERS[townTier(town)].roads) return false;
  const inside = (x: number, y: number) => x >= d.x0 && x <= d.x1 && y >= d.y0 && y <= d.y1;
  const cy = (d.y0 + d.y1) >> 1;
  for (let tries = 0; tries < 40 && town.roads.length; tries++) {
    const idx = town.roads[(rng() * town.roads.length) | 0];
    const x = idx % map.size;
    const y = Math.floor(idx / map.size);
    if (!inside(x, y)) continue;
    const road = map.road.get(idx);
    if (road === 0) continue;
    const dir = (rng() * 4) | 0;
    if (road & (1 << dir)) continue;
    const vertical = dir === 0 || dir === 2;
    let len: number;
    if (d.kind === 'office') {
      if ((vertical ? x - d.x0 : y - d.y0) % 4 !== 0) continue;
      len = 14;
    } else if (d.kind === 'danchi') {
      if ((vertical ? x - d.x0 : y - d.y0) % 6 !== 0) continue;
      len = 3 + ((rng() * 3) | 0);
    } else {
      if (vertical || y !== cy) continue;
      len = 10;
    }
    if (laySegment(map, town, x, y, dir, len, inside) > 0) return true;
  }
  return false;
}

/**
 * Districts: now and then the town plans a new one, and the district being redeveloped gets one more step (an old building that does not fit is
 * pulled down and a new one goes up, under construction). Also reports the population marks the town passes.
 */
function developDistricts(map: GameMap, town: Town, rng: () => number, site: PlaceOpts['site'], news?: NewsSink): void {
  town.districts ??= [];
  if (rng() < 0.15) planDistrict(map, town, rng, news);
  const active = town.districts.find((d) => d.state !== 'done');
  // Rebuilding may push a town a little past its tier's population limit (a big block holds more people than the houses it replaces)
  if (active && town.pop < TIERS[townTier(town)].max * 1.05 && rng() < 0.6) {
    // Roads first (a district takes its shape from them), then the rebuilding
    if (rng() < 0.3) extendDistrictRoad(map, town, active, rng);
    // Build first, then pull down one old building that the new one makes up for (so rebuilding never shrinks the town)
    const before = town.pop;
    if (tryPlaceHouse(map, town, rng, { district: active, site, news })) demolishMisfit(map, town, active, rng, town.pop - before);
  }
  notePopMarks(town, news);
}

/**
 * Grow a town by one step. food: how well food reaches the town (0..1, townSupply), which makes it grow faster.
 * A declining town builds nothing (only its next growth time is set again)
 */
/**
 * Lumber delivered to a town (H-towns.md 12): use takes one house's worth from the town's stock (industries' consumeWood),
 * rng is the lumber's own random stream (woodRng), so that a world without lumber grows just as before
 */
export interface WoodSupply {
  use(town: Town): boolean;
  rng: () => number;
}

export function growTown(map: GameMap, town: Town, now: number, rng: () => number, ticksPerDay = 0, news?: NewsSink, food = 0, wood?: WoodSupply): void {
  if (!isDeclining(town)) {
    // Once the tier's limit is reached it does not grow any more (a village stays a village, a city stays a city). If ticksPerDay is passed, buildings start under construction
    const site = ticksPerDay ? { now, ticksPerDay } : undefined;
    const T = TIERS[townTier(town)];
    const before = town.pop;
    if (town.pop < T.max) {
      if (!tryPlaceHouse(map, town, rng, { site, news })) tryExtendRoad(map, town, rng);
      // With lumber in stock, one more house goes up
      else if (wood && town.pop < T.max && wood.use(town)) tryPlaceHouse(map, town, wood.rng, { site, news });
    }
    developDistricts(map, town, rng, site, news);
    madeUp(town, town.pop - before);
  }
  scheduleNext(town, now, rng, hospitalGrowth(map, town).bonus + FOOD_GROWTH * food);
}

/** The town built again and gained `gain` people: that much of the people lost to a company's demolition is made up (H-towns.md 6) */
export function madeUp(town: Town, gain: number): void {
  if (!town.razed || gain <= 0) return;
  town.razed = Math.max(0, town.razed - gain);
  if (town.razed <= 0) delete town.razed;
}

/** Place the initial towns. The count is proportional to the area (at least 2) */
export function placeTowns(map: GameMap, rng: () => number, hook?: FoundHook): void {
  const count = Math.max(2, Math.round((map.size * map.size) / 150000));
  const minDist = Math.max(24, map.size / 24);
  const used = new Set<string>();
  const maxTier = maxTierFor(map.size);
  for (let n = 0; n < count; n++) {
    const tier = pickTier(rng, maxTier);
    const edge = Math.min(Math.max(8, Math.floor(TIERS[tier].radius * 0.6)), Math.floor(map.size / 6));
    for (let attempt = 0; attempt < 4000; attempt++) {
      const x = edge + ((rng() * (map.size - 2 * edge)) | 0);
      const y = edge + ((rng() * (map.size - 2 * edge)) | 0);
      const h = map.heightAt(x, y);
      if (h <= SEA_LEVEL + 2 || h > SEA_LEVEL + 40) continue;
      if (map.towns.some((t) => Math.hypot(t.x - x, t.y - y) < spacing(map, townTier(t), tier, minDist))) continue;
      // The surrounding 7x7 is land of the same height (flat ground)
      const lv = map.levelAt(x, y);
      let flat = true;
      for (let dy = -3; dy <= 3 && flat; dy++) for (let dx = -3; dx <= 3; dx++) if (map.levelAt(x + dx, y + dy) !== lv) flat = false;
      if (!flat || !roomFor(map, x, y, tier)) continue;
      const town = foundTown(map, x, y, used, rng, tier, hook);
      scheduleNext(town, 0, rng);
      break;
    }
  }
}

/** On a huge map, towns are born deterministically (when approached) per region of this side length */
export const TOWN_REGION = 1024;

/** Place the towns of region (rx,ry). The same seed always gives the same towns (independent of the order regions are discovered) */
export function placeTownsRegion(map: GameMap, rx: number, ry: number, hook?: FoundHook): number {
  const steps = townsRegionSteps(map, rx, ry, hook);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** The work of placeTownsRegion in pieces: it stops after each town, so a server can answer players in between. The towns are the same however it is paced */
export function* townsRegionSteps(map: GameMap, rx: number, ry: number, hook?: FoundHook): Generator<void, number> {
  const x0 = rx * TOWN_REGION;
  const y0 = ry * TOWN_REGION;
  const w = Math.min(TOWN_REGION, map.size - x0);
  const h = Math.min(TOWN_REGION, map.size - y0);
  if (w <= 16 || h <= 16) return 0;
  const rng = makeRng((map.seed ^ Math.imul(rx + 1, 0x9e3779b1) ^ Math.imul(ry + 1, 0x85ebca6b)) >>> 0);
  const count = Math.max(1, Math.round((w * h) / 150000));
  const used = new Set(map.towns.map((t) => t.name));
  const minDist = 40;
  const mine: Town[] = [];
  for (let n = 0; n < count; n++) {
    const tier = pickTier(rng, 4);
    // Place big towns away from the region's edge (so they do not overlap towns of the neighbouring region)
    const edge = Math.max(8, Math.floor(TIERS[tier].radius * 0.6));
    if (w <= 2 * edge + 16 || h <= 2 * edge + 16) continue;
    for (let attempt = 0; attempt < 400; attempt++) {
      const x = x0 + edge + ((rng() * (w - 2 * edge)) | 0);
      const y = y0 + edge + ((rng() * (h - 2 * edge)) | 0);
      const hh = map.peekHeight(x, y);
      if (hh <= SEA_LEVEL + 2 || hh > SEA_LEVEL + 40) continue;
      if (mine.some((t) => Math.hypot(t.x - x, t.y - y) < Math.max(minDist, (TIERS[townTier(t)].radius + TIERS[tier].radius) * 0.8))) continue;
      const lv = map.peekLevel(x, y);
      let flat = true;
      for (let dy = -3; dy <= 3 && flat; dy++) for (let dx = -3; dx <= 3; dx++) if (map.peekLevel(x + dx, y + dy) !== lv) flat = false;
      if (!flat || !roomFor(map, x, y, tier)) continue;
      const town = foundTown(map, x, y, used, rng, tier, hook);
      scheduleNext(town, 0, rng);
      mine.push(town);
      break;
    }
    yield;
  }
  return mine.length;
}

/**
 * Raise a town by one tier (R-10; the conditions are decided in the day close, H2).
 * The multiplier is held at the old value and then moved to the new tier's over RISE_DAYS (advanceTownRise), so the population does not jump.
 * Returns false when the town is already at the top tier
 */
export function raiseTownTier(town: Town, day: number, bus: SimBus, news?: NewsSink): boolean {
  const from = townTier(town);
  if (from >= TIERS.length - 1) return false;
  const fromMul = popMul(town);
  const fromRadius = townRadius(town);
  town.tier = from + 1;
  town.mul = fromMul; // without this, popMul would return the new tier's value at once and the population would no longer match the buildings
  town.rise = { day, fromMul, fromRadius };
  town.floor = Math.min(TIERS[from + 1].min, town.pop);
  bus.emit('townTierUp', { townId: town.id, from, to: from + 1, day });
  news?.({ kind: 'tier', town: town.name, townId: town.id, x: town.x, y: town.y, n: from + 1 });
  return true;
}

/**
 * Move a rising town's multiplier one day further toward its tier's value (R-09).
 * The population is scaled by the same ratio, so it still matches the sum over its buildings. At the end, mul and rise are removed
 */
export function advanceTownRise(town: Town, day: number): void {
  const r = town.rise;
  if (!r) return;
  const p = Math.min(1, Math.max(0, (day - r.day) / RISE_DAYS));
  const target = TIERS[townTier(town)].mul;
  const m = r.fromMul + (target - r.fromMul) * p;
  const cur = popMul(town);
  if (cur > 0) town.pop *= m / cur;
  town.mul = m;
  r.p = p;
  if (p >= 1) {
    delete town.mul;
    delete town.rise;
  }
}

/**
 * Whether the town is declining (R-11): DECLINE_DAYS days in a row without service, stretched by up to half as long while food reaches it
 * (declineDays). Decided once at the day close, when the count and the food supply change, and kept in decline.on, so every reader
 * (growth, tier rises, the screen, goals) sees the same answer all day
 */
export function isDeclining(town: Town): boolean {
  return town.decline?.on === true;
}

/** Days in a row without service after which a town declines, for a food supply of `food` (0..1) */
export const declineDays = (food: number): number => DECLINE_DAYS * (1 + DECLINE_FOOD_STRETCH * food);

/**
 * The companies that carried riders at the town within the last `days` days up to `today` (the last closed day), smallest id first (00-interfaces 5.2)
 */
export function servedBy(map: GameMap, townId: number, today: number, days = LOG_DAYS): number[] {
  const last = map.towns[townId - 1]?.lastServed;
  if (!last) return [];
  const out: number[] = [];
  for (const [id, d] of Object.entries(last)) if (d > today - days) out.push(Number(id));
  return out.sort((a, b) => a - b);
}

/**
 * The town a tile belongs to (0: none) apart from stops, which the caller checks first (00-interfaces 5.2): a building's town, else the town
 * whose extent holds the tile with the nearest centre
 */
export function townOfTile(map: GameMap, x: number, y: number): number {
  if (!map.inBounds(x, y)) return 0;
  const own = map.owner.get(map.idx(x, y));
  if (own) return own;
  const cells = townIndex(map).cells;
  const cx = Math.floor(x / TOWN_CELL);
  const cy = Math.floor(y / TOWN_CELL);
  let best = 0;
  let bestD = Infinity;
  for (let j = cy - 1; j <= cy + 1; j++)
    for (let i = cx - 1; i <= cx + 1; i++)
      for (const t of cells.get(cellKey(i, j)) ?? []) {
        const d = Math.hypot(x - t.x, y - t.y);
        if (d <= townRadius(t) && (d < bestD || (d === bestD && t.id < best))) ((best = t.id), (bestD = d));
      }
  return best;
}

/**
 * Step 1 of the towns' day: move the day's riders and cargo into the 30-day record, and the companies that carried riders today into lastServed.
 * The first riders ever make the town served (townFirstService, once per town). Returns the day's riders and cargo units
 */
function closeTownRecords(t: Town, day: number, bus: SimBus): number {
  const served = (t.dayPax ?? 0) + (t.dayCargo ?? 0);
  if (t.dayBy?.length) {
    const last = (t.lastServed ??= {});
    for (const id of t.dayBy) last[id] = day;
  }
  if (!t.everServed && (t.dayPax ?? 0) > 0) {
    t.everServed = true;
    bus.emit('townFirstService', { townId: t.id, companyId: t.dayBy?.[0] ?? 0, day });
  }
  delete t.dayBy;
  const log = (t.log ??= { pax: [], cargo: [] });
  log.pax.push(t.dayPax ?? 0);
  log.cargo.push(t.dayCargo ?? 0);
  if (log.pax.length > LOG_DAYS) log.pax.splice(0, log.pax.length - LOG_DAYS);
  if (log.cargo.length > LOG_DAYS) log.cargo.splice(0, log.cargo.length - LOG_DAYS);
  t.dayPax = 0;
  t.dayCargo = 0;
  return served;
}

const regionKey = (t: Town) => Math.floor(t.y / TOWN_REGION) * 65536 + Math.floor(t.x / TOWN_REGION);

/**
 * How far a town is past the conditions to rise one tier (R-10): the smaller of its riders and cargo against what its tier needs.
 * 0 if it is not a candidate (declining, top tier, population short of RISE_POP_SHARE of the limit, fewer than 30 days of records, too few riders or cargo).
 * Whether another capital stands in the region is checked by the caller
 */
export function riseScore(t: Town): number {
  const tier = townTier(t);
  if (tier >= TIERS.length - 1 || isDeclining(t)) return 0;
  if (t.pop < TIERS[tier].max * RISE_POP_SHARE) return 0;
  const log = t.log;
  if (!log || log.pax.length < LOG_DAYS) return 0;
  const pax = log.pax.reduce((a, b) => a + b, 0) / log.pax.length / PAX_NEED[tier];
  if (pax < 1) return 0;
  if (tier === 0) return pax;
  const cargo = log.cargo.reduce((a, b) => a + b, 0) / CARGO_NEED[tier];
  return cargo < 1 ? 0 : Math.min(pax, cargo);
}

/** Step 2 of the towns' day: in each region at most one town rises a tier, the one furthest past the conditions (then the smallest id) */
function riseTowns(towns: Town[], day: number, bus: SimBus, news?: NewsSink): void {
  const capitals = new Set<number>();
  for (const t of towns) if (townTier(t) === TIERS.length - 1) capitals.add(regionKey(t));
  const best = new Map<number, { t: Town; score: number }>();
  for (const t of towns) {
    const score = riseScore(t);
    if (score <= 0) continue;
    const k = regionKey(t);
    if (townTier(t) === TIERS.length - 2 && capitals.has(k)) continue; // one capital per region
    const b = best.get(k);
    if (!b || score > b.score) best.set(k, { t, score }); // towns are in id order, so a tie keeps the smaller id
  }
  for (const { t } of best.values()) raiseTownTier(t, day, bus, news);
}

/** What the screen shows of a town, to tell whether the town list has to be sent again (H-towns.md 10) */
const shownAs = (t: Town): string => `${t.name}|${t.tier}|${t.mul}|${t.rise?.p}|${t.floor}|${isDeclining(t)}`;
const lastShown = new WeakMap<Town, string>();

/** What the towns' day close needs from the simulation (kept structural so this file does not import Simulation) */
export interface TownsDayHost {
  readonly map: GameMap;
  readonly bus: SimBus;
  /** Raised when something the screen shows of any town changed (the server sends the town list again) */
  townsVer: number;
  /** The companies connected at some time today (absent: none) */
  readonly onlineToday?: ReadonlySet<number>;
  /** Whether a company is protected today (last login within PROTECT_DAYS; absent: nobody is) */
  isProtected?(id: number): boolean;
  /** How well food reaches a town (0..1; absent: 0) */
  townSupply?(townId: number, k: 'food'): number;
  /** For each town, the companies with a route that stops there (absent: none) */
  routeTowns?(): ReadonlyMap<number, ReadonlySet<number>>;
  /** Every stop's catchment as [x, y, reach] squares (absent: no stops) */
  stopCatch?(): Iterable<readonly [number, number, number]>;
  /** Where the towns' news goes (R-12; absent: nowhere) */
  readonly pushNews?: NewsSink;
}

/**
 * Step 4 of the towns' day for one town (R-11): count the day as served, not counted (only protected companies that did not connect carried here),
 * or not served, and decide whether the town declines. Returns whether it declines
 */
function judgeDecline(sim: TownsDayHost, t: Town, day: number, served: number, food: number, routeTowns: ReadonlyMap<number, ReadonlySet<number>> | undefined): boolean {
  const dc = (t.decline ??= { streak: 0, budget: 0, noticed: false });
  if (served >= SERVED_MIN[townTier(t)]) {
    dc.streak = 0;
    dc.noticed = false;
  } else {
    // Every company that ever carried here is looked at (not only the last 30 game days: a logged-out company is protected for 14 real days),
    // as long as one of its routes still stops in the town. A town that lost every stop has nobody to protect it
    const at = routeTowns?.get(t.id);
    const away = servedBy(sim.map, t.id, day, Infinity).some((id) => !!at?.has(id) && !sim.onlineToday?.has(id) && sim.isProtected?.(id));
    if (!away && t.everServed) dc.streak++;
  }
  const on = dc.streak >= declineDays(food);
  if (on) {
    // The news of the start of the decline, once until the town is served again
    if (!dc.noticed) sim.pushNews?.({ kind: 'decline', town: t.name, townId: t.id, x: t.x, y: t.y });
    dc.noticed = true;
    dc.on = true;
  } else {
    delete dc.on;
    dc.budget = 0;
  }
  return on;
}

/** Whether a tile lies in a stop's catchment (squares of [x, y, reach]) */
const caught = (catchs: readonly (readonly [number, number, number])[], x: number, y: number): boolean =>
  catchs.some(([cx, cy, r]) => Math.abs(x - cx) <= r && Math.abs(y - cy) <= r);

/**
 * Step 4: a declining town loses people (R-11). The budget grows by DECLINE_SHARE of the population a day (half while food reaches it);
 * of DECLINE_PICKS tiles picked by the roads, the building farthest from the centre, outside every stop's catchment and within the budget,
 * is pulled down (one a day at most). The town never goes below its floor (people lost to a company's demolition are left out)
 */
function shrinkTown(map: GameMap, t: Town, rng: () => number, food: number, catchs: readonly (readonly [number, number, number])[]): void {
  const dc = t.decline!;
  dc.budget += t.pop * DECLINE_SHARE * (food > 0 ? DECLINE_FOOD_SHARE_MUL : 1);
  const floor = t.floor ?? TIERS[townTier(t)].min;
  const near = catchs.filter(([x, y, r]) => Math.abs(x - t.x) <= townRadius(t) + r + 2 && Math.abs(y - t.y) <= townRadius(t) + r + 2);
  let best: { x: number; y: number; d: number } | undefined;
  for (let k = 0; k < DECLINE_PICKS && t.roads.length; k++) {
    const idx = t.roads[(rng() * t.roads.length) | 0];
    const dir = (rng() * 4) | 0;
    let x = (idx % map.size) + DX[dir];
    let y = Math.floor(idx / map.size) + DY[dir];
    if (!map.inBounds(x, y)) continue;
    let b = map.building.get(map.idx(x, y));
    if (!b || b === FACILITY_TILE || map.owner.get(map.idx(x, y)) !== t.id) continue;
    if ((b & 3) === 0) {
      const [ax, ay] = fillerAnchorOffset(b);
      ((x += ax), (y += ay));
      if (!map.inBounds(x, y)) continue;
      b = map.building.get(map.idx(x, y));
      if ((b & 3) === 0) continue;
    }
    const pop = POP_PER_LEVEL[b & 3] * popFactorOf(b) * popMul(t);
    if (pop > dc.budget || t.pop + (t.razed ?? 0) - pop < floor || caught(near, x, y)) continue;
    const d = (x - t.x) ** 2 + (y - t.y) ** 2;
    if (!best || d > best.d) best = { x, y, d };
  }
  if (!best) return; // nothing fits: the budget is carried over to the next day
  const r = removeBuilding(map, best.x, best.y);
  if (r) dc.budget = Math.max(0, dc.budget - r.pop);
}

/**
 * Step 7 of the day close: the towns' day (H-towns.md 3). `day` is the day being closed.
 * Returns one row per town for DayClose.towns (TOWN_DAY)
 */
export function townsDayClose(sim: TownsDayHost, day: number): DayTownFigures[] {
  const towns = sim.map.towns;
  townIndex(sim.map, true);
  // 1. The day's records
  const served = towns.map((t) => closeTownRecords(t, day, sim.bus));
  // 2. Tier rises
  riseTowns(towns, day, sim.bus, sim.pushNews);
  // 3. Multiplier and extent of rising towns. A town the multiplier takes past a population mark gets its news now, not at its next growth
  for (const t of towns)
    if (t.rise) {
      advanceTownRise(t, day);
      notePopMarks(t, sim.pushNews);
    }
  // 4. Decline. The stops' catchments are gathered only when a town declines
  const rng = makeRng((sim.map.seed ^ Math.imul(day + 1, 0x85ebca6b)) >>> 0);
  let catchs: (readonly [number, number, number])[] | undefined;
  let routeTowns: ReadonlyMap<number, ReadonlySet<number>> | undefined;
  towns.forEach((t, i) => {
    const food = sim.townSupply?.(t.id, 'food') ?? 0;
    if (!judgeDecline(sim, t, day, served[i], food, (routeTowns ??= sim.routeTowns?.() ?? new Map()))) return;
    catchs ??= [...(sim.stopCatch?.() ?? [])];
    shrinkTown(sim.map, t, rng, food, catchs);
  });
  // 5. Redevelopment (H7) / 6. Road repair (H6)
  let changed = false;
  for (const t of towns) {
    const s = shownAs(t);
    if (lastShown.get(t) !== s) {
      lastShown.set(t, s);
      changed = true;
    }
  }
  if (changed) sim.townsVer++;
  // 7. The rows for DayClose.towns
  return towns.map((t) => ({ townId: t.id, pop: Math.round(t.pop), tier: townTier(t) }));
}
