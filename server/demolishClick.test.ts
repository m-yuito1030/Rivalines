import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { makeBuilding } from '../src/shared/world/buildings';
import { bulldozeTargets, clickTarget } from '../src/client/app/bulldozeTargets';
import { execute } from './commands/index';

function world() {
  const map = new GameMap(128, 1, new Uint8Array(128 * 128).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true });
  for (let i = 0; i < map.size * map.size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  sim.setOnline([1, 2]);
  sim.playerCompany(1).cash = 1_000_000_000;
  sim.playerCompany(2).cash = 1_000_000_000;
  return sim;
}
const aim = (sim: Simulation, x: number, y: number, who = 1, under = false) => clickTarget(sim.map, sim.transit, x, y, who, under);
/** Click like the client does: ask what is there, then send only that kind */
const click = (sim: Simulation, x: number, y: number, under = false) => {
  const t = aim(sim, x, y, 1, under)!;
  return execute(sim, 1, { t: 'bulldoze', a: { x, y }, b: { x, y }, kinds: t.kinds, ...(under ? { under: true } : {}) });
};
const station = (sim: Simulation, x: number, y: number, tracks = 2) => execute(sim, 1, { t: 'place', tool: 'station', x, y, opts: { axis: 1, len: 4, tracks, design: 100 } });

describe('demolishing with a click', () => {
  it('takes the bus stop first, and the road under it with the next click', () => {
    const sim = world();
    execute(sim, 1, { t: 'build', tool: 'road', a: { x: 20, y: 20 }, b: { x: 26, y: 20 } });
    expect(execute(sim, 1, { t: 'place', tool: 'stop', x: 23, y: 20 }).ok).toBe(true);
    expect(aim(sim, 23, 20)).toMatchObject({ confirm: true, kinds: { stop: true, road: false } });
    click(sim, 23, 20);
    expect(sim.transit.stops.size).toBe(0);
    expect(sim.map.road.get(sim.map.idx(23, 20))).not.toBe(0);
    expect(aim(sim, 23, 20)).toMatchObject({ confirm: false, kinds: { stop: false, road: true } });
    click(sim, 23, 20);
    expect(sim.map.road.get(sim.map.idx(23, 20))).toBe(0);
    expect(aim(sim, 23, 20)).toBeNull();
  });

  it('outlines a whole station and counts it once in a drag', () => {
    const sim = world();
    expect(station(sim, 60, 60).ok).toBe(true);
    const s = [...sim.transit.stops.values()][0];
    const t = aim(sim, s.x, s.y)!;
    expect(t.tiles).toHaveLength(8);
    expect(t.label).toContain(s.name);
    const all = { road: true, rail: true, signal: true, stop: true, depot: true, waypoint: true, span: true, building: false, airport: false };
    const parts = bulldozeTargets(sim.map, sim.transit, { x: 50, y: 50 }, { x: 70, y: 70 }, all, 1);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatch(/\D1$/);
    click(sim, s.x, s.y);
    expect(sim.transit.stops.size).toBe(0);
  });

  it("refuses another company's things and the town's public facilities", () => {
    const sim = world();
    expect(station(sim, 60, 60).ok).toBe(true);
    const s = [...sim.transit.stops.values()][0];
    expect(aim(sim, s.x, s.y, 1)!.blocked).toBeUndefined();
    expect(aim(sim, s.x, s.y, 2)!.blocked).toBeTruthy();
  });

  it('removes the own facility and asks first; a public one is refused', () => {
    const sim = world();
    expect(execute(sim, 1, { t: 'place', tool: 'park', x: 80, y: 80 }).ok).toBe(true);
    const f = sim.map.facilities[0];
    const t = aim(sim, f.x0, f.y0)!;
    expect(t).toMatchObject({ confirm: true, kinds: { building: true } });
    expect(t.tiles).toHaveLength(f.w * f.h);
    expect(aim(sim, f.x0, f.y0, 2)!.blocked).toBeTruthy();
    f.owner = 'public';
    expect(aim(sim, f.x0, f.y0)!.blocked).toBeTruthy();
    f.owner = 'player';
    click(sim, f.x0, f.y0);
    expect(sim.map.facilities).toHaveLength(0);
  });

  it('removes a town building without asking', () => {
    const sim = world();
    const i = sim.map.idx(30, 30);
    sim.map.building.set(i, makeBuilding(1, 0, false));
    expect(aim(sim, 30, 30)).toMatchObject({ confirm: false, tiles: [[30, 30]] });
    click(sim, 30, 30);
    expect(sim.map.building.get(i)).toBe(0);
  });

  it('underground, sees only the subway', () => {
    const sim = world();
    execute(sim, 1, { t: 'build', tool: 'road', a: { x: 40, y: 40 }, b: { x: 46, y: 40 } });
    execute(sim, 1, { t: 'build', tool: 'subway', a: { x: 40, y: 40 }, b: { x: 46, y: 40 }, z: [1, 1] });
    expect(aim(sim, 43, 40)!.kinds.road).toBe(true);
    expect(aim(sim, 43, 40, 1, true)!.kinds.subway).toBe(true);
    click(sim, 43, 40, true);
    expect(aim(sim, 43, 40, 1, true)).toBeNull();
    expect(sim.map.road.get(sim.map.idx(43, 40))).not.toBe(0);
  });
});
