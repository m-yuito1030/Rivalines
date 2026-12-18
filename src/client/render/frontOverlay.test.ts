import { describe, expect, it } from 'vitest';
import { FrontOverlay } from './frontOverlay';
import { GameMap } from '../../shared/world/gameMap';
import { Transit } from '../../shared/sim/network/transit';
import { CONN } from '../../shared/world/directions';
import type { Facility } from '../../shared/world/facilities';

const view = { left: -2000, right: 2000, top: -2000, bottom: 2000, zoom: 1 };

function setup(x = 8, y = 8, road = CONN(3)) {
  const map = new GameMap(32, 1, new Uint8Array(32 * 32).fill(128));
  const transit = new Transit(map);
  map.road.set(map.idx(x, y), road);
  const stop = transit.addStop(x, y)!;
  return { map, transit, stop, overlay: new FrontOverlay(map, transit) };
}

describe('bus stop foreground occlusion', () => {
  it.each([CONN(0), CONN(1), CONN(2), CONN(3), CONN(0) | CONN(2), CONN(1) | CONN(3), 15])('includes only buildings in front, regardless of road shape (%i)', (road) => {
    const { map, overlay } = setup(8, 8, road);
    const front = [map.idx(9, 8), map.idx(8, 9)];
    const back = [map.idx(7, 8), map.idx(8, 7)];
    for (const k of [...front, ...back]) map.building.set(k, 1);
    overlay.computeStatic(view);
    expect(overlay['staticFront']).toEqual(expect.arrayContaining(front));
    expect(overlay['staticFront']).not.toEqual(expect.arrayContaining(back));
    expect(overlay['staticFront']).toHaveLength(2);
  });

  it('includes sprite facilities in front but not behind the stop, and clears them when the stop is removed', () => {
    const { map, transit, stop, overlay } = setup();
    const front: Facility = { id: 1, name: 'School', type: 'school', x0: 9, y0: 8, w: 1, h: 1, size: 'S', design: 0 };
    const back: Facility = { ...front, id: 2, x0: 7 };
    map.facilities.push(front, back);
    overlay.computeStatic(view);
    expect(overlay['staticFacs']).toEqual([front]);
    transit.removeStop(stop.id);
    overlay.computeStatic(view);
    expect(overlay['staticFront']).toEqual([]);
    expect(overlay['staticFacs']).toEqual([]);
  });

  it('handles a stop on the map edge and does not include off-screen stops', () => {
    const { map, overlay } = setup(0, 0);
    const front = map.idx(1, 0);
    map.building.set(front, 1);
    overlay.computeStatic(view);
    expect(overlay['staticFront']).toEqual([front]);
    overlay.computeStatic({ left: 5000, right: 6000, top: 5000, bottom: 6000, zoom: 1 });
    expect(overlay['staticFront']).toEqual([]);
  });
});
