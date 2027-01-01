import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { connectRail } from '../src/shared/world/rails';
import { DX, DY } from '../src/shared/world/directions';
import { layNewSubway } from '../src/shared/world/subway';
import { CENTER_MAX_TRACKS, centerCost, centerTile, centerTiles, sidingTiles, trackCost, validCenterShape } from '../src/shared/world/vehicleCenter';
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
function setup(rot: number, under: boolean, tracks = 3, cars = 4, left = false) {
  const sim = world();
  const map = sim.map;
  const ent = { x: 64, y: 64 };
  const at = (u: number) => centerTile(ent.x, ent.y, { rot }, u, 0);
  const shape = left ? { rot, tracks, cars, left: true as const } : { rot, tracks, cars };
  const built = execute(sim, 1, { t: 'buildCenter', ...ent, shape, under, z: 1 });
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
  for (const left of [false, true])
    for (const under of [false, true])
      for (const rot of [0, 1, 2, 3])
        it(`a train parks, leaves, runs and comes back (rot ${rot}, ${under ? 'subway' : 'surface'}, ${left ? 'left' : 'right'})`, () => {
          const { sim, id, rt } = setup(rot, under, 3, 4, left);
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
    const [x, y] = centerTile(d.x, d.y, { rot: 2 }, 3, 1);
    expect(sim.transit.depotAtTile(x, y, true)?.id).toBe(id);
  });

  /** The way (0..3) a track lies from the entrance, seen from the track's own siding: right of rot, or left */
  const sideOf = (ex: number, ey: number, tx: number, ty: number, rot: number): number => {
    const r = (rot + 1) & 3;
    const l = (rot + 3) & 3;
    const v = (d: number) => (tx - ex) * DX[d] + (ty - ey) * DY[d];
    return v(r) > 0 ? r : v(l) > 0 ? l : -1;
  };

  for (const under of [false, true])
    for (const rot of [0, 1, 2, 3])
      it(`a center spread to the left adds and takes up tracks on the left (rot ${rot}, ${under ? 'subway' : 'surface'})`, () => {
        const { sim, id, rt, ent } = setup(rot, under, 1, 4, true);
        const d = sim.transit.depots.get(id)!;
        expect(d.center).toEqual({ rot, tracks: 1, cars: 4, left: true });
        expect(execute(sim, 1, { t: 'centerTracks', depotId: id, delta: 1 }).ok).toBe(true);
        expect(execute(sim, 1, { t: 'centerTracks', depotId: id, delta: 1 }).ok).toBe(true);
        expect(d.center).toEqual({ rot, tracks: 3, cars: 4, left: true });
        const m = sim.map;
        const has = (x: number, y: number) => (under ? m.subway.get(m.idx(x, y)) !== 0 : m.rail.get(m.idx(x, y)) !== 0);
        for (const k of [1, 2]) {
          const tiles = sidingTiles(d.x, d.y, d.center!, k);
          expect(tiles.every(([x, y]) => has(x, y))).toBe(true);
          expect(sideOf(ent.x, ent.y, tiles[0][0], tiles[0][1], rot)).toBe((rot + 3) & 3);
        }
        // Nothing was laid on the right
        const right = centerTile(ent.x, ent.y, { rot }, 3, 1);
        expect(has(...right)).toBe(false);
        // Three trains fit, and one can go out onto the line and come back
        for (let i = 0; i < 3; i++) expect(execute(sim, 1, { t: 'buyStock', depotId: id, modelId: MODEL, cars: 4 }).ok).toBe(true);
        expect(execute(sim, 1, { t: 'assignStock', depotId: id, stockId: d.stock!.find((s) => s.slot === 2)!.id, routeId: rt }).ok).toBe(true);
        run(sim, 300);
        expect(execute(sim, 1, { t: 'toDepot', vehicleId: sim.transit.vehicles[0].id }).ok).toBe(true);
        run(sim, 3000);
        expect(d.stock).toHaveLength(3);
        // Take the last track up again while it is free
        d.stock = d.stock!.filter((s) => s.slot !== 2);
        const last = sidingTiles(d.x, d.y, d.center!, 2);
        expect(execute(sim, 1, { t: 'centerTracks', depotId: id, delta: -1 }).ok).toBe(true);
        expect(d.center).toEqual({ rot, tracks: 2, cars: 4, left: true });
        expect(last.some(([x, y]) => has(x, y))).toBe(false);
        expect(sidingTiles(d.x, d.y, d.center!, 1).every(([x, y]) => has(x, y))).toBe(true);
      });

  it('an old save (no left) is read as spreading to the right and works as before', () => {
    const { sim, id, rt, ent } = setup(1, false, 1, 4);
    const saved = JSON.parse(JSON.stringify(sim.transit.save()));
    const old = saved.depots ?? saved;
    expect(JSON.stringify(old)).not.toContain('"left"');
    sim.transit.restore(saved);
    const d = sim.transit.depots.get(id)!;
    expect(d.center).toEqual({ rot: 1, tracks: 1, cars: 4 });
    expect(execute(sim, 1, { t: 'centerTracks', depotId: id, delta: 1 }).ok).toBe(true);
    const tiles = sidingTiles(d.x, d.y, d.center!, 1);
    expect(tiles.every(([x, y]) => sim.map.rail.get(sim.map.idx(x, y)) !== 0)).toBe(true);
    expect(sideOf(ent.x, ent.y, tiles[0][0], tiles[0][1], 1)).toBe(2);
    expect(d.center!.left).toBeUndefined();
    const buy = execute(sim, 1, { t: 'buyStock', depotId: id, modelId: MODEL, cars: 4 });
    expect(execute(sim, 1, { t: 'assignStock', depotId: id, stockId: buy.id!, routeId: rt }).ok).toBe(true);
  });

  it('a center spread to the left is kept in the save', () => {
    const { sim, id } = setup(3, true, 2, 4, true);
    sim.transit.restore(JSON.parse(JSON.stringify(sim.transit.save())));
    const d = sim.transit.depots.get(id)!;
    expect(d.center).toEqual({ rot: 3, tracks: 2, cars: 4, left: true });
    const [x, y] = centerTile(d.x, d.y, d.center!, 3, 1);
    expect(sim.transit.depotAtTile(x, y, true)?.id).toBe(id);
  });

  it('only takes left: true or no left', () => {
    const base = { rot: 1, tracks: 2, cars: 4 };
    expect(validCenterShape(base)).toBe(true);
    expect(validCenterShape({ ...base, left: true })).toBe(true);
    expect(validCenterShape({ ...base, left: undefined })).toBe(true);
    expect(validCenterShape({ ...base, left: false })).toBe(false);
    expect(validCenterShape({ ...base, left: 'x' })).toBe(false);
    expect(validCenterShape({ ...base, left: 1 })).toBe(false);
    const sim = world();
    expect(execute(sim, 1, { t: 'buildCenter', x: 64, y: 64, shape: { ...base, left: false as unknown as true } }).ok).toBe(false);
    expect(sim.transit.depots.size).toBe(0);
  });

  it('the left and right centers are mirror images', () => {
    for (const rot of [0, 1, 2, 3]) {
      const r = centerTiles(64, 64, { rot, tracks: 3, cars: 6 });
      const l = centerTiles(64, 64, { rot, tracks: 3, cars: 6, left: true });
      const side = (rot + 1) & 3;
      // Reflect across the line through the entrance along rot
      const mirror = ([x, y]: [number, number]): [number, number] => {
        const v = (x - 64) * DX[side] + (y - 64) * DY[side];
        return [x - 2 * v * DX[side], y - 2 * v * DY[side]];
      };
      expect(l).toEqual(r.map(mirror));
    }
  });
});
