import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { execute } from './commands/index';

/** A road, a dead-end spur with a depot, and a route between two stops */
function setup() {
  const map = new GameMap(128, 1, new Uint8Array(128 * 128).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true });
  for (let i = 0; i < map.size * map.size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  sim.setOnline([1]);
  execute(sim, 1, { t: 'build', tool: 'road', a: { x: 90, y: 100 }, b: { x: 120, y: 100 } });
  execute(sim, 1, { t: 'build', tool: 'road', a: { x: 100, y: 100 }, b: { x: 100, y: 106 } });
  const a = execute(sim, 1, { t: 'ensureStop', x: 92, y: 100, kind: 'road' });
  const b = execute(sim, 1, { t: 'ensureStop', x: 118, y: 100, kind: 'road' });
  const rt = execute(sim, 1, { t: 'routeCreate', stops: [a.id!, b.id!] });
  const dp = execute(sim, 1, { t: 'place', tool: 'depot', x: 100, y: 104 });
  return { sim, rt: rt.id!, dp: dp.id! };
}

describe('depot siding commands', () => {
  it('buyStock parks a vehicle and assignStock sends it out; another company cannot use it', () => {
    const { sim, rt, dp } = setup();
    const m = sim.transit.routes.get(rt)!.modelId;
    const cash = sim.playerCompany(1).cash;
    const buy = execute(sim, 1, { t: 'buyStock', depotId: dp, modelId: m, cars: 1 });
    expect(buy.ok).toBe(true);
    expect(sim.playerCompany(1).cash).toBeLessThan(cash);
    expect(sim.transit.depots.get(dp)!.stock).toHaveLength(1);
    const stockId = buy.id!;
    expect(execute(sim, 2, { t: 'assignStock', depotId: dp, stockId, routeId: rt }).ok).toBe(false);
    const out = execute(sim, 1, { t: 'assignStock', depotId: dp, stockId, routeId: rt });
    expect(out.ok).toBe(true);
    expect(sim.transit.depots.get(dp)!.stock).toHaveLength(0);
    expect(sim.transit.vehicles.filter((v) => v.routeId === rt)).toHaveLength(1);
  });
  it('buyVehicle without a depot picks the nearest depot of its own company, not a nearer one that belongs to another', () => {
    const { sim, rt, dp } = setup();
    const own = sim.transit.depots.get(dp)!;
    expect(own.owner).toBe(1);
    // Another company's depot sits right next to the route's first stop, closer than the player's own
    const other = { ...own, id: 9999, x: 92, y: 101, owner: 2 };
    sim.transit.depots.set(other.id, other);
    expect(sim.transit.nearestDepot(rt)!.id).toBe(other.id);
    expect(sim.transit.nearestDepot(rt, 1)!.id).toBe(dp);
    const m = sim.transit.routes.get(rt)!.modelId;
    const r = execute(sim, 1, { t: 'buyVehicle', routeId: rt, modelId: m, cars: 1 });
    expect(r.ok).toBe(true);
  });
  it('routeService uses parked vehicles before buying new ones', () => {
    const { sim, rt, dp } = setup();
    const m = sim.transit.routes.get(rt)!.modelId;
    for (let i = 0; i < 2; i++) execute(sim, 1, { t: 'buyStock', depotId: dp, modelId: m, cars: 1 });
    const r = execute(sim, 1, { t: 'routeService', routeId: rt, interval: 10, first: 360, last: null });
    expect(r.ok).toBe(true);
    const n = sim.transit.service.count(sim.transit.routes.get(rt)!);
    expect(n).toBeGreaterThanOrEqual(2);
    expect(sim.transit.depots.get(dp)!.stock).toHaveLength(0);
  });
  it('removing a depot pays back the parked vehicles', () => {
    const { sim, dp } = setup();
    execute(sim, 1, { t: 'buyStock', depotId: dp, modelId: 'bus-s', cars: 1 });
    const before = sim.playerCompany(1).cash;
    expect(execute(sim, 1, { t: 'tx', m: 'removeDepot', a: [dp] }).ok).toBe(true);
    expect(sim.playerCompany(1).cash).toBeGreaterThan(before);
  });
});
