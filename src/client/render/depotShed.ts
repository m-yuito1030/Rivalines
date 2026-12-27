import type { Depot, Transit } from '../../shared/sim/network/transit';
import { CONN, DX8, DY8 } from '../../shared/world/directions';
import type { GameMap } from '../../shared/world/gameMap';
import { SPAN_VIADUCT } from '../../shared/world/spans';

/** Where the shed of a depot is drawn. The depot itself stays on its own tile */
export interface ShedPlace {
  /** The tile that counts as the shed for clicks */
  x: number;
  y: number;
  /** Centre of the shed (tile units), the unit vector pointing out of its door, and its length along that vector and its width */
  u: number;
  v: number;
  dx: number;
  dy: number;
  len: number;
  wid: number;
  /** The track or road runs into the shed (false: the shed stands beside it) */
  over: boolean;
}

/** How far from the depot the end of the track is looked for (a siding is at most this long) */
const MAX_WALK = 40;

/** The dead end of the plain track on which the depot stands, and the direction (0..7) from it back along the track. The nearer one if both ends are dead */
function trackEnd(m: GameMap, t: Transit, d: Depot): { node: number; dir: number } | null {
  const home = t.nodeOf(d);
  const next = (n: number, skip: number) => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ k, to: m.railNext(n, k) })).filter((e) => e.to >= 0 && e.to !== skip);
  const around = next(home, -1);
  if (around.length === 1) return { node: home, dir: around[0].k };
  if (around.length !== 2) return null;
  let best: { node: number; dir: number; far: number } | null = null;
  for (const first of around) {
    let prev = home;
    let cur = first.to;
    for (let far = 1; far <= MAX_WALK; far++) {
      const x = m.xOf(cur);
      const y = m.yOf(cur);
      const under = m.isUnderNode(cur);
      const span = m.spanAt(cur);
      if (t.stopAtTile(x, y, 'rail', under) || t.depotAtTile(x, y, under) || (span && !(span & SPAN_VIADUCT))) break;
      const on = next(cur, prev);
      if (!on.length) {
        const dir = next(cur, -1)[0]?.k;
        if (dir !== undefined && (!best || far < best.far)) best = { node: cur, dir, far };
        break;
      }
      if (on.length > 1) break; // a junction
      prev = cur;
      cur = on[0].to;
    }
  }
  return best;
}

/** Nothing stands on the tile, and it is level with the depot's: a shed may reach onto it */
function free(m: GameMap, d: Depot, x: number, y: number): boolean {
  if (!m.inBounds(x, y)) return false;
  const i = m.idx(x, y);
  return !m.building.get(i) && !m.road.get(i) && !m.rail.get(i) && !m.air.get(i) && !m.hasSpan(i) && m.surfaceLevel(x, y) === m.surfaceLevel(d.x, d.y);
}

/**
 * A train shed stands over the dead end of its track. A bus garage stands over the end of a dead-end road; beside any other road it stands at a right angle
 * to it, with the door to the road. null = neither fits (a depot on a through track, or in the middle of a crossing): the shed is drawn along the track or road.
 */
export function shedPlace(m: GameMap, t: Transit, d: Depot): ShedPlace | null {
  if (d.center || d.kind === 'air') return null;
  const over = (x: number, y: number, k: number, wid: number): ShedPlace => {
    const l = Math.hypot(DX8[k], DY8[k]);
    const dx = DX8[k] / l;
    const dy = DY8[k] / l;
    return { x, y, u: x + 0.5 - dx * 0.08, v: y + 0.5 - dy * 0.08, dx, dy, len: 0.8, wid, over: true };
  };
  if (d.kind === 'rail') {
    const end = trackEnd(m, t, d);
    return end && over(m.xOf(end.node), m.yOf(end.node), end.dir, 0.5);
  }
  const road = m.road.get(d.idx);
  const arms = [0, 1, 2, 3].filter((k) => road & CONN(k));
  if (arms.length === 1) return over(d.x, d.y, arms[0], 0.76);
  // Sides without a road, those behind the road first (the door then faces the viewer), and an empty neighbour before a built-up one
  const sides = [0, 3, 1, 2].filter((k) => !arms.includes(k));
  if (!sides.length) return null;
  const open = sides.find((k) => free(m, d, d.x + DX8[k], d.y + DY8[k]));
  const k = open ?? sides[0];
  const len = open === undefined ? 0.22 : 0.6;
  const at = 0.28 + len / 2; // from the outer edge of the sidewalk
  return { x: d.x, y: d.y, u: d.x + 0.5 + DX8[k] * at, v: d.y + 0.5 + DY8[k] * at, dx: -DX8[k] || 0, dy: -DY8[k] || 0, len, wid: 0.46, over: false };
}

/** The depot whose shed stands on this tile, when the depot itself is on another one */
export function depotByShed(m: GameMap, t: Transit, x: number, y: number, under: boolean): Depot | undefined {
  for (const d of t.depots.values()) {
    if (d.kind !== 'rail' || d.center || !!d.under !== under || Math.max(Math.abs(d.x - x), Math.abs(d.y - y)) > MAX_WALK) continue;
    const p = shedPlace(m, t, d);
    if (p && p.x === x && p.y === y) return d;
  }
  return undefined;
}
