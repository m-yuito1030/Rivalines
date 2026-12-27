import { depotByShed } from '../render/depotShed';
import type { BulldozeKinds } from '../../shared/protocol';
import type { GameMap } from '../../shared/world/gameMap';
import type { Transit } from '../../shared/sim/network/transit';
import { FACILITY_TILE, facilityAt, facilityTileMap } from '../../shared/world/facilities';
import { airportAt, findTerminal } from '../../shared/world/airports';
import { fillerAnchorOffset, footprintOf } from '../../shared/world/buildings';
import { stationParts, stationTiles } from '../../shared/world/stations';
import { centerTiles } from '../../shared/world/vehicleCenter';
import { tr } from '../i18n';

/**
 * How many things that involve money or routes (stations, stops, waypoints, depots, facilities, airports) are inside the demolition area.
 * Used for the confirmation text before demolishing. Empty (no confirmation) if it is only roads, rails, signals, bridges, and town buildings.
 * Counted the same way as the server's demolition (only the company's own; other companies' things are not demolished, so they are not counted).
 */
export function bulldozeTargets(
  map: GameMap,
  transit: Transit,
  a: { x: number; y: number },
  b: { x: number; y: number },
  kinds: BulldozeKinds,
  me: number,
  under = false,
): string[] {
  const x0 = Math.max(0, Math.min(a.x, b.x));
  const x1 = Math.min(map.size - 1, Math.max(a.x, b.x));
  const y0 = Math.max(0, Math.min(a.y, b.y));
  const y1 = Math.min(map.size - 1, Math.max(a.y, b.y));
  const stops = new Set<number>(); // a station covers many tiles
  let waypoint = 0;
  const depots = new Set<number>(); // a vehicle center covers many tiles
  const airports = new Set<number>();
  const facs = new Set<number>();
  const grid = kinds.building ? facilityTileMap(map) : null;
  const layer = under ? true : undefined;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (kinds.stop) {
        for (const k of ['road', 'rail', 'air'] as const) {
          if (under && k !== 'rail') continue;
          const s = transit.stopAtTile(x, y, k, layer);
          if (s && !s.waypoint && (!s.owner || s.owner === me)) stops.add(s.id);
        }
      }
      if (kinds.waypoint) {
        const w = transit.stopAtTile(x, y, 'rail');
        if (w?.waypoint && (!w.owner || w.owner === me)) waypoint++;
      }
      if (kinds.depot) {
        const d = transit.depotAtTile(x, y, layer);
        if (d && (!d.owner || d.owner === me)) depots.add(d.id);
      }
      const port = kinds.airport ? airportAt(map, map.idx(x, y)) : null;
      if (port) airports.add(port.id);
      if (grid && map.building.get(map.idx(x, y)) === FACILITY_TILE) {
        const f = grid.get(map.idx(x, y));
        if (f && f.owner !== 'public' && ((f.owner ?? 'player') !== 'player' || f.playerId === undefined || f.playerId === me)) facs.add(f.id);
      }
    }
  }
  const out: string[] = [];
  if (stops.size) out.push(`${tr('停留所・駅')}${stops.size}`);
  if (waypoint) out.push(`${tr('経由点')}${waypoint}`);
  if (depots.size) out.push(`${tr('基地')}${depots.size}`);
  if (facs.size) out.push(`${tr('施設')}${facs.size}`);
  if (airports.size) out.push(`${tr('空港')}${airports.size}`);
  return out;
}

const NO_KINDS: BulldozeKinds = {
  road: false,
  rail: false,
  signal: false,
  stop: false,
  depot: false,
  waypoint: false,
  span: false,
  building: false,
  airport: false,
  subway: false,
};

/** The one thing a click with the demolish tool removes */
export interface ClickTarget {
  /** What to ask the server to remove (exactly one kind) */
  kinds: BulldozeKinds;
  /** The kind, and the name when it has one: "停留所・駅 (中央)" */
  label: string;
  /** The tiles it covers (for the highlight) */
  tiles: [number, number][];
  /** Where the thing is, when it is not on the clicked tile (a depot whose shed was clicked) */
  at?: { x: number; y: number };
  /** It involves money or routes: ask before removing it */
  confirm: boolean;
  /** Set when it cannot be removed: why (a message for the player) */
  blocked?: string;
}

/**
 * What a click on a tile removes: only the topmost thing there, so that the player need not choose a kind first.
 * What stands on a track or a road goes before the track or road itself. under: look only at the underground.
 */
export function clickTarget(map: GameMap, transit: Transit, x: number, y: number, me: number, under = false): ClickTarget | null {
  if (!map.inBounds(x, y)) return null;
  const i = map.idx(x, y);
  const here: [number, number][] = [[x, y]];
  const make = (kind: keyof BulldozeKinds, name: string, owner: number | undefined, tiles = here, own?: string): ClickTarget => ({
    kinds: { ...NO_KINDS, [kind]: true },
    label: own ? `${name} (${own})` : name,
    tiles,
    confirm: ['stop', 'waypoint', 'depot', 'airport'].includes(kind),
    ...(owner && owner !== me ? { blocked: tr('他社のものは撤去できません') } : {}),
  });

  // An airport goes as a whole, together with the stop and the hangars on it
  const port = under ? null : airportAt(map, i);
  if (port) {
    const term = findTerminal(map, x, y);
    const stop = term ? transit.stopAtTile(term.x, term.y, 'air') : undefined;
    return make(
      'airport',
      tr('空港'),
      stop?.owner,
      port.tiles.map((k) => [map.xOf(k), map.yOf(k)]),
      stop?.name,
    );
  }
  const stop = (under ? undefined : transit.stopAtTile(x, y, 'road')) ?? transit.stopAtTile(x, y, 'rail', under);
  if (stop && !(under && stop.waypoint)) {
    if (stop.waypoint) return make('waypoint', tr('経由点'), stop.owner, here, stop.name);
    // Of a station with several platform groups, only the clicked group goes
    const part = stop.station && stationParts(stop).find((p) => stationTiles(p).some(([tx, ty]) => tx === x && ty === y));
    return make('stop', tr('停留所・駅'), stop.owner, part ? stationTiles(part) : here, stop.name);
  }
  const depot = transit.depotAtTile(x, y, under) ?? depotByShed(map, transit, x, y, under);
  if (depot)
    return {
      ...make('depot', tr('基地'), depot.owner, depot.center ? centerTiles(depot.x, depot.y, depot.center) : here, depot.name),
      ...(depot.center ? {} : { at: { x: depot.x, y: depot.y } }),
    };
  if (under) return map.subway.get(i) & 0x80 ? make('subway', tr('地下鉄の線路'), map.subwayOwner.get(i)) : null;

  const infra = map.infraOwner.get(i);
  if (transit.signals.has(i)) return make('signal', tr('信号'), infra);
  if (map.hasSpan(i)) return make('span', tr('橋・トンネル'), map.over.get(i) ? map.overOwner.get(i) : infra);
  const b = map.building.get(i);
  if (b === FACILITY_TILE) {
    const f = facilityAt(map, x, y);
    if (!f) return null;
    const tiles: [number, number][] = [];
    for (let ty = f.y0; ty < f.y0 + f.h; ty++) for (let tx = f.x0; tx < f.x0 + f.w; tx++) tiles.push([tx, ty]);
    const target = { ...make('building', tr('施設'), (f.owner ?? 'player') === 'player' ? f.playerId : undefined, tiles, f.name), confirm: true };
    return f.owner === 'public' ? { ...target, blocked: tr('街の公共施設は撤去できません') } : target;
  }
  if (b) {
    // The anchor is the front tile of a 2x2 or 3x3 building; the rest lie behind it
    const [ox, oy] = (b & 3) === 0 ? fillerAnchorOffset(b) : [0, 0];
    const [ax, ay] = [x + ox, y + oy];
    const n = map.inBounds(ax, ay) ? footprintOf(map.building.get(map.idx(ax, ay))) : 1;
    const tiles: [number, number][] = [];
    for (let ty = 0; ty < n; ty++) for (let tx = 0; tx < n; tx++) tiles.push([ax - tx, ay - ty]);
    return make('building', tr('建物'), undefined, tiles);
  }
  if (map.rail.get(i)) return make('rail', tr('線路'), infra);
  if (map.road.get(i)) return make('road', tr('道路'), infra);
  return null;
}
