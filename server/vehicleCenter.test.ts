import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { connectRail } from '../src/shared/world/rails';
import { DX, DY } from '../src/shared/world/directions';
import { layNewSubway } from '../src/shared/world/subway';
import { CENTER_MAX_TRACKS, centerCost, centerTile, centerTiles, sidingTiles, trackCost, validCenterShape } from '../src/shared/world/vehicleCenter';
import { execute } from './commands/index';
import { CENTER_DEMOLISH } from '../src/shared/world/vehicleCenter';
import { PRICES } from '../src/shared/sim/economy/economy';
import { heightOfLevel } from '../src/shared/world/terraform';
import { DANCHI_L_VARIANT, fillerOf, fillerOf3, makeBuilding } from '../src/shared/world/buildings';
import { FACILITY_TILE, placeFacility } from '../src/shared/world/facilities';
import { layNewSubway as digSubway, layPortal } from '../src/shared/world/subway';
import { Transit } from '../src/shared/sim/network/transit';
import type { Town } from '../src/shared/world/town';
import type { MoneyDetail } from '../src/shared/sim/records';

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

  it('cannot be built over a road, and underground it can', () => {
    const sim = world();
    const shape = { rot: 1, tracks: 4, cars: 10 };
    sim.map.road.set(sim.map.idx(68, 65), 1);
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

/** R-42: a surface center clears town buildings and levels the ground (entrance (64,64), facing east, tracks spread south) */
describe('vehicle center on built-up, sloping land', () => {
  const SHAPE = { rot: 1, tracks: 3, cars: 4 };
  function town(sim: Simulation): Town {
    const t: Town = { id: 1, name: 'テスト町', x: 60, y: 60, pop: 5000, houses: 50, roads: [], nextGrowth: 0, pax: 0, tier: 1 };
    sim.map.towns.push(t);
    return t;
  }
  const put = (sim: Simulation, x: number, y: number, b: number, owner = 1) => {
    sim.map.building.set(sim.map.idx(x, y), b);
    sim.map.owner.set(sim.map.idx(x, y), owner);
  };
  /** A 2x2 building with its anchor (front tile) at (x,y) */
  const put2 = (sim: Simulation, x: number, y: number, owner = 1) => {
    put(sim, x, y, makeBuilding(3, 0, false), owner);
    for (const [ox, oy] of [
      [1, 0],
      [0, 1],
      [1, 1],
    ])
      put(sim, x - ox, y - oy, fillerOf(ox, oy), owner);
  };
  /** A 3x3 housing block with its anchor at (x,y) */
  const put3 = (sim: Simulation, x: number, y: number) => {
    put(sim, x, y, makeBuilding(3, DANCHI_L_VARIANT, false));
    for (let oy = 0; oy < 3; oy++) for (let ox = 0; ox < 3; ox++) if (ox || oy) put(sim, x - ox, y - oy, fillerOf3(ox, oy));
  };
  const lift = (sim: Simulation, x: number, y: number, by: number) => sim.map.setHeight(x, y, heightOfLevel(sim.map.levelAt(x, y) + by));
  /** What must not change when a build is refused */
  const snapshot = (sim: Simulation) => {
    const m = sim.map;
    const tiles: number[] = [];
    for (let y = 58; y < 72; y++) for (let x = 58; x < 76; x++) tiles.push(m.building.get(m.idx(x, y)), m.levelAt(x, y), m.rail.get(m.idx(x, y)));
    return { tiles, pops: m.towns.map((t) => t.pop), cash: sim.playerCompany(1).cash, depots: sim.transit.depots.size };
  };
  const build = (sim: Simulation, shape: { rot: number; tracks: number; cars: number; left?: true } = SHAPE) => execute(sim, 1, { t: 'buildCenter', x: 64, y: 64, shape });

  it('removes the houses and levels the slope, and the town loses their people (PT 1, 2)', () => {
    const sim = world();
    const t = town(sim);
    const m = sim.map;
    const level = m.levelAt(64, 64);
    put(sim, 66, 64, makeBuilding(1, 0, false)); // 6 people
    put2(sim, 69, 65); // a 2x2 on (68..69, 64..65): one building, 36 people
    lift(sim, 67, 66, 2);
    lift(sim, 70, 66, -1);
    const pop = t.pop;
    const cash = sim.playerCompany(1).cash;
    const r = build(sim);
    expect(r.ok).toBe(true);
    expect(r.msg).toContain('整地');
    for (const [x, y] of centerTiles(64, 64, SHAPE)) {
      expect(m.building.get(m.idx(x, y))).toBe(0);
      expect(m.levelAt(x, y)).toBe(level);
    }
    expect(pop - t.pop).toBe(6 + 36);
    expect(t.houses).toBe(48);
    expect(cash - sim.playerCompany(1).cash).toBe(centerCost(SHAPE, false) + 2 * CENTER_DEMOLISH + 3 * PRICES.terraform);
  });

  it('refuses roads, track, facilities of every owner, industry sites and water, and changes nothing (PT 3)', () => {
    const cases: [string, (sim: Simulation) => void][] = [
      ['道路・線路・橋などがあります', (sim) => sim.map.road.set(sim.map.idx(67, 65), 1)],
      ['道路・線路・橋などがあります', (sim) => connectRail(sim.map, 67, 65, 1)],
      ['産業の敷地があります', (sim) => sim.map.reserveIndustrySite(67, 65, 1)],
      ['水の上には建てられません', (sim) => sim.map.setHeight(67, 65, heightOfLevel(0))],
      ['水の上には建てられません', (sim) => sim.map.setHeight(64, 64, heightOfLevel(0))],
    ];
    for (const owner of ['public', 'city', 'player', 'own', 'selling'] as const)
      cases.push([
        owner === 'public' ? '公共の施設があります' : '施設があります。先に撤去してください',
        (sim) => {
          const f = placeFacility(sim.map, { ok: true, x0: 67, y0: 65, w: 1, h: 1, tiles: [[67, 65]] }, 'sight', owner === 'own' || owner === 'selling' ? 'player' : owner);
          if (owner === 'player') f.playerId = 2;
          if (owner === 'own' || owner === 'selling') f.playerId = 1;
          if (owner === 'selling') f.selling = true;
          expect(sim.map.building.get(sim.map.idx(67, 65))).toBe(FACILITY_TILE);
        },
      ]);
    for (const [reason, make] of cases) {
      const sim = world();
      town(sim);
      put(sim, 66, 64, makeBuilding(1, 0, false));
      lift(sim, 70, 66, 1);
      make(sim);
      const before = snapshot(sim);
      const r = build(sim);
      expect(r.ok).toBe(false);
      expect(r.msg).toContain(reason);
      expect(snapshot(sim)).toEqual(before);
    }
  });

  it('refuses when the money does not cover the clearing, and changes nothing (PT 4)', () => {
    const sim = world();
    town(sim);
    put(sim, 66, 64, makeBuilding(1, 0, false));
    lift(sim, 70, 66, 2);
    sim.playerCompany(1).cash = centerCost(SHAPE, false) + CENTER_DEMOLISH; // the levelling is not covered
    const before = snapshot(sim);
    expect(build(sim).ok).toBe(false);
    expect(snapshot(sim)).toEqual(before);
  });

  it('an added track clears its tiles too, and is refused without the money (PT 7, 13)', () => {
    const sim = world();
    const t = town(sim);
    const m = sim.map;
    const shape = { rot: 1, tracks: 2, cars: 4 };
    expect(build(sim, shape).ok).toBe(true);
    const id = [...sim.transit.depots.keys()][0];
    // Track 2 runs on y = 66, x = 67..70
    put(sim, 68, 66, makeBuilding(2, 0, false)); // 16 people
    lift(sim, 70, 66, 1);
    const co = sim.playerCompany(1);
    co.cash = trackCost(4, false) + CENTER_DEMOLISH; // the levelling is not covered
    const before = snapshot(sim);
    expect(execute(sim, 1, { t: 'centerTracks', depotId: id, delta: 1 }).ok).toBe(false);
    expect(snapshot(sim)).toEqual(before);
    co.cash = 100_000_000;
    const pop = t.pop;
    const r = execute(sim, 1, { t: 'centerTracks', depotId: id, delta: 1 });
    expect(r.ok).toBe(true);
    expect(r.msg).toContain('整地');
    expect(100_000_000 - co.cash).toBe(trackCost(4, false) + CENTER_DEMOLISH + PRICES.terraform);
    expect(pop - t.pop).toBe(16);
    expect(m.levelAt(70, 66)).toBe(m.levelAt(64, 64));
    expect(sim.transit.depots.get(id)!.center!.tracks).toBe(3);
    for (const [x, y] of sidingTiles(64, 64, { ...shape, tracks: 3 }, 2)) expect(m.rail.get(m.idx(x, y))).not.toBe(0);
  });

  it('a 3x3 block reaching out of the center goes as a whole, once (PT 9)', () => {
    const sim = world();
    const t = town(sim);
    const m = sim.map;
    put3(sim, 67, 64); // (65..67, 62..64): only its front row is in the center
    const pop = t.pop;
    const cash = sim.playerCompany(1).cash;
    expect(build(sim).ok).toBe(true);
    for (let y = 62; y <= 64; y++) for (let x = 65; x <= 67; x++) expect(m.building.get(m.idx(x, y))).toBe(0);
    expect(pop - t.pop).toBe(36 * 2);
    expect(cash - sim.playerCompany(1).cash).toBe(centerCost(SHAPE, false) + CENTER_DEMOLISH);
  });

  it('a building under construction can be removed, with its construction mark (PT 10)', () => {
    const sim = world();
    town(sim);
    const m = sim.map;
    const i = m.idx(66, 65);
    put(sim, 66, 65, makeBuilding(1, 0, false));
    m.construction.set(i, 1);
    m.sites.set(i, 100);
    expect(build(sim).ok).toBe(true);
    expect(m.building.get(i)).toBe(0);
    expect(m.construction.get(i)).toBe(0);
    expect(m.sites.has(i)).toBe(false);
  });

  it('with nothing to clear, the reply is as before (PT 14)', () => {
    const sim = world();
    const r = build(sim);
    expect(r.ok).toBe(true);
    expect(r.msg).not.toContain('整地');
    expect(r.msg).toContain('出入口を本線につないでください');
  });

  it('the screen and the server make the same plan on the same map (PT 15)', () => {
    const sim = world();
    town(sim);
    put(sim, 69, 66, makeBuilding(1, 0, false));
    put3(sim, 67, 66); // (65..67, 64..66)
    lift(sim, 70, 66, 2);
    const screen = new Transit(sim.map);
    const a = sim.transit.centers.planAdd(64, 64, SHAPE, false);
    const b = screen.centers.planAdd(64, 64, SHAPE, false);
    expect(a.reason).toBeUndefined();
    expect(b).toEqual(a);
    expect(a.cost).toEqual({
      build: centerCost(SHAPE, false),
      demolish: 2 * CENTER_DEMOLISH,
      terraform: 2 * PRICES.terraform,
      total: centerCost(SHAPE, false) + 2 * CENTER_DEMOLISH + 2 * PRICES.terraform,
    });
  });

  it('refuses the subway side of a portal, as canConnectRail does (PT 16)', () => {
    const sim = world();
    const m = sim.map;
    // A subway line from the south ends under (70,66), and a portal joins it to a surface rail ending at (71,66)
    const io = { afford: () => true, pay: () => true, msg: (s: string) => expect.fail(s), owner: 1 };
    digSubway(m, { x: 70, y: 74 }, { x: 70, y: 66 }, 1, 1, io);
    expect(connectRail(m, 71, 66, 1)).toBe(true);
    layPortal(m, { x: 70, y: 66 }, io);
    const before = snapshot(sim);
    const r = build(sim);
    expect(r.ok).toBe(false);
    expect(r.msg).toContain('線路を敷けません');
    expect(snapshot(sim)).toEqual(before);
  });

  it('tells the towns once per building removed, and not for buildings of no town (PT 17)', () => {
    const sim = world();
    const t = town(sim);
    const got: { townId: number; x: number; y: number; pop: number; cause: string }[] = [];
    sim.bus.on('buildingDemolished', (e) => got.push(e));
    put(sim, 68, 64, makeBuilding(1, 0, false));
    put2(sim, 69, 66); // (68..69, 65..66)
    put3(sim, 67, 66); // (65..67, 64..66)
    put(sim, 70, 66, makeBuilding(1, 0, false), 0); // belongs to no town
    const pop = t.pop;
    expect(build(sim).ok).toBe(true);
    expect(got).toHaveLength(3);
    expect(got.every((e) => e.townId === 1 && e.cause === 'center')).toBe(true);
    expect(got.reduce((a, e) => a + e.pop, 0)).toBe(pop - t.pop);
    expect(got.map((e) => `${e.x},${e.y}`).sort()).toEqual(['67,66', '68,64', '69,66']);
  });

  it('writes one money entry for the levelling and one for the removal, none when they cost nothing (PT 18)', () => {
    const sim = world();
    town(sim);
    const co = sim.playerCompany(1);
    const entries: MoneyDetail[] = [];
    co.ledger = (e) => entries.push(e);
    put(sim, 66, 64, makeBuilding(1, 0, false));
    lift(sim, 70, 66, 2);
    const cash = co.cash;
    expect(build(sim).ok).toBe(true);
    expect(entries).toEqual([
      { entryKind: 'terraform', amount: 2 * PRICES.terraform },
      { entryKind: 'demolish', amount: CENTER_DEMOLISH },
    ]);
    expect(entries.reduce((a, e) => a + e.amount, 0)).toBe(cash - co.cash - centerCost(SHAPE, false));
    // A second center on clear, flat land writes nothing
    entries.length = 0;
    expect(execute(sim, 1, { t: 'buildCenter', x: 64, y: 80, shape: SHAPE }).ok).toBe(true);
    expect(entries).toEqual([]);
  });
});
