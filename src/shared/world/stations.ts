import { CONN } from './directions';
import type { GameMap } from './gameMap';
import { crossingOk } from './tileRules';
import { SPAN_VIADUCT } from './spans';
import { hasSub, isPortalRail, isPortalSubway, makeSub, subConn, subDepth, subBit, subwayCost } from './subway';
import kit from '../data/stationKit.json';

/**
 * Station design (0..99) = 5 roofs x 5 color schemes x 4 station buildings.
 * For number d: roof = d % 5, color scheme = floor(d/5) % 5, building = floor(d/25).
 */
export const STATION_DESIGN_COUNT = 100;

/**
 * New station designs (assembled from sprite tiles): numbers 100-179, 80 designs (20 base styles x 4 variants).
 * Style = floor((d-100)/4), variant = (d-100) % 4 (0 = standard, 1 = other color, 2 = dark, 3 = snow). 0-99 use the earlier drawing method (for stations in existing saves).
 */
export const STATION_KIT_BASE = 100;
export const STATION_KIT_COUNT = kit.styles.length;
/** Upper limit (exclusive) of station design numbers */
export const STATION_DESIGN_MAX = STATION_KIT_BASE + STATION_KIT_COUNT;
export const isKitDesign = (design: number): boolean => design >= STATION_KIT_BASE;
export const ROOF_STYLES = ['屋根なし(待合のみ)', '部分屋根', '全長屋根', 'ガラス大屋根', 'アーチ屋根'] as const;
export const BUILDING_STYLES = ['駅舎なし', '券売所', '駅舎', '大駅舎'] as const;
export interface StationPalette {
  name: string;
  slab: number;
  roof: number;
  post: number;
  wall: number;
  bldRoof: number;
}
export const STATION_PALETTES: StationPalette[] = [
  { name: 'ブルー', slab: 0xc8c3b8, roof: 0x2f7dd1, post: 0x6e7279, wall: 0xd8c9a8, bldRoof: 0x3b5f86 },
  { name: 'グリーン', slab: 0xbdc4b4, roof: 0x3f9a58, post: 0x5f6f62, wall: 0xe0dccb, bldRoof: 0x2e6b40 },
  { name: 'レッド', slab: 0xcbbfb4, roof: 0xc4473a, post: 0x7a6a66, wall: 0xe6d3bd, bldRoof: 0x7a3b32 },
  { name: 'グレー', slab: 0xd2d2d0, roof: 0x6c7480, post: 0x555a62, wall: 0xe9e9ea, bldRoof: 0x4a5058 },
  { name: 'ウッド', slab: 0xb9a88e, roof: 0x8b6b45, post: 0x6b5a46, wall: 0xcdb48f, bldRoof: 0x5c4630 },
];

export function designParts(design: number): { roof: number; palette: StationPalette; building: number } {
  const d = Math.max(0, Math.min(STATION_DESIGN_COUNT - 1, Math.floor(design) || 0));
  return { roof: d % 5, palette: STATION_PALETTES[Math.floor(d / 5) % 5], building: Math.floor(d / 25) };
}

/** Example: "Glass grand roof, blue, large station building" */
export function designName(design: number): string {
  if (isKitDesign(design)) return kit.styles[Math.min(STATION_KIT_COUNT - 1, design - STATION_KIT_BASE)].name;
  const { roof, palette, building } = designParts(design);
  return `${ROOF_STYLES[roof]}・${palette.name}・${BUILDING_STYLES[building]}`;
}
export const MAX_PLATFORM_LEN = 15;
export const MAX_TRACKS = 20;

/** The shape of a station (a group of platforms). design is 0..99 (above). Axis axis: 0 = north-south (long in +y) 1 = east-west (long in +x) */
export interface StationInfo {
  axis: 0 | 1;
  /** Platform length (tiles) */
  len: number;
  /** Number of platform tracks (number of parallel tracks) */
  tracks: number;
  design: number;
  /** Top-left (smallest x,y) tile */
  x0: number;
  y0: number;
  /** An underground station: its tracks are subway tracks at this depth (1-4) */
  under?: number;
}

export interface StationOptions {
  axis: 0 | 1;
  len: number;
  tracks: number;
  design: number;
}

/** A station with several platform groups: the main one (`station`) and the ones added to it later (`parts`) */
export interface HasStation {
  station?: StationInfo;
  parts?: StationInfo[];
}
/** Every platform group of a station (empty for a one-tile station) */
export const stationParts = (s: HasStation): StationInfo[] => (s.station ? [s.station, ...(s.parts ?? [])] : []);
/** Number of platform tracks of a station, counting all its groups */
export const stationTrackCount = (s: HasStation): number => stationParts(s).reduce((a, p) => a + p.tracks, 0);
/** Number of platform tiles of a station, counting all its groups */
export const stationTileCount = (s: HasStation): number => stationParts(s).reduce((a, p) => a + p.tracks * p.len, 0);

/** The tiles a platform group covers, as a rectangle (inclusive corners) */
export function stationRect(s: StationInfo): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: s.x0, y0: s.y0, x1: s.x0 + (s.axis === 1 ? s.len : s.tracks) - 1, y1: s.y0 + (s.axis === 1 ? s.tracks : s.len) - 1 };
}

/** How many empty tiles lie between two platform groups (0: they touch, edge to edge or at a corner) */
export function stationGap(a: StationInfo, b: StationInfo): number {
  const p = stationRect(a);
  const q = stationRect(b);
  const dx = Math.max(0, q.x0 - p.x1 - 1, p.x0 - q.x1 - 1);
  const dy = Math.max(0, q.y0 - p.y1 - 1, p.y0 - q.y1 - 1);
  return Math.max(dx, dy);
}

/** A new platform group this close (in empty tiles) to a station can be made part of it */
export const JOIN_RANGE = 4;

/** Tile coordinates of the i-th tile of track t */
export function stationTile(s: StationInfo, t: number, i: number): [number, number] {
  return s.axis === 1 ? [s.x0 + i, s.y0 + t] : [s.x0 + t, s.y0 + i];
}

/** Every tile of a station, all its groups */
export function allStationTiles(s: HasStation): [number, number][] {
  return stationParts(s).flatMap(stationTiles);
}

export function stationTiles(s: StationInfo): [number, number][] {
  const out: [number, number][] = [];
  for (let t = 0; t < s.tracks; t++) for (let i = 0; i < s.len; i++) out.push(stationTile(s, t, i));
  return out;
}

/** Connection bits along the axis (east-west = E|W, north-south = N|S) */
const axisBits = (axis: 0 | 1) => (axis === 1 ? CONN(1) | CONN(3) : CONN(0) | CONN(2));

export interface StationPlan {
  ok: boolean;
  reason?: string;
  info: StationInfo;
  tiles: [number, number][];
}

/**
 * Whether a station can be placed with (x0,y0) at the top left. Every tile must be land of the same height with no buildings, roads, airport, or bridges,
 * and the track must be absent or a straight line along the axis. occupied tells whether a tile is used by an existing station/waypoint.
 */
export function planStation(map: GameMap, x0: number, y0: number, o: StationOptions, occupied: (idx: number) => boolean): StationPlan {
  const len = Math.max(1, Math.min(MAX_PLATFORM_LEN, Math.floor(o.len)));
  const tracks = Math.max(1, Math.min(MAX_TRACKS, Math.floor(o.tracks)));
  const info: StationInfo = { axis: o.axis, len, tracks, design: Math.max(0, Math.min(STATION_DESIGN_MAX - 1, Math.floor(o.design) || 0)), x0, y0 };
  const tiles = stationTiles(info);
  const fail = (reason: string): StationPlan => ({ ok: false, reason, info, tiles });
  const ab = axisBits(o.axis);
  const lv = map.inBounds(x0, y0) ? map.levelAt(x0, y0) : 0;
  // A station on viaducts (for the maglev): every tile is a viaduct tile, with one viaduct per platform track, all at one height
  const decks = tiles.filter(([x, y]) => map.inBounds(x, y) && map.span.get(map.idx(x, y)) & SPAN_VIADUCT).map(([x, y]) => map.surfaceLevel(x, y));
  const onViaduct = decks.length > 0;
  for (const [x, y] of tiles) {
    if (!map.inBounds(x, y)) return fail('マップの範囲外です');
    if ((map.levelAt(x, y) !== lv && !onViaduct) || lv === 0) return fail('全タイルを同じ高さの陸地にしてください');
    const i = map.idx(x, y);
    const sp = map.span.get(i);
    if (map.over.get(i) & SPAN_VIADUCT) return fail('高架が線路や道路をまたぐ所には、駅を造れません');
    if (onViaduct) {
      if ((sp & SPAN_VIADUCT) === 0)
        return fail(tracks > 1 ? '高架の上に2番線以上の駅を置くには、番線と同じ数の高架を、すき間なく並べて架けてください' : '高架と地上にまたがる駅は造れません');
      if (map.surfaceLevel(x, y) !== decks[0]) return fail('高さの違う高架にまたがる駅は造れません');
    } else if (map.hasSpan(i)) return fail('建物・道路・空港・橋があります');
    if (map.surfaceBuildingAt(i) || map.road.get(i) || map.air.get(i)) return fail('建物・道路・空港・橋があります');
    if (isPortalSubway(map, i)) return fail('出入口の真上には造れません');
    if (occupied(i)) return fail('既存の駅・経由点と重なっています');
    const r = map.rail.get(i);
    if (r !== 0 && (r & ~ab) !== 0) return fail('既存の線路が分岐・交差しています(直線の線路のみ可)');
    if (!crossingOk(map.road.get(i), r)) return fail('道路と交差できません');
  }
  return { ok: true, info, tiles };
}

/** Lay the track of the station area (connect each platform track along the axis; connections outward are not included) */
export function layStationTracks(map: GameMap, s: StationInfo): void {
  const bits = (i: number) => (i > 0 ? (s.axis === 1 ? CONN(3) : CONN(0)) : 0) | (i < s.len - 1 ? (s.axis === 1 ? CONN(1) : CONN(2)) : 0);
  for (let t = 0; t < s.tracks; t++) {
    for (let i = 0; i < s.len; i++) {
      const [x, y] = stationTile(s, t, i);
      const k = map.idx(x, y);
      // A one-tile station gets no provisional connections at both ends, so only the direction is known (if no bit is set, give it the axis direction)
      map.rail.set(k, map.rail.get(k) | (s.len === 1 ? axisBits(s.axis) & (s.axis === 1 ? CONN(1) : CONN(0)) : bits(i)));
      map.touch(x, y);
    }
  }
}

/** Whether station options sent by a player are within the allowed ranges (the plan functions clamp, but the price must never be worked out from raw input) */
export function validStationOptions(o: unknown): o is StationOptions {
  if (!o || typeof o !== 'object') return false;
  const s = o as Record<string, unknown>;
  const within = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  return within(s.len, 1, MAX_PLATFORM_LEN) && within(s.tracks, 1, MAX_TRACKS) && (s.axis === 0 || s.axis === 1) && within(s.design, 0, STATION_DESIGN_MAX - 1);
}

/** The plan of an underground station: the tiles, the depth of its tracks, and how many of the tiles are new digging (those are paid for) */
export interface SubStationPlan extends StationPlan {
  depth: number;
  fresh: number;
}

/**
 * Whether an underground station can be placed with (x0,y0) at the top left. Every tile must be land (surface rail above is fine); a subway track already there must run straight along the axis,
 * and all the existing tracks must be at one depth (new tiles are dug at that depth, or at `depth` when nothing exists yet). Buildings, roads and bridges above do not matter.
 */
export function planSubStation(map: GameMap, x0: number, y0: number, o: StationOptions, depth: number, occupied: (idx: number) => boolean): SubStationPlan {
  const len = Math.max(1, Math.min(MAX_PLATFORM_LEN, Math.floor(o.len)));
  const tracks = Math.max(1, Math.min(MAX_TRACKS, Math.floor(o.tracks)));
  const info: StationInfo = { axis: o.axis, len, tracks, design: Math.max(0, Math.min(STATION_DESIGN_MAX - 1, Math.floor(o.design) || 0)), x0, y0 };
  const tiles = stationTiles(info);
  let found = 0;
  let fresh = 0;
  const fail = (reason: string): SubStationPlan => ({ ok: false, reason, info, tiles, depth: found || depth, fresh });
  const ab = axisBits(o.axis);
  for (const [x, y] of tiles) {
    if (!map.inBounds(x, y)) return fail('マップの範囲外です');
    if (map.levelAt(x, y) === 0) return fail('水の下には造れません');
    const i = map.idx(x, y);
    if (isPortalRail(map, i)) return fail('出入口の真下には造れません');
    if (occupied(i)) return fail('既存の駅・経由点と重なっています');
    const v = map.subway.get(i);
    if (!hasSub(v)) {
      fresh++;
      continue;
    }
    const c = subConn(v);
    if ((c & 0xf0) !== 0 || (c & ~ab) !== 0) return fail('地下鉄の線路が、駅の向きにまっすぐではありません');
    if (found && subDepth(v) !== found) return fail('地下鉄の深さがそろっていません');
    found = subDepth(v);
  }
  const d = found || Math.max(1, Math.min(4, Math.round(depth) || 1));
  info.under = d;
  return { ok: true, info, tiles, depth: d, fresh };
}

/** Cost of digging the new tiles of an underground station */
export const subStationDigCost = (p: SubStationPlan): number => p.fresh * subwayCost(p.depth);

/** Lay the subway track of an underground station (like layStationTracks, but in the subway layer; tiles already there keep their links and owner) */
export function layUnderStationTracks(map: GameMap, s: StationInfo, owner = 0): void {
  const depth = s.under ?? 1;
  const bits = (i: number) => (i > 0 ? (s.axis === 1 ? CONN(3) : CONN(0)) : 0) | (i < s.len - 1 ? (s.axis === 1 ? CONN(1) : CONN(2)) : 0);
  const along = s.axis === 1 ? CONN(1) : CONN(0);
  for (let t = 0; t < s.tracks; t++) {
    for (let i = 0; i < s.len; i++) {
      const [x, y] = stationTile(s, t, i);
      const k = map.idx(x, y);
      let v = map.subway.get(k);
      if (!hasSub(v)) {
        v = makeSub(0, depth);
        if (owner) map.subwayOwner.set(k, owner);
      }
      const b = s.len === 1 ? along : bits(i);
      let add = 0;
      for (let d = 0; d < 4; d++) if (b & CONN(d)) add |= subBit(d);
      map.subway.set(k, v | add);
      map.touch(x, y);
    }
  }
  map.subwayVer++;
}
