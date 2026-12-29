import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/shared/sim/simulation';
import { AIRPORT_PRICES } from '../src/shared/sim/economy/economy';
import { AIRPORT_DESIGNS, AIRPORT_SIZES } from '../src/shared/world/airportLayout';
import { airportAt } from '../src/shared/world/airports';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { GameMap } from '../src/shared/world/gameMap';
import { execute } from './commands/index';

function world() {
  const size = 256;
  const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true });
  for (let i = 0; i < size * size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  sim.setOnline([1]);
  sim.playerCompany(1).cash = 1e12;
  return sim;
}

describe('空港と格納庫', () => {
  it('どの大きさ・デザイン・向きでも、建てたときに自社の格納庫が1つ使える。払うのは空港の値段だけ', () => {
    for (const size of AIRPORT_SIZES)
      for (let design = 0; design < AIRPORT_DESIGNS; design++)
        for (const axis of ['x', 'y'] as const) {
          const sim = world();
          const cash = sim.playerCompany(1).cash;
          const r = execute(sim, 1, { t: 'place', tool: 'airport', x: 40, y: 40, air: { size, axis, design } });
          expect(r.ok, r.msg).toBe(true);
          const depots = [...sim.transit.depots.values()];
          expect(depots, `${size} ${design} ${axis}`).toHaveLength(1);
          expect(depots[0]).toMatchObject({ kind: 'air', owner: 1 });
          expect(airportAt(sim.map, sim.map.idx(40, 40))!.hangars).toContain(depots[0].idx);
          expect(cash - sim.playerCompany(1).cash).toBe(AIRPORT_PRICES[size]);
        }
  });

  it('建ててすぐに、路線を作って飛行機を買える。空港を撤去すると格納庫もなくなる', () => {
    const sim = world();
    const build = (x: number) => execute(sim, 1, { t: 'place', tool: 'airport', x, y: 40, air: { size: 'S', axis: 'x' } }).id!;
    const route = execute(sim, 1, { t: 'routeCreate', stops: [build(20), build(120)] });
    expect(route.ok, route.msg).toBe(true);
    const depot = [...sim.transit.depots.values()][0];
    const buy = execute(sim, 1, { t: 'buyVehicle', depotId: depot.id, routeId: route.id!, modelId: 'air-s', cars: 1 });
    expect(buy.ok, buy.msg).toBe(true);
    const only = { road: false, rail: false, signal: false, stop: true, depot: true, waypoint: false, span: false, building: false, airport: true, subway: false };
    execute(sim, 1, { t: 'bulldoze', a: { x: 118, y: 38 }, b: { x: 135, y: 50 }, kinds: only });
    expect(sim.transit.depots.size).toBe(1);
  });
});
