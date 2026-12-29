import { CONN, DX, DY, OUT, opposite } from './directions';
import type { GameMap } from './gameMap';
import { crossingOk } from './tileRules';
import { lineTiles } from './roads';

export const SPAN_BRIDGE = 16;
export const SPAN_TUNNEL = 32;
/** Max length of a bridge/tunnel (number of middle tiles) */
export const MAX_SPAN = 12;

/**
 * Flag of a viaduct (an elevated rail-only deck). In GameMap.span it also carries SPAN_BRIDGE, so everything that treats a bridge (drawing, protection, removal) works on it.
 * Where the viaduct passes over a track or road, the deck is in GameMap.over instead (with this flag), and GameMap.rail is the track below.
 */
export const SPAN_VIADUCT = 64;
/** How many levels a viaduct stands above the ground, on its whole length: maglevs never use ground track, so it has no ramps */
export const VIADUCT_LIFT = 3;
/** How many levels the land under a viaduct may lie below the usual height: the deck stays level and its piers get longer */
export const VIADUCT_DROP = 1;
/** Max length of one drag (tiles between the two ends). A longer line is made by going on from the end of a viaduct */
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
  /** Middle tiles (indexes) where a rail bridge passes over a track or road */
  crossed?: number[];
}

/** Says whether something at ground level on this tile (a station, a stop, a depot) keeps a bridge from passing over it */
export type SpanBlocked = (i: number) => boolean;

/** Marks a deck tile in GameMap.over as present */
const OVER_PRESENT = 0x80;

const FLAT_CROSSING = '線路や道路をまたぐには、両端を途中の線路や道路より1段以上高くしてください';
const PARALLEL = '途中の線路や道路に対して、直角にまたぐ向きで橋を架けてください';
const STOP_BELOW = '駅・停留所・車両基地の上には橋を架けられません';

const fail = (reason: string, d = 0, tiles: number[] = [], level = 0): SpanPlan => ({ ok: false, reason, d, tiles, level });

/**
 * Consider a bridge/tunnel exactly between (x0,y0) and (x1,y1). Both ends are land of the same height (no buildings or airport);
 * for a bridge the middle is lower (water included) and for a tunnel higher, with empty tiles. Middle tiles at the same height as the ends
 * are fine too (a hill with a flat top, a river with a sandbank), as long as the others are all lower or all higher.
 * A rail bridge may also pass over tracks and roads that lie lower than its ends, whoever owns them, as long as they do not run along it.
 */
function planExact(map: GameMap, x0: number, y0: number, x1: number, y1: number, mode: SpanMode, blocked?: SpanBlocked): SpanPlan {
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
    if (map.surfaceBuildingAt(k) || map.air.get(k) || map.hasSpan(k)) return fail('端点に建物・空港・橋があります', d, tiles, L);
  }
  const od = opposite(d);
  const roadA = mode === 'road' ? map.road.get(a) | CONN(d) : map.road.get(a);
  const railA = mode === 'rail' ? map.rail.get(a) | CONN(d) : map.rail.get(a);
  const roadB = mode === 'road' ? map.road.get(b) | CONN(od) : map.road.get(b);
  const railB = mode === 'rail' ? map.rail.get(b) | CONN(od) : map.rail.get(b);
  if (!crossingOk(roadA, railA) || !crossingOk(roadB, railB)) return fail('端点で道路と線路が交差できません', d, tiles, L);
  let lower = 0;
  let higher = 0;
  const crossed: number[] = [];
  for (let i = 1; i < n; i++) {
    const k = tiles[i];
    const lv = map.levelAt(line[i].x, line[i].y);
    const below = (map.road.get(k) & 15) | map.rail.get(k);
    if (map.surfaceBuildingAt(k) || map.air.get(k) || map.hasSpan(k) || (below && mode === 'road')) return fail('途中に道路・線路・建物があります', d, tiles, L);
    if (below) {
      if (lv >= L) return fail(FLAT_CROSSING, d, tiles, L);
      if (below & (CONN(d) | CONN(od))) return fail(PARALLEL, d, tiles, L);
      if (blocked?.(k)) return fail(STOP_BELOW, d, tiles, L);
      crossed.push(k);
    }
    if (lv < L) lower++;
    else if (lv > L) higher++;
  }
  if (lower && higher) return fail('橋とトンネルが混在しています', d, tiles, L);
  if (!lower && !higher) return fail('途中が平らです(通常の敷設を使ってください)', d, tiles, L);
  return { ok: true, kind: lower ? 'bridge' : 'tunnel', d, tiles, level: L, crossed };
}

/** The longest line the automatic fit searches (tiles) */
const FIT_MAX = 48;

/**
 * Consider a bridge/tunnel for a drag from (x0,y0) to (x1,y1). If the two ends themselves do not work (different heights, a house, a road in
 * the way...), the best stretch inside the dragged line is chosen: the longest one whose two ends are land of the same height and whose middle
 * is all lower (bridge) or all higher (tunnel). So dragging roughly across a hill or a river is enough; the plan says which tiles it really uses.
 */
export function planSpan(map: GameMap, x0: number, y0: number, x1: number, y1: number, mode: SpanMode, blocked?: SpanBlocked): SpanPlan {
  const first = planExact(map, x0, y0, x1, y1, mode, blocked);
  if (first.ok) return first;
  const line = lineTiles(x0, y0, x1, y1);
  const n = line.length - 1;
  if (n < 2 || n > FIT_MAX || line.some((t) => !map.inBounds(t.x, t.y))) return first;
  let best: SpanPlan | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j <= n && j - i <= MAX_SPAN + 1; j++) {
      const p = planExact(map, line[i].x, line[i].y, line[j].x, line[j].y, mode, blocked);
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
    first.reason && ['途中に道路・線路・建物があります', '端点に建物・空港・橋があります', FLAT_CROSSING, PARALLEL, STOP_BELOW].includes(first.reason)
      ? first.reason
      : '橋・トンネルをかけられる所がありません(トンネルは山の両側のふもと、橋は川や海の両岸の、同じ高さの陸地を結びます)';
  return { ...first, reason };
}

export function buildSpan(map: GameMap, x0: number, y0: number, x1: number, y1: number, mode: SpanMode, blocked?: SpanBlocked): SpanPlan {
  const plan = planSpan(map, x0, y0, x1, y1, mode, blocked);
  if (!plan.ok) return plan;
  const { d, tiles } = plan;
  const od = opposite(d);
  const n = tiles.length - 1;
  const flag = (plan.kind === 'bridge' ? SPAN_BRIDGE : SPAN_TUNNEL) | plan.level;
  const layer = mode === 'road' ? map.road : map.rail;
  const bit = (dir: number) => (mode === 'road' ? CONN(dir) | OUT(dir) : CONN(dir));
  layer.set(tiles[0], layer.get(tiles[0]) | bit(d));
  const crossed = new Set(plan.crossed);
  for (let i = 1; i < n; i++) {
    if (crossed.has(tiles[i])) {
      map.over.set(tiles[i], OVER_PRESENT | CONN(d) | CONN(od) | (plan.level << 8));
      continue;
    }
    layer.set(tiles[i], layer.get(tiles[i]) | (bit(d) | bit(od)));
    map.span.set(tiles[i], flag);
  }
  layer.set(tiles[n], layer.get(tiles[n]) | bit(od));
  for (const k of tiles) map.touch(k % map.size, Math.floor(k / map.size));
  return plan;
}

/** The connections of the bridge or tunnel on a tile: of the deck where it passes over something, else of the road or rail itself */
const spanConn = (map: GameMap, i: number): number => (map.over.get(i) || map.road.get(i) | map.rail.get(i)) & 15;

/** If (x,y) is a middle tile of a bridge/tunnel, remove the whole thing; if an end point, remove the adjacent bridge/tunnel. Of a viaduct, only the tile itself goes (like ground track) */
export function removeSpansAround(map: GameMap, x: number, y: number): boolean {
  const i = map.idx(x, y);
  if (viaductLevel(map, i)) return removeViaductTile(map, x, y);
  if (map.hasSpan(i)) return removeSpanChain(map, i);
  let any = false;
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d];
    const ny = y + DY[d];
    if (!map.inBounds(nx, ny)) continue;
    const k = map.idx(nx, ny);
    if (map.hasSpan(k) && (map.road.get(i) | map.rail.get(i)) & CONN(d) && spanConn(map, k) & CONN(opposite(d))) any = removeSpanChain(map, k) || any;
  }
  return any;
}

/** The level of the viaduct deck on a tile (0 = no viaduct), whether or not it passes over a track or road there */
export function viaductLevel(map: GameMap, i: number): number {
  const ov = map.over.get(i);
  if (ov & SPAN_VIADUCT) return ov >> 8;
  const sp = map.span.get(i);
  return sp & SPAN_VIADUCT ? sp & 15 : 0;
}

/** The track connections of the viaduct deck on a tile */
const deckConn = (map: GameMap, i: number): number => (map.over.get(i) & SPAN_VIADUCT ? map.over.get(i) & 15 : map.rail.get(i));

const touchTile = (map: GameMap, i: number): void => map.touch(i % map.size, Math.floor(i / map.size));

/** Whether a road or track running in direction d (0-7) can be laid under the viaduct on this tile: straight across it, away from its ends, stations and depots */
export function canPassUnder(map: GameMap, i: number, d: number, blocked: SpanBlocked): boolean {
  if (!(map.span.get(i) & SPAN_VIADUCT) || d > 3) return false;
  const across = CONN((d + 1) % 4) | CONN((d + 3) % 4);
  return map.rail.get(i) === across && !blocked(i);
}

/** Make room under a viaduct tile: its deck moves to GameMap.over (with its owner), so that a road or track can be laid on the ground. Trains on the deck must follow (rail node i -> overNode(i)) */
export function openUnderViaduct(map: GameMap, i: number): void {
  map.over.set(i, OVER_PRESENT | SPAN_VIADUCT | (map.rail.get(i) & 15) | (viaductLevel(map, i) << 8));
  map.overOwner.set(i, map.infraOwner.get(i));
  map.rail.set(i, 0);
  map.span.set(i, 0);
  map.infraOwner.set(i, 0);
  touchTile(map, i);
}

/** The reverse: when nothing is left below the viaduct, the tile becomes an ordinary viaduct tile again (with its pier). Returns whether it did (then overNode(i) -> i) */
export function closeUnderViaduct(map: GameMap, i: number): boolean {
  const ov = map.over.get(i);
  if (!(ov & SPAN_VIADUCT) || map.road.get(i) || map.rail.get(i)) return false;
  map.rail.set(i, ov & 15);
  map.span.set(i, SPAN_BRIDGE | SPAN_VIADUCT | (ov >> 8));
  map.infraOwner.set(i, map.overOwner.get(i));
  map.over.set(i, 0);
  map.overOwner.set(i, 0);
  touchTile(map, i);
  return true;
}

function removeViaductTile(map: GameMap, x: number, y: number): boolean {
  const i = map.idx(x, y);
  const conn = deckConn(map, i);
  for (let d = 0; d < 4; d++) {
    if (!(conn & CONN(d)) || !map.inBounds(x + DX[d], y + DY[d])) continue;
    const k = map.idx(x + DX[d], y + DY[d]);
    const layer = map.over.get(k) & SPAN_VIADUCT ? map.over : map.rail;
    layer.set(k, layer.get(k) & ~CONN(opposite(d)));
    map.touch(x + DX[d], y + DY[d]);
  }
  if (map.over.get(i)) {
    // Only the deck goes; the track or road below stays
    map.over.set(i, 0);
    map.overOwner.set(i, 0);
  } else {
    map.rail.set(i, 0);
    map.span.set(i, 0);
  }
  map.touch(x, y);
  return true;
}

function removeSpanChain(map: GameMap, start: number): boolean {
  const s = map.size;
  const chain = new Set<number>([start]);
  const stack = [start];
  /** Tiles just past the ends: [tile, direction back to the bridge] */
  const ends: [number, number][] = [];
  while (stack.length) {
    const k = stack.pop()!;
    for (let d = 0; d < 4; d++) {
      if (!(spanConn(map, k) & CONN(d))) continue;
      const nx = (k % s) + DX[d];
      const ny = Math.floor(k / s) + DY[d];
      if (!map.inBounds(nx, ny)) continue;
      const nk = ny * s + nx;
      if (chain.has(nk)) continue;
      if (map.hasSpan(nk) && spanConn(map, nk) & CONN(opposite(d))) {
        chain.add(nk);
        stack.push(nk);
      } else ends.push([nk, opposite(d)]);
    }
  }
  for (const [k, d] of ends) {
    map.road.set(k, map.road.get(k) & ~(CONN(d) | OUT(d)));
    map.rail.set(k, map.rail.get(k) & ~CONN(d));
    map.touch(k % s, Math.floor(k / s));
  }
  for (const k of chain) {
    if (map.over.get(k)) {
      // Only the deck goes; the track or road below stays
      map.over.set(k, 0);
      map.overOwner.set(k, 0);
    } else {
      map.road.set(k, 0);
      map.rail.set(k, 0);
      map.span.set(k, 0);
    }
    map.touch(k % s, Math.floor(k / s));
  }
  return true;
}

/** Whether the tile is a viaduct whose track runs only along direction d */
const viaductAlong = (map: GameMap, k: number, d: number): boolean => viaductLevel(map, k) > 0 && (deckConn(map, k) & ~(CONN(d) | CONN(opposite(d)))) === 0;

/**
 * Consider a viaduct exactly between (x0,y0) and (x1,y1): a rail-only elevated deck, level on its whole length.
 * The land below may be up to VIADUCT_DROP levels lower than its highest part. It passes over roads and tracks that run straight across it, whoever owns them;
 * houses, facilities, airports, stops, and other bridges must not be under it.
 * Tiles that are already a viaduct in the same direction are kept, so a line can go on from an existing one, at its height.
 */
export function planViaduct(map: GameMap, x0: number, y0: number, x1: number, y1: number, blocked?: SpanBlocked): SpanPlan & { fresh: number } {
  const line = lineTiles(x0, y0, x1, y1);
  const d = line[0] ? line[0].d : 0;
  const n = line.length - 1;
  let fresh = 0;
  const no = (reason: string, tiles: number[] = [], level = 0) => ({ ...fail(reason, d, tiles, level), fresh: 0 });
  if (n < 2) return no('2タイル以上離してください');
  if (n > MAX_VIADUCT + 1) return no(`長すぎます(最大${MAX_VIADUCT}タイル)`);
  if (line.some((t) => !map.inBounds(t.x, t.y))) return no('範囲外です');
  const tiles = line.map((t) => map.idx(t.x, t.y));
  const ground = line.map((t) => map.levelAt(t.x, t.y));
  if (ground.includes(0)) return no('高架は陸地の上にだけ架けられます', tiles);
  // The deck goes on at the height of the viaduct it joins; a new one takes its height from the highest land on the line
  const joined = tiles.filter((k) => viaductAlong(map, k, d)).map((k) => viaductLevel(map, k));
  const L = joined[0] ?? Math.max(...ground) + VIADUCT_LIFT;
  if (L > 15) return no('高い場所には架けられません', tiles, L);
  if (joined.some((l) => l !== L)) return no('高さの違う高架どうしはつなげません', tiles, L);
  const crossed: number[] = [];
  for (let i = 0; i <= n; i++) {
    const k = tiles[i];
    if (viaductAlong(map, k, d)) continue;
    if (ground[i] > L - VIADUCT_LIFT) return no('途中の土地が高すぎて、高架を同じ高さで架けられません。整地で低くしてください', tiles, L);
    if (ground[i] < L - VIADUCT_LIFT - VIADUCT_DROP) return no(`高架の下の土地は、いちばん高い所から${VIADUCT_DROP}段低い所までにしてください`, tiles, L);
    if (map.surfaceBuildingAt(k) || map.air.get(k) || map.hasSpan(k)) return no('途中に建物・空港・橋があります', tiles, L);
    const below = (map.road.get(k) & 15) | map.rail.get(k);
    if (below) {
      if (blocked?.(k)) return no('駅・停留所・車両基地の上には高架を架けられません。リニアの駅は、先に高架を架けてから、その上に置いてください', tiles, L);
      if (below & (CONN(d) | CONN(opposite(d)))) return no('途中の線路や道路に対して、直角にまたぐ向きで高架を架けてください', tiles, L);
      if (i === 0 || i === n) return no('高架の端は、線路や道路のない所にしてください', tiles, L);
      crossed.push(k);
    }
    fresh++;
  }
  return { ok: true, kind: 'viaduct', d, tiles, level: L, crossed, fresh };
}

export function buildViaduct(map: GameMap, x0: number, y0: number, x1: number, y1: number, blocked?: SpanBlocked): SpanPlan & { fresh: number } {
  const plan = planViaduct(map, x0, y0, x1, y1, blocked);
  if (!plan.ok) return plan;
  const { d, tiles } = plan;
  const n = tiles.length - 1;
  const crossed = new Set(plan.crossed);
  tiles.forEach((k, i) => {
    const conn = (i < n ? CONN(d) : 0) | (i > 0 ? CONN(opposite(d)) : 0);
    if (crossed.has(k) || map.over.get(k)) map.over.set(k, map.over.get(k) | OVER_PRESENT | SPAN_VIADUCT | conn | (plan.level << 8));
    else {
      map.rail.set(k, map.rail.get(k) | conn);
      map.span.set(k, SPAN_BRIDGE | SPAN_VIADUCT | plan.level);
    }
    touchTile(map, k);
  });
  return plan;
}

/**
 * Viaducts from older saves came down to the ground at both ends. Raise them to one height. The ground tile at an end becomes part of the deck when it
 * has no track or road of its own; otherwise the viaduct is cut from it (maglevs could not go on there anyway).
 */
export function liftOldViaducts(map: GameMap): void {
  const s = map.size;
  const decks: number[] = [];
  map.span.forEachNonZero((k, v) => {
    if (v & SPAN_VIADUCT) decks.push(k);
  });
  // A deck lower than VIADUCT_LIFT above its ground was a ramp. Those at the full height or higher (over lower land) are right as they are
  const low = (k: number): boolean => (map.span.get(k) & 15) < map.levelAt(k % s, Math.floor(k / s)) + VIADUCT_LIFT;
  const isDeck = (k: number): boolean => (map.span.get(k) & SPAN_VIADUCT) !== 0;
  /** Directions (0-3) in which the tile's track leads to a viaduct */
  const toDeck = (k: number): number => {
    let bits = 0;
    for (let d = 0; d < 4; d++) {
      const x = (k % s) + DX[d];
      const y = Math.floor(k / s) + DY[d];
      if (map.rail.get(k) & CONN(d) && map.inBounds(x, y) && isDeck(map.idx(x, y))) bits |= CONN(d);
    }
    return bits;
  };
  const deckLevel = (k: number): number => SPAN_BRIDGE | SPAN_VIADUCT | (map.levelAt(k % s, Math.floor(k / s)) + VIADUCT_LIFT);
  const ends = new Set<number>();
  for (const k of decks) {
    if (low(k)) map.span.set(k, deckLevel(k));
    for (let d = 0; d < 4; d++) {
      const x = (k % s) + DX[d];
      const y = Math.floor(k / s) + DY[d];
      if (map.rail.get(k) & CONN(d) && map.inBounds(x, y) && !viaductLevel(map, map.idx(x, y))) ends.add(map.idx(x, y));
    }
  }
  // Judged for all of them before any becomes a deck
  const join = [...ends].filter(
    (k) => !map.road.get(k) && !map.surfaceBuildingAt(k) && !map.air.get(k) && !map.hasSpan(k) && map.rail.get(k) === toDeck(k) && [1, 2, 4, 5, 8, 10].includes(map.rail.get(k)),
  );
  for (const k of ends) {
    if (join.includes(k)) continue;
    for (let d = 0; d < 4; d++) {
      if (!(toDeck(k) & CONN(d))) continue;
      const o = map.idx((k % s) + DX[d], Math.floor(k / s) + DY[d]);
      map.rail.set(k, map.rail.get(k) & ~CONN(d));
      map.rail.set(o, map.rail.get(o) & ~CONN(opposite(d)));
    }
  }
  for (const k of join) map.span.set(k, deckLevel(k));
}
