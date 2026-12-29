/** Where a vehicle is on its route, for the line map of the stream's train display */
import type { Order, Stop, Vehicle } from '../../shared/sim/network/types';

/** The most stations shown at once */
export const SHOWN = 7;
/** Tiles left to the next stop from which it is "arriving" */
const NEAR = { road: 5, rail: 12, air: 40 } as const;

export type Phase = 'stopped' | 'next' | 'arriving';
export interface LineMap {
  phase: Phase;
  /** Stations from left to right. While moving, the first is the one it left; the next stop follows it */
  stops: Stop[];
  /** How far it is between the first two (0 to 1) */
  progress: number;
  /** The station the large text is about */
  target: Stop;
}

export function lineMap(v: Pick<Vehicle, 'order' | 'state' | 'path' | 'pi' | 't' | 'mode'>, orders: readonly Order[], stopOf: (id: number) => Stop | undefined): LineMap | null {
  const n = orders.length;
  const calls = (i: number): Stop | null => {
    const s = stopOf(orders[i].stopId);
    return s && !orders[i].pass && !s.waypoint ? s : null;
  };
  // Every stop from the vehicle's own order onwards, once around the route
  const ahead: Stop[] = [];
  for (let k = 0; k < n; k++) {
    const s = calls((v.order + k) % n);
    if (s) ahead.push(s);
  }
  if (!ahead.length) return null;
  const target = ahead[0];
  if (v.state === 'load') return { phase: 'stopped', stops: ahead.slice(0, SHOWN), progress: 0, target };
  // Going round, the last of them is the station it has just left
  const stops = ahead.length > 1 ? [ahead[ahead.length - 1], ...ahead.slice(0, -1)] : ahead;
  const whole = v.path.length - 1;
  const left = whole - v.pi - v.t;
  return {
    phase: v.mode !== 'air' && left <= NEAR[v.mode] ? 'arriving' : 'next',
    stops: stops.slice(0, SHOWN),
    progress: whole > 0 ? Math.min(1, Math.max(0, 1 - left / whole)) : 0,
    target,
  };
}
