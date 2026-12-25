import type { Transit, Vehicle } from '../../shared/sim/network/transit';

/**
 * Find the vehicle on screen tile (x,y) (a train counts if any part of the body is on it; otherwise up to the neighbouring tile). null if none.
 * under: only what the view shows (true: trains in the subway, false: everything on the surface). Left out: both
 */
export function findVehicle(transit: Transit, size: number, x: number, y: number, tol = 1, under?: boolean): Vehicle | null {
  let best: { v: Vehicle; d: number } | null = null;
  const consider = (v: Vehicle, tx: number, ty: number) => {
    const d = Math.max(Math.abs(tx - x), Math.abs(ty - y));
    if (d <= tol && (!best || d < best.d)) best = { v, d };
  };
  for (const v of transit.vehicles) {
    if (v.mode === 'rail') {
      // Trail entries are rail nodes: subway ones are offset by size*size, bridge decks by 2*size*size
      for (const i of v.trail) if (under === undefined || (i >= size * size && i < 2 * size * size) === under) consider(v, i % size, Math.floor(i / size) % size);
    } else if (under) {
      continue;
    } else if (v.mode === 'air') {
      const p = transit.planePos(v);
      consider(v, Math.floor(p.x), Math.floor(p.y));
    } else if (v.path.length) {
      const p = transit.position(v);
      consider(v, Math.floor(p.x), Math.floor(p.y));
    }
  }
  return best ? (best as { v: Vehicle }).v : null;
}
