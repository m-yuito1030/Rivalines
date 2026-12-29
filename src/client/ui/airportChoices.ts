import type { Stop, Transit } from '../../shared/sim/network/transit';
import type { Town } from '../../shared/world/town';

export interface AirportChoice {
  stop: Stop;
  /** Tiles from the airport chosen last (0 = none chosen, or this one) */
  dist: number;
  /** The nearest town, for an airport whose name does not say it (those out of reach of any town are only numbered) */
  near: string;
}

function nearestTown(towns: readonly Pick<Town, 'name' | 'x' | 'y'>[], s: Stop): string {
  let best = '';
  let bd = Infinity;
  for (const t of towns) {
    const d = Math.hypot(t.x - s.x, t.y - s.y);
    if (d < bd) {
      bd = d;
      best = t.name;
    }
  }
  return s.name.includes(best) ? '' : best;
}

/**
 * The airports a company can put on a route: its own, and those it may use.
 * With `from` (the airport chosen last) the nearest comes first, with its distance in tiles; otherwise they are in order of name.
 */
export function airportChoices(transit: Transit, towns: readonly Pick<Town, 'name' | 'x' | 'y'>[], me: number, from?: number): AirportChoice[] {
  const at = from === undefined ? undefined : transit.stops.get(from);
  return [...transit.stops.values()]
    .filter((s) => s.kind === 'air' && !s.waypoint && transit.mayUse(s, me))
    .map((stop) => ({ stop, dist: at ? Math.round(Math.hypot(stop.x - at.x, stop.y - at.y)) : 0, near: nearestTown(towns, stop) }))
    .sort((a, b) => a.dist - b.dist || a.stop.name.localeCompare(b.stop.name, 'ja', { numeric: true }));
}
