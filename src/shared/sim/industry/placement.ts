import type { GameMap } from '../../world/gameMap';
import { SEA_LEVEL } from '../../world/constants';
import { makeRng } from '../../world/towns';
import type { Town } from '../../world/town';
import {
  AWAY_FROM_TOWN,
  FACTORY_TOWN_MAX,
  FACTORY_TOWN_MIN,
  FIRST_SLOT,
  FOREST_ABOVE_SEA,
  IND_REGION,
  IND_SIZE,
  IND_SPACING,
  MAX_IND_SIZE,
  type IndustryKind,
  MILL_NEAR_MINE,
  PER_REGION,
  PLANT_DIST,
  PORT_SEA_MIN,
  PORT_SEA_RADIUS,
  PORT_SEA_REACH,
  RATE_START,
} from './config';
import type { Industry } from './types';
import { isPortalSubway } from '../../world/subway';
import { bigHeight } from '../../world/bigTerrain';

/** Number of regions along one side of the map */
export const regionsPerSide = (size: number): number => Math.ceil(size / IND_REGION);
export const regionKey = (size: number, rx: number, ry: number): number => ry * regionsPerSide(size) + rx;

/** Slots of ids per region (id = region key * ID_SLOTS + k + 1) */
const ID_SLOTS = 16;

export function newIndustry(id: number, kind: IndustryKind, x: number, y: number): Industry {
  return { id, kind, x, y, rate: RATE_START, price: 1, stock: 0, frac: 0, mProd: 0, mShip: 0, mGot: 0, lastProd: 0, lastShare: 0 };
}

/** Whether the entire footprint can be reserved without displacing anything at the surface. */
export function industrySiteFree(map: GameMap, x: number, y: number, size: number): boolean {
  if (!map.inBounds(x, y) || !map.inBounds(x + size - 1, y + size - 1)) return false;
  for (let ty = y; ty < y + size; ty++) {
    for (let tx = x; tx < x + size; tx++) {
      if (map.heightAt(tx, ty) <= SEA_LEVEL + 1) return false;
      const i = map.idx(tx, ty);
      if (map.road.get(i) || map.surfaceBuildingAt(i) || map.rail.get(i) || map.air.get(i) || map.hasSpan(i) || isPortalSubway(map, i)) return false;
    }
  }
  return true;
}

/** Find a free footprint within 32 tiles, favouring the closest one that still serves the old stops. */
export function nearbyIndustrySite(map: GameMap, ind: Industry, keepsService: (x: number, y: number) => boolean): [number, number] | undefined {
  const size = IND_SIZE[ind.kind];
  let closest: [number, number] | undefined;
  for (let distance = 1; distance <= 32; distance++) {
    for (let dy = -distance; dy <= distance; dy++) {
      const dx = distance - Math.abs(dy);
      const y = ind.y + dy;
      for (const x of dx === 0 ? [ind.x] : [ind.x - dx, ind.x + dx]) {
        if (!industrySiteFree(map, x, y, size)) continue;
        if (keepsService(x, y)) return [x, y];
        closest ??= [x, y];
      }
    }
  }
  return closest;
}

/** The random spots and the best-of-n search of one region, shared by the iron chain and the v3 kinds (each with its own random stream) */
function regionSearch(map: GameMap, rx: number, ry: number, towns: readonly Town[], salt: number) {
  const x0 = rx * IND_REGION;
  const y0 = ry * IND_REGION;
  const w = Math.min(IND_REGION, map.size - x0);
  const h = Math.min(IND_REGION, map.size - y0);
  const edge = 8;
  if (w <= 2 * edge + MAX_IND_SIZE || h <= 2 * edge + MAX_IND_SIZE) return null;
  const rng = makeRng((map.seed ^ Math.imul(rx + 7, 0x27d4eb2d) ^ Math.imul(ry + 13, 0x165667b1) ^ salt) >>> 0);
  const key = regionKey(map.size, rx, ry);
  const mine = towns.filter((t) => t.x >= x0 && t.x < x0 + w && t.y >= y0 && t.y < y0 + h);
  const townDist = (x: number, y: number) => mine.reduce((d, t) => Math.min(d, Math.hypot(t.x - x, t.y - y)), Infinity);
  const clampX = (v: number) => Math.max(x0 + edge, Math.min(x0 + w - edge - MAX_IND_SIZE, Math.round(v)));
  const clampY = (v: number) => Math.max(y0 + edge, Math.min(y0 + h - edge - MAX_IND_SIZE, Math.round(v)));
  const sample = (): [number, number] => [x0 + edge + ((rng() * (w - 2 * edge - MAX_IND_SIZE)) | 0), y0 + edge + ((rng() * (h - 2 * edge - MAX_IND_SIZE)) | 0)];
  /** A random spot within `r` tiles of (cx, cy), kept inside the region (so a search near a town or mine does not waste its tries far away) */
  const around = (cx: number, cy: number, r: number) => (): [number, number] => {
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * r;
    return [clampX(cx + Math.cos(a) * d), clampY(cy + Math.sin(a) * d)];
  };
  /** The best of `tries` random spots that pass `ok`, by `score` (higher is better) */
  /** A generator that yields after each try, so the search can be spread over several ticks */
  const best = function* (
    tries: number,
    ok: (x: number, y: number) => boolean,
    score: (x: number, y: number) => number,
    from: () => [number, number] = sample,
  ): Generator<void, [number, number] | null> {
    let pick: [number, number] | null = null;
    let top = -Infinity;
    for (let n = 0; n < tries; n++) {
      const [x, y] = from();
      const s = ok(x, y) ? score(x, y) : -Infinity;
      if (s > top) {
        top = s;
        pick = [x, y];
      }
      yield;
    }
    return pick;
  };
  return { x0, y0, w, h, edge, rng, key, towns: mine, townDist, sample, around, best };
}

/**
 * Place the iron chain of one region. Deterministic: only the world seed, the region, the terrain and the region's own towns decide it
 * (not the order in which regions were discovered, and not the random numbers of town growth).
 * Mines go on high ground away from towns; the mill goes near a mine; the factory goes near the region's biggest town.
 */
export function placeIndustriesRegion(map: GameMap, rx: number, ry: number, towns: readonly Town[]): Industry[] {
  return drain(placeIndustriesRegionSteps(map, rx, ry, towns));
}

/** Run a step-by-step placement to the end */
export function drain<T>(steps: Generator<void, T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** placeIndustriesRegion a little at a time: it yields after each site it tries (for the server's tick loop) */
export function* placeIndustriesRegionSteps(map: GameMap, rx: number, ry: number, towns: readonly Town[]): Generator<void, Industry[]> {
  const r = regionSearch(map, rx, ry, towns, 0x1d0571e5);
  if (!r) return [];
  const { key, townDist, around, best } = r;
  const placed: [number, number][] = [];
  const out: Industry[] = [];
  let slot = 0;
  const nextId = () => key * ID_SLOTS + ++slot;
  const spaced = (x: number, y: number) => placed.every(([px, py]) => Math.hypot(px - x, py - y) >= IND_SPACING);

  // Mines: high ground near the mountains, away from towns.
  const mines: Industry[] = [];
  for (let k = 0; k < PER_REGION.mine; k++) {
    const p = yield* best(
      160,
      (x, y) => industrySiteFree(map, x, y, IND_SIZE.mine) && townDist(x, y) >= AWAY_FROM_TOWN && spaced(x, y),
      (x, y) => map.heightAt(x + 1, y + 1),
    );
    if (!p) continue;
    const ind = newIndustry(nextId(), 'mine', p[0], p[1]);
    mines.push(ind);
    out.push(ind);
    placed.push(p);
  }
  // The mill: near the first mine (about 70 tiles away), away from towns
  const anchor = mines[0];
  let mill: Industry | null = null;
  for (let k = 0; k < PER_REGION.mill && anchor; k++) {
    const p = yield* best(
      200,
      (x, y) => industrySiteFree(map, x, y, IND_SIZE.mill) && townDist(x, y) >= AWAY_FROM_TOWN && spaced(x, y) && Math.hypot(x - anchor.x, y - anchor.y) <= MILL_NEAR_MINE,
      (x, y) => -Math.abs(Math.hypot(x - anchor.x, y - anchor.y) - 70),
      around(anchor.x, anchor.y, MILL_NEAR_MINE),
    );
    if (!p) continue;
    mill = newIndustry(nextId(), 'mill', p[0], p[1]);
    out.push(mill);
    placed.push(p);
  }
  // The factory: between the biggest town and the mill
  const big = [...r.towns].sort((a, b) => b.pop - a.pop || a.id - b.id)[0];
  for (let k = 0; k < PER_REGION.factory && big; k++) {
    const p = yield* best(
      200,
      (x, y) => {
        const d = Math.hypot(big.x - x, big.y - y);
        return industrySiteFree(map, x, y, IND_SIZE.factory) && d >= FACTORY_TOWN_MIN && d <= FACTORY_TOWN_MAX && townDist(x, y) >= FACTORY_TOWN_MIN && spaced(x, y);
      },
      (x, y) => (mill ? -Math.hypot(mill.x - x, mill.y - y) : 0),
      around(big.x, big.y, FACTORY_TOWN_MAX),
    );
    if (!p) continue;
    out.push(newIndustry(nextId(), 'factory', p[0], p[1]));
    placed.push(p);
  }
  return out;
}

/**
 * Sea for a fishing port: tiles at sea level before the rivers are dug, in a wide enough patch of them (so a lake or a river does not count).
 * A huge map asks the terrain for its height without rivers; a small map has no rivers, so its height is used as it is.
 * It remembers what it has looked at (one region's search looks at the same tiles many times).
 */
export function seaTest(map: GameMap): { low: (x: number, y: number) => boolean; sea: (x: number, y: number) => boolean } {
  const raw = map.chunked ? (x: number, y: number) => bigHeight(x, y, map.seed, undefined, true) : (x: number, y: number) => map.heightAt(x, y);
  const low = new Map<number, boolean>();
  const isLow = (x: number, y: number): boolean => {
    if (!map.inBounds(x, y)) return false;
    const i = map.idx(x, y);
    let v = low.get(i);
    if (v === undefined) low.set(i, (v = raw(x, y) <= SEA_LEVEL));
    return v;
  };
  const wide = new Map<number, boolean>();
  const R = PORT_SEA_RADIUS;
  const sea = (x: number, y: number): boolean => {
    if (!isLow(x, y)) return false;
    const i = map.idx(x, y);
    let v = wide.get(i);
    if (v === undefined) {
      let n = 0;
      for (let dy = -R; dy <= R && n < PORT_SEA_MIN; dy++) for (let dx = -R; dx <= R && n < PORT_SEA_MIN; dx++) if (dx * dx + dy * dy <= R * R && isLow(x + dx, y + dy)) n++;
      wide.set(i, (v = n >= PORT_SEA_MIN));
    }
    return v;
  };
  return { low: isLow, sea };
}

/** Whether a port's site at (x, y) has sea within PORT_SEA_REACH tiles (its own tiles are land, which industrySiteFree checks) */
export function portHasSea(isSea: (x: number, y: number) => boolean, x: number, y: number): boolean {
  const end = IND_SIZE.port - 1 + PORT_SEA_REACH;
  for (let ty = y - PORT_SEA_REACH; ty <= y + end; ty++) for (let tx = x - PORT_SEA_REACH; tx <= x + end; tx++) if (isSea(tx, ty)) return true;
  return false;
}

/**
 * Place the food and wood chains of one region (v3). Deterministic like the iron chain, but with its own random stream,
 * so a new world still gets the iron chain where it was before v3. Each kind has fixed ids (FIRST_SLOT), used or not.
 * It keeps IND_SPACING from `existing` (the region's industries where they actually are: in an old save they may have been moved).
 */
export function placeNewIndustriesRegion(map: GameMap, rx: number, ry: number, towns: readonly Town[], existing: readonly { x: number; y: number }[] = []): Industry[] {
  return drain(placeNewIndustriesRegionSteps(map, rx, ry, towns, existing));
}

/** placeNewIndustriesRegion a little at a time (it yields after each site it tries, and after each row of the coast search) */
export function* placeNewIndustriesRegionSteps(
  map: GameMap,
  rx: number,
  ry: number,
  towns: readonly Town[],
  existing: readonly { x: number; y: number }[] = [],
): Generator<void, Industry[]> {
  const r = regionSearch(map, rx, ry, towns, 0x0f00d5ee);
  if (!r) return [];
  const { key, townDist, around, best } = r;
  const placed: [number, number][] = existing.map((i) => [i.x, i.y]);
  const out: Industry[] = [];
  const spaced = (x: number, y: number) => placed.every(([px, py]) => Math.hypot(px - x, py - y) >= IND_SPACING);
  const add = (kind: IndustryKind, k: number, p: [number, number]): Industry => {
    const ind = newIndustry(key * ID_SLOTS + FIRST_SLOT[kind]! + k, kind, p[0], p[1]);
    out.push(ind);
    placed.push(p);
    return ind;
  };
  const away = (kind: IndustryKind) => (x: number, y: number) => industrySiteFree(map, x, y, IND_SIZE[kind]) && townDist(x, y) >= AWAY_FROM_TOWN && spaced(x, y);
  /** Height range over the site (0: flat) */
  const bumpy = (x: number, y: number, size: number) => {
    let lo = 255;
    let hi = 0;
    for (let ty = y; ty < y + size; ty++)
      for (let tx = x; tx < x + size; tx++) {
        const v = map.heightAt(tx, ty);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    return hi - lo;
  };
  /** A processor about PLANT_DIST tiles from its first supplier, away from towns */
  const plant = function* (kind: IndustryKind, anchor: Industry | undefined): Generator<void, void> {
    for (let k = 0; k < PER_REGION[kind] && anchor; k++) {
      const p = yield* best(
        200,
        (x, y) => away(kind)(x, y) && Math.hypot(x - anchor.x, y - anchor.y) <= MILL_NEAR_MINE,
        (x, y) => -Math.abs(Math.hypot(x - anchor.x, y - anchor.y) - PLANT_DIST),
        around(anchor.x, anchor.y, MILL_NEAR_MINE),
      );
      if (p) add(kind, k, p);
    }
  };

  // Farms: flat, low land away from towns
  const farms: Industry[] = [];
  for (let k = 0; k < PER_REGION.farm; k++) {
    const p = yield* best(160, away('farm'), (x, y) => -bumpy(x, y, IND_SIZE.farm) * 8 - (map.heightAt(x + 1, y + 1) - SEA_LEVEL));
    if (p) farms.push(add('farm', k, p));
  }
  // The fishing port: on the coast of the sea. A region without a coast has none (its food plant works on crops alone)
  let port: Industry | undefined;
  const water = seaTest(map);
  const isSea = water.sea;
  const coast = yield* coastPoints(r, water);
  for (let k = 0; k < PER_REGION.port && coast.length; k++) {
    const p = yield* best(
      160,
      (x, y) => industrySiteFree(map, x, y, IND_SIZE.port) && spaced(x, y) && portHasSea(isSea, x, y),
      (x, y) => -map.heightAt(x, y),
      () => {
        const [cx, cy] = coast[(r.rng() * coast.length) | 0];
        return around(cx, cy, COAST_STEP)();
      },
    );
    if (p) port = add('port', k, p);
  }
  yield* plant('foodplant', farms[0] ?? port);
  // Forests: high ground, but below the mountain tops where the mines are
  const forests: Industry[] = [];
  for (let k = 0; k < PER_REGION.forest; k++) {
    const p = yield* best(160, away('forest'), (x, y) => -Math.abs(map.heightAt(x + 1, y + 1) - SEA_LEVEL - FOREST_ABOVE_SEA));
    if (p) forests.push(add('forest', k, p));
  }
  yield* plant('sawmill', forests[0]);
  return out;
}

/** Spacing of the grid a region's coast is looked for on (tiles) */
const COAST_STEP = 16;

/** Points halfway between sea and land on a grid over the region: where a port search starts */
function* coastPoints(r: NonNullable<ReturnType<typeof regionSearch>>, water: ReturnType<typeof seaTest>): Generator<void, [number, number][]> {
  const out: [number, number][] = [];
  const x1 = r.x0 + r.w - r.edge - MAX_IND_SIZE;
  const y1 = r.y0 + r.h - r.edge - MAX_IND_SIZE;
  const cols = Math.floor((x1 - r.x0 - r.edge) / COAST_STEP) + 1;
  const rows = Math.floor((y1 - r.y0 - r.edge) / COAST_STEP) + 1;
  const seaAt: boolean[] = [];
  const at = (i: number, j: number): [number, number] => [r.x0 + r.edge + i * COAST_STEP, r.y0 + r.edge + j * COAST_STEP];
  // Low ground first (cheap), and the wide-sea test only where it meets land
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) seaAt.push(water.low(...at(i, j)));
    yield;
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      if (!seaAt[j * cols + i]) continue;
      // Halfway to each neighbour that is land: the coast is somewhere between
      const land = [
        [i - 1, j],
        [i + 1, j],
        [i, j - 1],
        [i, j + 1],
      ].filter(([a, b]) => a >= 0 && b >= 0 && a < cols && b < rows && !seaAt[b * cols + a]);
      if (land.length && water.sea(...at(i, j))) for (const [a, b] of land) out.push(at((i + a) / 2, (j + b) / 2));
      if (land.length) yield;
    }
  return out;
}
