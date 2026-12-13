import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { connectRail } from '../src/shared/world/rails';
import { layNewSubway } from '../src/shared/world/subway';
import { CENTER_MAX_TRACKS, centerCost, centerTile, centerTiles, trackCost } from '../src/shared/world/vehicleCenter';
import { execute } from './commands/index';

const MODEL = 'mirai8000';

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
  sim.setOnline([1]);
  sim.playerCompany(1).cash = 100_000_000;
  return sim;
}

/** A line with two stations that ends at the entrance of a center, built in the given direction, on the surface or in the subway */
function setup(rot: number, under: boolean, tracks = 3, cars = 4) {
  const sim = world();
  const map = sim.map;
  const ent = { x: 64, y: 64 };
  const at = (u: number) => centerTile(ent.x, ent.y, rot, u, 0);
  const built = execute(sim, 1, { t: 'buildCenter', ...ent, shape: { rot, tracks, cars }, under, z: 1 });
  expect(built.msg).toBeDefined();
  expect(built.ok).toBe(true);
  const [fx, fy] = at(-40);
  if (under) layNewSubway(map, { x: fx, y: fy }, ent, 1, 1, { afford: () => true, pay: () => true, msg: () => {}, owner: 1 });
  else for (let u = -40; u < 0; u++) expect(connectRail(map, ...at(u), rot)).toBe(true);
  const station = (u: number) => {
    const [ax, ay] = at(u);
    const [bx, by] = at(u + 3);
    const o = { axis: (rot % 2 === 1 ? 1 : 0) as 0 | 1, len: 4, tracks: 1, design: 0 };
    sim.transit.actor = 1;
    const r = sim.transit.addStation(Math.min(ax, bx), Math.min(ay, by), o, under ? 1 : undefined);
    sim.transit.actor = 0;
    expect(r.reason).toBeUndefined();
    return r.stop!.id;
  };
  const rt = execute(sim, 1, { t: 'routeCreate', stops: [station(-36), station(-14)] });
  expect(rt.ok).toBe(true);
  return { sim, id: built.id!, rt: rt.id!, ent };
}

const run = (sim: Simulation, ticks: number) => {
  for (let i = 0; i < ticks; i++) sim.transit.step(++sim.tick);
};

describe('vehicle center', () => {
  for (const under of [false, true])
    for (const rot of [0, 1, 2, 3])
      it(`a train parks, leaves, runs and comes back (rot ${rot}, ${under ? 'subway' : 'surface'})`, () => {
        const { sim, id, rt } = setup(rot, under);
        const d = sim.transit.depots.get(id)!;
        const buy = execute(sim, 1, { t: 'buyStock', depotId: id, modelId: MODEL, cars: 4 });
        expect(buy.ok).toBe(true);
        const out = execute(sim, 1, { t: 'assignStock', depotId: id, stockId: buy.id!, routeId: rt });
        expect(out.msg).toBeDefined();
        expect(out.ok).toBe(true);
        expect(d.stock).toHaveLength(0);
        const seen = new Set<number>();
        for (let i = 0; i < 3000 && seen.size < 2; i++) {
          run(sim, 1);
          const stop = sim.transit.vehicles[0].lastStop;
          if (stop !== undefined) seen.add(stop);
        }
        expect(seen.size).toBe(2);
        expect(execute(sim, 1, { t: 'toDepot', vehicleId: sim.transit.vehicles[0].id }).ok).toBe(true);
        run(sim, 3000);
        expect(sim.transit.vehicles).toHaveLength(0);
        expect(d.stock).toHaveLength(1);
        // and it can go out again
        expect(execute(sim, 1, { t: 'assignStock', depotId: id, stockId: d.stock![0].id, routeId: rt }).ok).toBe(true);
      });

  it('holds one train per track, no longer than the tracks', () => {
    const { sim, id } = setup(1, false, 2, 4);
    const buy = (cars: number) => execute(sim, 1, { t: 'buyStock', depotId: id, modelId: MODEL, cars }).ok;
    expect(buy(6)).toBe(false);
    expect(buy(4)).toBe(true);
    expect(buy(4)).toBe(true);
    expect(buy(4)).toBe(false);
    expect(sim.transit.depots.get(id)!.stock!.map((s) => s.slot)).toEqual([0, 1]);
  });

  it('tracks can be added up to 20 and taken up again while free', () => {
    const { sim, id } = setup(1, false, 1, 4);
    const co = sim.playerCompany(1);
    const cash = co.cash;
    for (let n = 1; n < CENTER_MAX_TRACKS; n++) expect(execute(sim, 1, { t: 'centerTracks', depotId: id, delta: 1 }).ok).toBe(true);
    expect(cash - co.cash).toBe(19 * trackCost(4, false));
    expect(execute(sim, 1, { t: 'centerTracks', depotId: id, delta: 1 }).ok).toBe(false);
    for (let n = CENTER_MAX_TRACKS; n > 1; n--) expect(execute(sim, 1, { t: 'centerTracks', depotId: id, delta: -1 }).ok).toBe(true);
    expect(execute(sim, 1, { t: 'centerTracks', depotId: id, delta: -1 }).ok).toBe(false);
    execute(sim, 1, { t: 'buyStock', depotId: id, modelId: MODEL, cars: 4 });
    expect(sim.transit.depots.get(id)!.center!.tracks).toBe(1);
  });

  it('cannot be built over buildings, and underground it can', () => {
    const sim = world();
    const shape = { rot: 1, tracks: 4, cars: 10 };
    sim.map.building.set(sim.map.idx(68, 65), 3);
    expect(execute(sim, 1, { t: 'buildCenter', x: 64, y: 64, shape }).ok).toBe(false);
    const cash = sim.playerCompany(1).cash;
    expect(execute(sim, 1, { t: 'buildCenter', x: 64, y: 64, shape, under: true, z: 2 }).ok).toBe(true);
    expect(cash - sim.playerCompany(1).cash).toBe(centerCost(shape, true));
    expect(centerCost(shape, false)).toBe(800_000);
  });

  it('is removed as a whole, and not while a train is parked there', () => {
    const { sim, id, ent } = setup(1, false);
    const d = sim.transit.depots.get(id)!;
    const tiles = centerTiles(d.x, d.y, d.center!);
    const kinds = { road: false, rail: true, signal: false, stop: false, depot: true, waypoint: false, span: false, building: false, airport: false, subway: false };
    const one = { x: tiles[5][0], y: tiles[5][1] };
    const buy = execute(sim, 1, { t: 'buyStock', depotId: id, modelId: MODEL, cars: 4 });
    expect(buy.ok).toBe(true);
    expect(execute(sim, 1, { t: 'bulldoze', a: one, b: one, kinds }).ok).toBe(false);
    expect(execute(sim, 1, { t: 'tx', m: 'removeDepot', a: [id] }).ok).toBe(false);
    expect(tiles.every(([x, y]) => sim.map.rail.get(sim.map.idx(x, y)) !== 0)).toBe(true);
    d.stock = [];
    expect(execute(sim, 1, { t: 'bulldoze', a: one, b: one, kinds }).ok).toBe(true);
    expect(sim.transit.depots.size).toBe(0);
    expect(tiles.every(([x, y]) => sim.map.rail.get(sim.map.idx(x, y)) === 0)).toBe(true);
    expect(sim.transit.depotAtTile(ent.x, ent.y)).toBeUndefined();
  });

  it('is kept in the save', () => {
    const { sim, id } = setup(2, true);
    execute(sim, 1, { t: 'buyStock', depotId: id, modelId: MODEL, cars: 4 });
    const saved = JSON.parse(JSON.stringify(sim.transit.save()));
    sim.transit.restore(saved);
    const d = sim.transit.depots.get(id)!;
    expect(d.center).toEqual({ rot: 2, tracks: 3, cars: 4 });
    expect(d.stock).toHaveLength(1);
    const [x, y] = centerTile(d.x, d.y, 2, 3, 1);
    expect(sim.transit.depotAtTile(x, y, true)?.id).toBe(id);
  });
});
