import { isPortalSubway } from './subway';
import { CONN, DX8, DY8, isDiag, opposite8, sharpTurn } from './directions';
import type { GameMap } from './gameMap';
import { type SpanBlocked, canPassUnder } from './spans';
import { crossingOk } from './tileRules';

/** The crossing diagonal direction between the two tiles (C, D) that share the corner of diagonal connection (x,y)->d */
function crossingDir(d: number): number {
  const dx = DX8[d];
  const dy = DY8[d];
  for (let e = 4; e < 8; e++) if (DX8[e] === -dx && DY8[e] === dy) return e;
  return -1;
}

/** How the tiles will be once a planned clearing is done (a vehicle center removes buildings and levels the ground before laying its track) */
export interface RailSiteAfter {
  /** The tile's building will have been removed */
  cleared: (i: number) => boolean;
  /** The tile's level then */
  level: (i: number) => number;
}

/**
 * Whether rail can be connected from (x,y) in direction d (0..7). With `under`, tiles where a viaduct could make room for it count too (see canPassUnder).
 * With `after`, the tiles are judged as they will be after that clearing
 */
export function canConnectRail(map: GameMap, x: number, y: number, d: number, slope = false, under?: SpanBlocked, after?: RailSiteAfter): boolean {
  const nx = x + DX8[d];
  const ny = y + DY8[d];
  if (!map.inBounds(x, y) || !map.inBounds(nx, ny)) return false;
  const lv = after ? after.level(map.idx(x, y)) : map.levelAt(x, y);
  const nl = after ? after.level(map.idx(nx, ny)) : map.levelAt(nx, ny);
  // Up to a one-level height difference only straight track can connect with a slope (diagonals only at the same height)
  if (lv === 0 || nl === 0 || (lv !== nl && !(slope && !isDiag(d) && Math.abs(lv - nl) === 1))) return false;
  const a = map.idx(x, y);
  const b = map.idx(nx, ny);
  if (map.span.get(a) && !(under && canPassUnder(map, a, d, under))) return false;
  if (map.span.get(b) && !(under && canPassUnder(map, b, d, under))) return false;
  // Below a bridge deck, a track may cross but not run along it (it would be mistaken for the bridge's own track)
  if (map.over.get(a) & 15 & (CONN(d) | CONN(opposite8(d))) || map.over.get(b) & 15 & (CONN(d) | CONN(opposite8(d)))) return false;
  // No surface rail on the subway side of a portal (see isPortalSubway)
  if (isPortalSubway(map, a) || isPortalSubway(map, b)) return false;
  const built = (i: number) => map.surfaceBuildingAt(i) && !(after?.cleared(i) && !map.industryTiles.has(i));
  if (built(a) || built(b) || map.air.get(a) || map.air.get(b)) return false;
  if (isDiag(d)) {
    // Cannot cross a diagonal track that connects the two tiles sharing a corner
    if (!map.inBounds(x + DX8[d], y) || !map.inBounds(x, y + DY8[d])) return false;
    const e = crossingDir(d);
    if (map.rail.get(map.idx(x + DX8[d], y)) & CONN(e)) return false;
  }
  return crossingOk(map.road.get(a), map.rail.get(a) | CONN(d)) && crossingOk(map.road.get(b), map.rail.get(b) | CONN(opposite8(d)));
}

export function connectRail(map: GameMap, x: number, y: number, d: number, slope = false): boolean {
  if (!canConnectRail(map, x, y, d, slope)) return false;
  const nx = x + DX8[d];
  const ny = y + DY8[d];
  const a = map.idx(x, y);
  const b = map.idx(nx, ny);
  const wasA = map.isLevelCrossing(a);
  const wasB = map.isLevelCrossing(b);
  map.rail.set(a, map.rail.get(a) | CONN(d));
  map.rail.set(b, map.rail.get(b) | CONN(opposite8(d)));
  map.touch(x, y);
  map.touch(nx, ny);
  if (!wasA && map.isLevelCrossing(a)) map.onCrossing?.(x, y);
  if (!wasB && map.isLevelCrossing(b)) map.onCrossing?.(nx, ny);
  return true;
}

export function disconnectRail(map: GameMap, x: number, y: number, d: number): void {
  if (!map.inBounds(x, y)) return;
  const nx = x + DX8[d];
  const ny = y + DY8[d];
  map.rail.set(map.idx(x, y), map.rail.get(map.idx(x, y)) & ~CONN(d));
  if (map.inBounds(nx, ny)) {
    map.rail.set(map.idx(nx, ny), map.rail.get(map.idx(nx, ny)) & ~CONN(opposite8(d)));
    map.touch(nx, ny);
  }
  map.touch(x, y);
}

/**
 * The tile list of a rail drag. If start -> end is roughly 45 degrees (ratio 0.5 to 2), diagonal; otherwise a straight line along the axis.
 * d is the direction (0..7) from each tile to the next.
 */
export function railLineTiles(x0: number, y0: number, x1: number, y1: number): { x: number; y: number; d: number }[] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  let d: number;
  let n: number;
  if (ax > 0 && ay > 0 && Math.min(ax, ay) * 2 > Math.max(ax, ay)) {
    d = dx > 0 ? (dy > 0 ? 5 : 4) : dy > 0 ? 6 : 7;
    n = Math.round((ax + ay) / 2);
  } else if (ax >= ay) {
    d = dx >= 0 ? 1 : 3;
    n = ax;
  } else {
    d = dy >= 0 ? 2 : 0;
    n = ay;
  }
  const out: { x: number; y: number; d: number }[] = [];
  for (let i = 0; i <= n; i++) out.push({ x: x0 + DX8[d] * i, y: y0 + DY8[d] * i, d });
  return out;
}

/** Min-heap (for the auto-laying search) */
class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number): void {
    let i = this.k.length;
    this.k.push(key);
    this.v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= key) break;
      this.k[i] = this.k[p];
      this.v[i] = this.v[p];
      i = p;
    }
    this.k[i] = key;
    this.v[i] = val;
  }
  pop(): number {
    const top = this.v[0];
    const lk = this.k.pop()!;
    const lv = this.v.pop()!;
    const n = this.k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && this.k[c + 1] < this.k[c]) c++;
        if (this.k[c] >= lk) break;
        this.k[i] = this.k[c];
        this.v[i] = this.v[c];
        i = c;
      }
      this.k[i] = lk;
      this.v[i] = lv;
    }
    return top;
  }
}

/** Directions the ends of an auto-laid line must fit: the way a train heads at the start, and the way it goes on after the end (when track is still to be laid there) */
export interface RailEnds {
  out?: number;
  into?: number;
  /** Lets the line pass under viaducts, except where this says no */
  under?: SpanBlocked;
}

/**
 * The path for auto-laying rail: connect (a) -> (b) in 8 directions. Existing track edges are cheap, new ones expensive, and slopes (one-level difference) costly,
 * and edges that cannot be placed (buildings, crossings, water, differences of two or more levels, diagonal height differences) are not used.
 * Turns of 90 degrees or more are not made, along the line or where it joins the track already at its ends: trains could not take them.
 * Null if none is found. The search is limited to 30000 tiles and distance 600.
 */
export function autoRailPath(map: GameMap, a: { x: number; y: number }, b: { x: number; y: number }, under?: SpanBlocked): { x: number; y: number; d: number }[] | null {
  const it = autoRailPathSteps(map, a, b, { under });
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** The same search as autoRailPath, as a generator that pauses every 250 expanded states (so the AI can spread it over several game ticks). The return value is the path (or null) */
export function* autoRailPathSteps(
  map: GameMap,
  a: { x: number; y: number },
  b: { x: number; y: number },
  ends: RailEnds = {},
): Generator<void, { x: number; y: number; d: number }[] | null> {
  if (!map.inBounds(a.x, a.y) || !map.inBounds(b.x, b.y)) return null;
  if (a.x === b.x && a.y === b.y) return null;
  if (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) > 600) return null;
  const S = map.size;
  // Whether a line leaving (or, reversed, entering) tile i in direction d joins the track there gently: along it, on from it, or no track yet
  const joins = (i: number, d: number): boolean => {
    const c = map.rail.get(i);
    if (c === 0 || c & CONN(d)) return true;
    for (let e = 0; e < 8; e++) if (c & CONN(e) && !sharpTurn(opposite8(e), d)) return true;
    return false;
  };
  const from = a.y * S + a.x;
  const goal = b.y * S + b.x;
  const hh = (x: number, y: number) => {
    const dx = Math.abs(x - b.x);
    const dy = Math.abs(y - b.y);
    return 8 * Math.max(dx, dy) + 3 * Math.min(dx, dy);
  };
  // First keep only the best way into each tile: fast, and enough almost always. That can miss a line that must enter a tile another way
  // to get round a tight spot, so when it runs dry (not when it hits the limit) search again by tile and direction
  for (const exact of [false, true]) {
    // A state is tile * 9 + the direction it was entered in (8 = the start). `key` is what counts as the same place
    const start = from * 9 + 8;
    const key = (st: number) => (exact ? st : Math.floor(st / 9));
    const g = new Map<number, number>([[key(start), 0]]);
    const prev = new Map<number, number>();
    const closed = new Set<number>();
    const open = new Heap();
    open.push(hh(a.x, a.y), start);
    let expanded = 0;
    while (open.size > 0) {
      const st = open.pop();
      if (closed.has(key(st))) continue;
      closed.add(key(st)); // never reopened, so the turn from here on stays the one that was checked
      const cur = Math.floor(st / 9);
      if (cur === goal) {
        const out: { x: number; y: number; d: number }[] = [];
        let d = 0;
        for (let c: number | undefined = st; c !== undefined; c = prev.get(c)) {
          const i = Math.floor(c / 9);
          out.push({ x: i % S, y: Math.floor(i / S), d });
          d = c % 9;
        }
        return out.reverse();
      }
      if (++expanded > (exact ? 60000 : 30000)) return null;
      if (expanded % 250 === 0) yield;
      const cg = g.get(key(st))!;
      const din = st === start ? (ends.out ?? -1) : st % 9;
      const cx = cur % S;
      const cy = (cur - cx) / S;
      for (let d = 0; d < 8; d++) {
        if (sharpTurn(din, d) || (st === start && !joins(cur, d))) continue;
        const nx = cx + DX8[d];
        const ny = cy + DY8[d];
        if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
        if (!canConnectRail(map, cx, cy, d, true, ends.under)) continue;
        const ni = ny * S + nx;
        if (ni === goal && (!joins(goal, opposite8(d)) || sharpTurn(d, ends.into ?? -1))) continue;
        const exists = (map.rail.get(cur) & CONN(d)) !== 0;
        let cost = exists ? 8 : d < 4 ? 10 : 14;
        if (!exists && map.levelAt(cx, cy) !== map.levelAt(nx, ny)) cost += 6;
        const ns = ni * 9 + d;
        if (closed.has(key(ns))) continue;
        const ng = cg + cost;
        const old = g.get(key(ns));
        if (old !== undefined && old <= ng) continue;
        g.set(key(ns), ng);
        prev.set(ns, st);
        open.push(ng + hh(nx, ny), ns);
      }
    }
  }
  return null;
}
