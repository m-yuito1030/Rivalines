import { PRICES } from '../sim/economy/economy';
import { fillerAnchorOffset, footprintOf } from './buildings';
import { DX, DX8, DY, DY8, opposite8 } from './directions';
import { FACILITY_TILE, facilityAt } from './facilities';
import type { GameMap } from './gameMap';
import { type RailSiteAfter, canConnectRail, connectRail, disconnectRail } from './rails';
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

/** Price of removing one town building to make room for a center on the surface (a 2x2 or 3x3 building counts once). Provisional */
export const CENTER_DEMOLISH = 10_000;

/** What building a surface center (or one more track of it) takes: the buildings to remove first and the ground to level (R-42) */
export interface CenterSitePlan {
  /** Why it cannot be built (when set, the lists below are empty) */
  reason?: string;
  /** The level the ground is made (the entrance's level) */
  level: number;
  /** Anchor tile of each building to remove (a 2x2 or 3x3 building once) */
  buildings: [number, number][];
  /** Every tile the removal frees (also the parts of a large building outside the center; for the outline) */
  buildingTiles: [number, number][];
  /** Levels of ground moved in all (the sum of |level of a tile - level|) */
  steps: number;
  /** Tiles whose level changes */
  levelTiles: [number, number][];
  /** demolish = buildings x CENTER_DEMOLISH, terraform = steps x PRICES.terraform */
  cost: { demolish: number; terraform: number };
}

const refused = (reason: string, level = 0): CenterSitePlan => ({ reason, level, buildings: [], buildingTiles: [], steps: 0, levelTiles: [], cost: { demolish: 0, terraform: 0 } });

/**
 * Plan a surface center (or one more track of it) with its entrance at (x,y): `tiles` are the tiles it takes and `edges` the track it lays on them.
 * Town buildings there are removed and the ground is levelled to the entrance's height; roads, track, stops, facilities, industry sites and water refuse it.
 * The server and the screen both call this on the same map, so the price shown is the price charged. `occupied` tells whether a stop or depot is there.
 */
export function planCenterSite(map: GameMap, x: number, y: number, tiles: [number, number][], edges: CenterEdge[], occupied: (idx: number) => boolean): CenterSitePlan {
  if (!map.inBounds(x, y)) return refused('マップの範囲外です');
  const level = map.levelAt(x, y);
  if (level === 0) return refused('水の上には建てられません');
  const inside = new Set<number>();
  const anchors = new Map<number, [number, number]>();
  const freed = new Map<number, [number, number]>();
  const levelTiles: [number, number][] = [];
  let steps = 0;
  for (const [tx, ty] of tiles) {
    if (!map.inBounds(tx, ty)) return refused('マップの範囲外です', level);
    const i = map.idx(tx, ty);
    if (inside.has(i)) continue;
    inside.add(i);
    const lv = map.levelAt(tx, ty);
    if (lv === 0) return refused('水の上には建てられません', level);
    if (map.road.get(i) || map.rail.get(i) || map.hasSpan(i) || map.air.get(i) || map.over.get(i)) return refused('道路・線路・橋などがあります', level);
    if (occupied(i)) return refused('既存の駅・車両基地と重なっています', level);
    if (map.industryTiles.has(i)) return refused('産業の敷地があります', level);
    const b = map.building.get(i);
    if (b === FACILITY_TILE) return refused(facilityAt(map, tx, ty)?.owner === 'public' ? '公共の施設があります' : '施設があります。先に撤去してください', level);
    if (b) {
      // The same anchor as removeBuilding's, so a large building is counted (and charged) once
      let [ax, ay] = [tx, ty];
      if ((b & 3) === 0) {
        const [ox, oy] = fillerAnchorOffset(b);
        ax += ox;
        ay += oy;
      }
      const ab = map.inBounds(ax, ay) ? map.building.get(map.idx(ax, ay)) : 0;
      if ((b & 3) === 0 && (ab & 3) !== 3) return refused('建物・道路・線路などがあります', level);
      const ai = map.idx(ax, ay);
      if (!anchors.has(ai)) {
        anchors.set(ai, [ax, ay]);
        const n = footprintOf(ab);
        for (let oy = 0; oy < n; oy++) for (let ox = 0; ox < n; ox++) if (map.inBounds(ax - ox, ay - oy)) freed.set(map.idx(ax - ox, ay - oy), [ax - ox, ay - oy]);
      }
    }
    if (lv !== level) {
      steps += Math.abs(lv - level);
      levelTiles.push([tx, ty]);
    }
  }
  // The same test as layCenterTrack's (canConnectRail), on the ground as it will be: it also refuses subway portals and the corner of a diagonal track
  const after: RailSiteAfter = { cleared: (i) => freed.has(i), level: (i) => (inside.has(i) ? level : map.levelAt(i % map.size, Math.floor(i / map.size))) };
  for (const e of edges) if (!canConnectRail(map, e.x, e.y, e.d, false, undefined, after)) return refused('地下鉄の出入口や斜めの線路と重なるため、線路を敷けません', level);
  const buildings = [...anchors.values()];
  return {
    level,
    buildings,
    buildingTiles: [...freed.values()],
    steps,
    levelTiles,
    cost: { demolish: buildings.length * CENTER_DEMOLISH, terraform: steps * PRICES.terraform },
  };
}

/** Why the tiles cannot take an underground center (undefined: they can): land with no subway track yet (what is above does not matter) */
export function subCenterBlocked(map: GameMap, x: number, y: number, tiles: [number, number][], occupied: (idx: number) => boolean): string | undefined {
  if (!map.inBounds(x, y)) return 'マップの範囲外です';
  for (const [tx, ty] of tiles) {
    if (!map.inBounds(tx, ty)) return 'マップの範囲外です';
    const i = map.idx(tx, ty);
    if (map.levelAt(tx, ty) === 0) return '水の下には造れません';
    if (!canDigAt(map, tx, ty)) return '出入口の真下には造れません';
    if (hasSub(map.subway.get(i))) return '地下鉄の線路と重なっています';
    if (occupied(i)) return '既存の駅・車両基地と重なっています';
  }
  return undefined;
}

/** Lay track k (the tiles must have been checked with planCenterSite or subCenterBlocked, and cleared as planned) */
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
