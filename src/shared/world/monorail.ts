import type { GameMap } from './gameMap';
import { DX, DY, opposite } from './directions';
import { lineTiles } from './roads';
import { yen } from '../sim/economy/economy';

/**
 * Monorail track (see docs/MONORAIL_DESIGN.md). It lives in its own layer (`map.mono`), above the ground, as a network of its own (see GameMap.node).
 * Unlike the maglev viaduct it may pass over houses and roads: the beam is carried by piers, which need a free tile
 * (no house, road, rail, facility, airport or bridge, and on land). So the beam may cross at most MONO_MAX_GAP tiles in a row that cannot hold a pier.
 *
 * Value of a monorail tile (16 bits): bits 0-3 = connections N,E,S,W (no diagonals), bit 7 = a monorail tile is here.
 */
export const MONO_PRESENT = 0x80;
/** How many levels the beam is above the ground (drawing) */
export const MONO_LIFT = 4;
/** Construction cost of one tile of beam */
export const MONO_COST = 80_000;
/** The most tiles in a row (houses, roads, water...) the beam may pass over without a pier between */
export const MONO_MAX_GAP = 3;
/** The longest line of one drag (tiles) */
export const MONO_MAX_LEN = 60;

export const hasMono = (v: number): boolean => (v & MONO_PRESENT) !== 0;

export type Tile = { x: number; y: number };

export interface MonoIO {
  afford: (cost: number) => boolean;
  pay: (cost: number) => boolean;
  msg: (m: string) => void;
  /** Multiplayer: the company that owns the new tiles. Demolition only works on its own (or unowned) tiles */
  owner?: number;
}

/** Whether a pier can stand on tile i: land, with nothing on the ground (a tile that already carries monorail has its pier) */
export function pierOk(map: GameMap, i: number): boolean {
  if (hasMono(map.mono.get(i))) return true;
  const x = i % map.size;
  const y = Math.floor(i / map.size);
  return map.levelAt(x, y) > 0 && !map.surfaceBuildingAt(i) && !map.road.get(i) && !map.rail.get(i) && !map.air.get(i) && !map.span.get(i);
}

export interface MonoPlan {
  ok: boolean;
  reason?: string;
  /** The tiles of the line (x, y, d = the direction toward the next tile) */
  tiles: { x: number; y: number; d: number }[];
  /** Whether each tile carries a pier */
  piers: boolean[];
}

/** Consider a straight line of monorail from a to b */
export function planMono(map: GameMap, a: Tile, b: Tile): MonoPlan {
  const tiles = lineTiles(a.x, a.y, b.x, b.y);
  const piers = tiles.map(() => false);
  const fail = (reason: string): MonoPlan => ({ ok: false, reason, tiles, piers });
  if (tiles.length < 2) return fail('2タイル以上離してください');
  if (tiles.length > MONO_MAX_LEN + 1) return fail(`長すぎます(最大${MONO_MAX_LEN}タイル)`);
  if (tiles.some((t) => !map.inBounds(t.x, t.y))) return fail('範囲外です');
  let run = 0;
  tiles.forEach((t, i) => {
    piers[i] = pierOk(map, map.idx(t.x, t.y));
    run = piers[i] ? 0 : run + 1;
    if (run > MONO_MAX_GAP) piers[i] = false;
  });
  if (!piers[0] || !piers[tiles.length - 1]) return fail('両端には、橋脚を立てられる空き地が必要です(家・道路・線路・水の上は不可)');
  run = 0;
  for (const p of piers) {
    run = p ? 0 : run + 1;
    if (run > MONO_MAX_GAP) return fail(`橋脚を立てられない所が${MONO_MAX_GAP}タイルより長く続いています(家・道路・線路の上は、${MONO_MAX_GAP}タイルまでしか飛び越せません)`);
  }
  return { ok: true, tiles, piers };
}

/** Lay a line of monorail. Tiles that already carry monorail are joined, not paid for again */
export function layMono(map: GameMap, a: Tile, b: Tile, io: MonoIO): void {
  const plan = planMono(map, a, b);
  if (!plan.ok) return void io.msg(`架設できません: ${plan.reason}`);
  const fresh = plan.tiles.filter((t) => !hasMono(map.mono.get(map.idx(t.x, t.y)))).length;
  const cost = fresh * MONO_COST;
  if (!io.afford(cost) || !io.pay(cost)) return void io.msg(`資金が足りません(モノレールは1タイル ${yen(MONO_COST)}。この線は ${yen(cost)})`);
  plan.tiles.forEach((t, i) => {
    const k = map.idx(t.x, t.y);
    if (!hasMono(map.mono.get(k))) {
      map.mono.set(k, MONO_PRESENT);
      if (io.owner) map.monoOwner.set(k, io.owner);
    }
    if (i + 1 < plan.tiles.length) {
      const n = plan.tiles[i + 1];
      const nk = map.idx(n.x, n.y);
      if (!hasMono(map.mono.get(nk))) {
        map.mono.set(nk, MONO_PRESENT);
        if (io.owner) map.monoOwner.set(nk, io.owner);
      }
      map.mono.set(k, map.mono.get(k) | (1 << t.d));
      map.mono.set(nk, map.mono.get(nk) | (1 << opposite(t.d)));
    }
    map.touch(t.x, t.y);
  });
  map.monoVer++;
  io.msg(`モノレールの線路を架けました(${yen(cost)})`);
}

/** Remove the monorail of one tile (and the links to its neighbours). The caller checks who owns it. Returns whether there was any */
export function removeMonoTile(map: GameMap, x: number, y: number): boolean {
  if (!map.inBounds(x, y)) return false;
  const i = map.idx(x, y);
  if (!hasMono(map.mono.get(i))) return false;
  map.mono.set(i, 0);
  map.monoOwner.set(i, 0);
  map.touch(x, y);
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d];
    const ny = y + DY[d];
    if (!map.inBounds(nx, ny)) continue;
    const ni = map.idx(nx, ny);
    const nv = map.mono.get(ni);
    if (hasMono(nv)) {
      map.mono.set(ni, nv & ~(1 << opposite(d)));
      map.touch(nx, ny);
    }
  }
  map.monoVer++;
  return true;
}

/** Remove the monorail tiles on a straight line (only the company's own, or unowned ones) */
export function removeMonoLine(map: GameMap, a: Tile, b: Tile, io: MonoIO): void {
  let n = 0;
  for (const t of lineTiles(a.x, a.y, b.x, b.y)) {
    if (!map.inBounds(t.x, t.y)) continue;
    const i = map.idx(t.x, t.y);
    if (!hasMono(map.mono.get(i))) continue;
    const own = map.monoOwner.get(i);
    if (io.owner && own && own !== io.owner) continue;
    if (removeMonoTile(map, t.x, t.y)) n++;
  }
  io.msg(n ? `モノレールの線路を${n}タイル撤去しました` : '撤去できるモノレールの線路がありません');
}
