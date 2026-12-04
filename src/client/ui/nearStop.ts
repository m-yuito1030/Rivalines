import type { Stop, Transit } from '../../shared/sim/network/transit';

/** Neighbouring tiles, edge neighbours first, then the corners */
const AROUND = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
] as const;

/**
 * While a bus route is being drawn: a click just beside one of the company's own bus stops means that stop.
 * Without this, missing the post by a few pixels buys a second stop right next to the first.
 */
export function nearStop(transit: Transit, x: number, y: number, me: number): Stop | undefined {
  if (transit.stopAtTile(x, y, 'road')) return undefined; // the clicked tile has its own stop
  for (const [dx, dy] of AROUND) {
    const s = transit.stopAtTile(x + dx, y + dy, 'road');
    if (s && !s.waypoint && (!me || s.owner === me)) return s;
  }
  return undefined;
}
