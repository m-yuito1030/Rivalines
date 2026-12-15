import type { GameMap } from '../../world/gameMap';
import { SEA_LEVEL } from '../../world/constants';
import { makeRng } from '../../world/towns';
import type { Town } from '../../world/town';
import {
  AWAY_FROM_TOWN,
  FACTORY_TOWN_MAX,
  FACTORY_TOWN_MIN,
  IND_REGION,
  IND_SIZE,
  IND_SPACING,
  MAX_IND_SIZE,
  type IndustryKind,
  MILL_NEAR_MINE,
  PER_REGION,
  RATE_START,
} from './config';
import type { Industry } from './types';
import { isPortalSubway } from '../../world/subway';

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
      if (map.road.get(i) || map.surfaceBuildingAt(i) || map.rail.get(i) || map.air.get(i) || map.span.get(i) || isPortalSubway(map, i)) return false;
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

/**
 * Place the industries of one region. Deterministic: only the world seed, the region, the terrain and the region's own towns decide it
 * (not the order in which regions were discovered, and not the random numbers of town growth).
 * Mines go on high ground away from towns; the mill goes near a mine; the factory goes near the region's biggest town.
 */
export function placeIndustriesRegion(map: GameMap, rx: number, ry: number, towns: readonly Town[]): Industry[] {
  const x0 = rx * IND_REGION;
  const y0 = ry * IND_REGION;
  const w = Math.min(IND_REGION, map.size - x0);
  const h = Math.min(IND_REGION, map.size - y0);
  const edge = 8;
  if (w <= 2 * edge + MAX_IND_SIZE || h <= 2 * edge + MAX_IND_SIZE) return [];
  const rng = makeRng((map.seed ^ Math.imul(rx + 7, 0x27d4eb2d) ^ Math.imul(ry + 13, 0x165667b1) ^ 0x1d0571e5) >>> 0);
  const key = regionKey(map.size, rx, ry);
  const mine = towns.filter((t) => t.x >= x0 && t.x < x0 + w && t.y >= y0 && t.y < y0 + h);
  const placed: [number, number][] = [];
  const out: Industry[] = [];
  let slot = 0;
  const nextId = () => key * ID_SLOTS + ++slot;

  const townDist = (x: number, y: number) => mine.reduce((d, t) => Math.min(d, Math.hypot(t.x - x, t.y - y)), Infinity);
  const spaced = (x: number, y: number) => placed.every(([px, py]) => Math.hypot(px - x, py - y) >= IND_SPACING);
  const sample = (): [number, number] => [x0 + edge + ((rng() * (w - 2 * edge - MAX_IND_SIZE)) | 0), y0 + edge + ((rng() * (h - 2 * edge - MAX_IND_SIZE)) | 0)];
  /** A random spot within `r` tiles of (cx, cy), kept inside the region (so a search near a town or mine does not waste its tries far away) */
  const around = (cx: number, cy: number, r: number) => (): [number, number] => {
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * r;
    const clampX = (v: number) => Math.max(x0 + edge, Math.min(x0 + w - edge - MAX_IND_SIZE, Math.round(v)));
    const clampY = (v: number) => Math.max(y0 + edge, Math.min(y0 + h - edge - MAX_IND_SIZE, Math.round(v)));
    return [clampX(cx + Math.cos(a) * d), clampY(cy + Math.sin(a) * d)];
  };
  /** The best of `tries` random spots that pass `ok`, by `score` (higher is better) */
  const best = (tries: number, ok: (x: number, y: number) => boolean, score: (x: number, y: number) => number, from: () => [number, number] = sample): [number, number] | null => {
    let pick: [number, number] | null = null;
    let top = -Infinity;
    for (let n = 0; n < tries; n++) {
      const [x, y] = from();
      if (!ok(x, y)) continue;
      const s = score(x, y);
      if (s > top) {
        top = s;
        pick = [x, y];
      }
    }
    return pick;
  };

  // Mines: high ground near the mountains, away from towns.
  const mines: Industry[] = [];
  for (let k = 0; k < PER_REGION.mine; k++) {
    const p = best(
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
    const p = best(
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
  const big = [...mine].sort((a, b) => b.pop - a.pop || a.id - b.id)[0];
  for (let k = 0; k < PER_REGION.factory && big; k++) {
    const p = best(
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
