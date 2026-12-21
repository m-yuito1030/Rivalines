import { CONN, DX, DY, OUT, opposite } from './directions';
import type { GameMap } from './gameMap';
import { crossingOk } from './tileRules';
import { lineTiles } from './roads';

export const SPAN_BRIDGE = 16;
export const SPAN_TUNNEL = 32;
/** Max length of a bridge/tunnel (number of middle tiles) */
export const MAX_SPAN = 12;

/** Flag of a viaduct (an elevated rail-only deck over flat ground). It also carries SPAN_BRIDGE, so everything that treats a bridge (drawing, protection, removal) works on it */
export const SPAN_VIADUCT = 64;
/** How many levels a viaduct rises above the ground (it climbs one level per tile from each end) */
export const VIADUCT_LIFT = 3;
/** Max length of a viaduct (number of middle tiles) */
export const MAX_VIADUCT = 40;

export type SpanMode = 'road' | 'rail';
export interface SpanPlan {
  ok: boolean;
  kind?: 'bridge' | 'tunnel' | 'viaduct';
  reason?: string;
  /** Direction from start to end (0..3) */
  d: number;
  /** Tile indexes of the start, the middle tiles, and the end */
  tiles: number[];
  level: number;
}

const fail = (reason: string, d = 0, tiles: number[] = [], level = 0): SpanPlan => ({ ok: false, reason, d, tiles, level });

/**
 * Consider a bridge/tunnel exactly between (x0,y0) and (x1,y1). Both ends are land of the same height (no buildings or airport);
 * for a bridge the middle is lower (water included) and for a tunnel higher, with empty tiles. Middle tiles at the same height as the ends
 * are fine too (a hill with a flat top, a river with a sandbank), as long as the others are all lower or all higher.
 */
function planExact(map: GameMap, x0: number, y0: number, x1: number, y1: number, mode: SpanMode): SpanPlan {
  const line = lineTiles(x0, y0, x1, y1);
  const d = line[0] ? line[0].d : 0;
  const n = line.length - 1;
  if (n < 2) return fail('2タイル以上離してください', d);
  if (n > MAX_SPAN + 1) return fail(`長すぎます(最大${MAX_SPAN}タイル)`, d);
  if (line.some((t) => !map.inBounds(t.x, t.y))) return fail('範囲外です', d);
  const tiles = line.map((t) => map.idx(t.x, t.y));
  const a = tiles[0];
  const b = tiles[n];
  const L = map.levelAt(line[0].x, line[0].y);
  if (L === 0 || map.levelAt(line[n].x, line[n].y) !== L) return fail('両端は同じ高さの陸地にしてください', d, tiles);
  for (const k of [a, b]) {
    if (map.surfaceBuildingAt(k) || map.air.get(k) || map.span.get(k)) return fail('端点に建物・空港・橋があります', d, tiles, L);
  }
  const od = opposite(d);
  const roadA = mode === 'road' ? map.road.get(a) | CONN(d) : map.road.get(a);
  const railA = mode === 'rail' ? map.rail.get(a) | CONN(d) : map.rail.get(a);
  const roadB = mode === 'road' ? map.road.get(b) | CONN(od) : map.road.get(b);
  const railB = mode === 'rail' ? map.rail.get(b) | CONN(od) : map.rail.get(b);
  if (!crossingOk(roadA, railA) || !crossingOk(roadB, railB)) return fail('端点で道路と線路が交差できません', d, tiles, L);
  let lower = 0;
  let higher = 0;
  for (let i = 1; i < n; i++) {
    const k = tiles[i];
    if (map.road.get(k) || map.rail.get(k) || map.surfaceBuildingAt(k) || map.air.get(k) || map.span.get(k)) return fail('途中に道路・線路・建物があります', d, tiles, L);
    const lv = map.levelAt(line[i].x, line[i].y);
    if (lv < L) lower++;
    else if (lv > L) higher++;
  }
  if (lower && higher) return fail('橋とトンネルが混在しています', d, tiles, L);
  if (!lower && !higher) return fail('途中が平らです(通常の敷設を使ってください)', d, tiles, L);
  return { ok: true, kind: lower ? 'bridge' : 'tunnel', d, tiles, level: L };
}

/** The longest line the automatic fit searches (tiles) */
const FIT_MAX = 48;

/**
 * Consider a bridge/tunnel for a drag from (x0,y0) to (x1,y1). If the two ends themselves do not work (different heights, a house, a road in
 * the way...), the best stretch inside the dragged line is chosen: the longest one whose two ends are land of the same height and whose middle
 * is all lower (bridge) or all higher (tunnel). So dragging roughly across a hill or a river is enough; the plan says which tiles it really uses.
 */
export function planSpan(map: GameMap, x0: number, y0: number, x1: number, y1: number, mode: SpanMode): SpanPlan {
  const first = planExact(map, x0, y0, x1, y1, mode);
  if (first.ok) return first;
  const line = lineTiles(x0, y0, x1, y1);
  const n = line.length - 1;
  if (n < 2 || n > FIT_MAX || line.some((t) => !map.inBounds(t.x, t.y))) return first;
  let best: SpanPlan | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j <= n && j - i <= MAX_SPAN + 1; j++) {
      const p = planExact(map, line[i].x, line[i].y, line[j].x, line[j].y, mode);
      if (!p.ok) continue;
      // Cover as much of the obstacle (the lower / higher tiles) as possible, with the fewest tiles (no needless flat tiles), near the drag
      const obstacle = p.tiles.slice(1, -1).filter((k) => map.levelAt(k % map.size, Math.floor(k / map.size)) !== p.level).length;
      const score = obstacle * 1000 - (j - i) * 10 - (i + (n - j));
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
  }
  if (best) return best;
  const reason =
    first.reason === '途中に道路・線路・建物があります' || first.reason === '端点に建物・空港・橋があります'
      ? first.reason
      : '橋・トンネルをかけられる所がありません(トンネルは山の両側のふもと、橋は川や海の両岸の、同じ高さの陸地を結びます)';
  return { ...first, reason };
}

export function buildSpan(map: GameMap, x0: number, y0: number, x1: number, y1: number, mode: SpanMode): SpanPlan {
  const plan = planSpan(map, x0, y0, x1, y1, mode);
  if (!plan.ok) return plan;
  const { d, tiles } = plan;
  const od = opposite(d);
  const n = tiles.length - 1;
  const flag = (plan.kind === 'bridge' ? SPAN_BRIDGE : SPAN_TUNNEL) | plan.level;
  const layer = mode === 'road' ? map.road : map.rail;
  const bit = (dir: number) => (mode === 'road' ? CONN(dir) | OUT(dir) : CONN(dir));
  layer.set(tiles[0], layer.get(tiles[0]) | bit(d));
  for (let i = 1; i < n; i++) {
    layer.set(tiles[i], layer.get(tiles[i]) | (bit(d) | bit(od)));
    map.span.set(tiles[i], flag);
  }
  layer.set(tiles[n], layer.get(tiles[n]) | bit(od));
  for (const k of tiles) map.touch(k % map.size, Math.floor(k / map.size));
  return plan;
}

/** If (x,y) is a middle tile of a bridge/tunnel, remove the whole thing; if an end point, remove the adjacent bridge/tunnel */
export function removeSpansAround(map: GameMap, x: number, y: number): boolean {
  const i = map.idx(x, y);
  if (map.span.get(i)) return removeSpanChain(map, i);
  let any = false;
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d];
    const ny = y + DY[d];
    if (!map.inBounds(nx, ny)) continue;
    const k = map.idx(nx, ny);
    if (map.span.get(k) && (map.road.get(i) | map.rail.get(i)) & CONN(d)) any = removeSpanChain(map, k) || any;
  }
  return any;
}

function removeSpanChain(map: GameMap, start: number): boolean {
  const s = map.size;
  const chain = new Set<number>([start]);
  const stack = [start];
  while (stack.length) {
    const k = stack.pop()!;
    for (let d = 0; d < 4; d++) {
      const nx = (k % s) + DX[d];
      const ny = Math.floor(k / s) + DY[d];
      if (!map.inBounds(nx, ny)) continue;
      const nk = ny * s + nx;
      if (map.span.get(nk) && !chain.has(nk) && (map.road.get(k) | map.rail.get(k)) & CONN(d)) {
        chain.add(nk);
        stack.push(nk);
      }
    }
  }
  for (const k of chain) {
    for (let d = 0; d < 4; d++) {
      const nx = (k % s) + DX[d];
      const ny = Math.floor(k / s) + DY[d];
      if (!map.inBounds(nx, ny)) continue;
      const nk = ny * s + nx;
      if (chain.has(nk)) continue;
      const od = opposite(d);
      map.road.set(nk, map.road.get(nk) & ~(CONN(od) | OUT(od)));
      map.rail.set(nk, map.rail.get(nk) & ~CONN(od));
      map.touch(nx, ny);
    }
  }
  for (const k of chain) {
    map.road.set(k, 0);
    map.rail.set(k, 0);
    map.span.set(k, 0);
    map.touch(k % s, Math.floor(k / s));
  }
  return true;
}

/**
 * Consider a viaduct exactly between (x0,y0) and (x1,y1): a rail-only elevated deck over flat land of one height.
 * Nothing may be under it: no house, road, rail, facility, airport or other bridge (it cannot be built over them).
 */
export function planViaduct(map: GameMap, x0: number, y0: number, x1: number, y1: number): SpanPlan {
  const line = lineTiles(x0, y0, x1, y1);
  const d = line[0] ? line[0].d : 0;
  const n = line.length - 1;
  if (n < 2) return fail('2タイル以上離してください', d);
  if (n > MAX_VIADUCT + 1) return fail(`長すぎます(最大${MAX_VIADUCT}タイル)`, d);
  if (line.some((t) => !map.inBounds(t.x, t.y))) return fail('範囲外です', d);
  const tiles = line.map((t) => map.idx(t.x, t.y));
  const L = map.levelAt(line[0].x, line[0].y);
  if (L === 0) return fail('両端は陸地にしてください', d, tiles);
  if (L + VIADUCT_LIFT > 15) return fail('高い場所には架けられません', d, tiles, L);
  for (let i = 0; i <= n; i++) {
    const k = tiles[i];
    if (map.levelAt(line[i].x, line[i].y) !== L) return fail('高架は平らな土地にだけ架けられます(高さが違う所は、橋やトンネルを使ってください)', d, tiles, L);
    const end = i === 0 || i === n;
    if (map.surfaceBuildingAt(k) || map.air.get(k) || map.span.get(k)) return fail('途中に建物・空港・橋があります(家や道路の上には建てられません)', d, tiles, L);
    if (!end && (map.road.get(k) || map.rail.get(k))) return fail('途中に道路・線路があります(家や道路の上には建てられません)', d, tiles, L);
  }
  const od = opposite(d);
  if (!crossingOk(map.road.get(tiles[0]), map.rail.get(tiles[0]) | CONN(d)) || !crossingOk(map.road.get(tiles[n]), map.rail.get(tiles[n]) | CONN(od)))
    return fail('端点で道路と線路が交差できません', d, tiles, L);
  return { ok: true, kind: 'viaduct', d, tiles, level: L };
}

/** The deck height (levels) of the i-th tile (1..n-1) of a viaduct with n-1 middle tiles: one level up per tile from each end, up to VIADUCT_LIFT */
export const viaductLevel = (ground: number, i: number, n: number): number => ground + Math.min(VIADUCT_LIFT, i, n - i);

export function buildViaduct(map: GameMap, x0: number, y0: number, x1: number, y1: number): SpanPlan {
  const plan = planViaduct(map, x0, y0, x1, y1);
  if (!plan.ok) return plan;
  const { d, tiles } = plan;
  const od = opposite(d);
  const n = tiles.length - 1;
  map.rail.set(tiles[0], map.rail.get(tiles[0]) | CONN(d));
  for (let i = 1; i < n; i++) {
    map.rail.set(tiles[i], map.rail.get(tiles[i]) | CONN(d) | CONN(od));
    map.span.set(tiles[i], SPAN_BRIDGE | SPAN_VIADUCT | viaductLevel(plan.level, i, n));
  }
  map.rail.set(tiles[n], map.rail.get(tiles[n]) | CONN(od));
  for (const k of tiles) map.touch(k % map.size, Math.floor(k / map.size));
  return plan;
}
