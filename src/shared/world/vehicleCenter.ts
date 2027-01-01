import { DX, DX8, DY, DY8, opposite8 } from './directions';
import type { GameMap } from './gameMap';
import { canConnectRail, connectRail, disconnectRail } from './rails';
import { canDigAt, hasSub, makeSub, removeSubwayTile, subBit } from './subway';

/**
 * Vehicle center: a yard of parallel sidings that holds one train per track, on the surface or in the subway.
 *
 * Layout, in local coordinates (u = from the entrance into the yard, v = to the side the tracks spread to: right, or left when `left`):
 *   - the entrance (0,0), where the player joins their own track
 *   - a diagonal ladder: track k branches off it at (1+k, k)
 *   - track k runs straight from there for `trackLen(cars)` more tiles, to a dead end
 */
export const CENTER_MAX_TRACKS = 20;
export const CENTER_MIN_CARS = 4;
export const CENTER_MAX_CARS = 20;

export interface CenterShape {
  /** Direction from the entrance into the yard: 0=N 1=E 2=S 3=W */
  rot: number;
  tracks: number;
  /** The longest train a track holds */
  cars: number;
  /** The tracks spread to the left of the entrance (left out: to the right, as in saves from before v3) */
  left?: true;
}

export interface CenterEdge {
  x: number;
  y: number;
  /** Direction (0..7) to the other end of the edge */
  d: number;
}

/** Tiles of track beyond the switch (the same space a train of this length takes on the line) */
export const trackLen = (cars: number): number => Math.ceil(cars * 0.5) + 1;

export function validCenterShape(o: unknown): o is CenterShape {
  if (!o || typeof o !== 'object') return false;
  const s = o as Record<string, unknown>;
  const within = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  return within(s.rot, 0, 3) && within(s.tracks, 1, CENTER_MAX_TRACKS) && within(s.cars, CENTER_MIN_CARS, CENTER_MAX_CARS) && (s.left === undefined || s.left === true);
}

/** Price of building a center. Underground costs twice as much */
export const centerCost = (s: CenterShape, under: boolean): number => (200_000 + s.tracks * trackCost(s.cars, false)) * (under ? 2 : 1);
/** Price of one more track */
export const trackCost = (cars: number, under: boolean): number => cars * 15_000 * (under ? 2 : 1);

/** The way (0..3) the tracks spread from the entrance: to the right of `rot`, or to the left */
export const centerSide = (s: Pick<CenterShape, 'rot' | 'left'>): number => (s.left ? s.rot + 3 : s.rot + 1) & 3;

/** The map tile at local (u,v) */
export function centerTile(x: number, y: number, s: Pick<CenterShape, 'rot' | 'left'>, u: number, v: number): [number, number] {
  const r = centerSide(s);
  return [x + DX[s.rot] * u + DX[r] * v, y + DY[s.rot] * u + DY[r] * v];
}

/** The diagonal direction of the ladder (forward and to the side the tracks spread to) */
function ladderDir(s: CenterShape): number {
  const r = centerSide(s);
  const dx = DX[s.rot] + DX[r];
  const dy = DY[s.rot] + DY[r];
  for (let d = 4; d < 8; d++) if (DX8[d] === dx && DY8[d] === dy) return d;
  return 4;
}

/** The edges that track k adds: its siding, plus the piece of ladder that leads to it (track 0: the lead from the entrance) */
export function trackEdges(x: number, y: number, s: CenterShape, k: number): CenterEdge[] {
  const out: CenterEdge[] = [];
  const edge = (u: number, v: number, d: number) => {
    const [tx, ty] = centerTile(x, y, s, u, v);
    out.push({ x: tx, y: ty, d });
  };
  if (k === 0) edge(0, 0, s.rot);
  else edge(k, k - 1, ladderDir(s));
  for (let i = 0; i < trackLen(s.cars); i++) edge(1 + k + i, k, s.rot);
  return out;
}

/** The tiles of one siding, from the switch to the dead end */
export function sidingTiles(x: number, y: number, s: CenterShape, k: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= trackLen(s.cars); i++) out.push(centerTile(x, y, s, 1 + k + i, k));
  return out;
}

/** Every tile the center's tracks are on */
export function centerTiles(x: number, y: number, s: CenterShape): [number, number][] {
  const out: [number, number][] = [[x, y]];
  for (let k = 0; k < s.tracks; k++) out.push(...sidingTiles(x, y, s, k));
  return out;
}

/**
 * Why the tiles cannot take a center (undefined: they can). On the surface they must be empty land of one height; underground, land with no
 * subway track yet (what is above does not matter). `occupied` tells whether a stop or depot is already there.
 */
export function centerBlocked(map: GameMap, x: number, y: number, tiles: [number, number][], under: boolean, occupied: (idx: number) => boolean): string | undefined {
  if (!map.inBounds(x, y)) return 'マップの範囲外です';
  const level = map.levelAt(x, y);
  for (const [tx, ty] of tiles) {
    if (!map.inBounds(tx, ty)) return 'マップの範囲外です';
    const i = map.idx(tx, ty);
    if (under) {
      if (map.levelAt(tx, ty) === 0) return '水の下には造れません';
      if (!canDigAt(map, tx, ty)) return '出入口の真下には造れません';
      if (hasSub(map.subway.get(i))) return '地下鉄の線路と重なっています';
    } else {
      if (level === 0 || map.levelAt(tx, ty) !== level) return '全タイルを同じ高さの陸地にしてください';
      if (map.surfaceBuildingAt(i) || map.road.get(i) || map.air.get(i) || map.hasSpan(i) || map.rail.get(i)) return '建物・道路・線路などがあります';
    }
    if (occupied(i)) return '既存の駅・車両基地と重なっています';
  }
  return undefined;
}

/** Lay track k (the tiles must have been checked with centerBlocked) */
export function layCenterTrack(map: GameMap, x: number, y: number, s: CenterShape, k: number, depth: number | undefined, owner: number): void {
  for (const e of trackEdges(x, y, s, k)) {
    const nx = e.x + DX8[e.d];
    const ny = e.y + DY8[e.d];
    if (depth === undefined) {
      if (!canConnectRail(map, e.x, e.y, e.d)) continue;
      connectRail(map, e.x, e.y, e.d);
      if (owner)
        for (const [tx, ty] of [
          [e.x, e.y],
          [nx, ny],
        ])
          map.infraOwner.set(map.idx(tx, ty), owner);
    } else {
      for (const [tx, ty, d] of [
        [e.x, e.y, e.d],
        [nx, ny, opposite8(e.d)],
      ]) {
        const i = map.idx(tx, ty);
        let v = map.subway.get(i);
        if (!hasSub(v)) {
          v = makeSub(0, depth);
          if (owner) map.subwayOwner.set(i, owner);
        }
        map.subway.set(i, v | subBit(d));
        map.touch(tx, ty);
      }
    }
  }
  if (depth !== undefined) map.subwayVer++;
}

/** Take up these tiles' track (with every connection to the neighbours) */
export function removeCenterTiles(map: GameMap, tiles: [number, number][], under: boolean): void {
  for (const [x, y] of tiles) {
    if (!map.inBounds(x, y)) continue;
    if (under) {
      removeSubwayTile(map, x, y);
      continue;
    }
    for (let d = 0; d < 8; d++) disconnectRail(map, x, y, d);
    const i = map.idx(x, y);
    if (!map.road.get(i) && !map.span.get(i)) map.infraOwner.set(i, 0);
    map.touch(x, y);
  }
}
