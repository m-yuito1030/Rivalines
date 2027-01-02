import { describe, expect, it } from 'vitest';
import { CONN } from './directions';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import { connect } from './roads';
import { connectRail } from './rails';
import { makeBuilding } from './buildings';
import { planRoads, roadPlanOf } from './roadPlan';
import { TIERS, townRadius, type Town } from './town';
import { growTown, makeRng, tryPlanRoad, type WoodSupply } from './towns';
import { Simulation } from '../sim/simulation';
import { generateTerrain } from './terrain';

const flatMap = (size = 64, seed = 1) => new GameMap(size, seed, new Uint8Array(size * size).fill(SEA_LEVEL + 10));

/** A town at (x,y) with a road tile at its centre (one tile of road to the east, as a town is born with) */
function townAt(map: GameMap, x: number, y: number, tier = 1): Town {
  const t: Town = { id: map.towns.length + 1, name: 'A', x, y, pop: 0, houses: 0, roads: [], nextGrowth: 0, pax: 0, tier };
  map.towns.push(t);
  connect(map, x, y, 1, false);
  t.roads.push(map.idx(x, y), map.idx(x + 1, y));
  return t;
}
const layAll = (map: GameMap, t: Town) => {
  let n = 0;
  while (tryPlanRoad(map, t) && n < 5000) n++;
  return n;
};
const xy = (map: GameMap, i: number) => [i % map.size, Math.floor(i / map.size)] as const;

describe('街の道路の計画(R-13)', () => {
  it('同じ種なら同じ計画・同じ道路になる。計画の線はどれも3マス以上で、平行な線は4マス以上あく', () => {
    const a = flatMap(96, 5);
    const b = flatMap(96, 5);
    const ta = townAt(a, 48, 48, 2);
    const tb = townAt(b, 48, 48, 2);
    expect(planRoads(a, ta)).toEqual(planRoads(b, tb));
    layAll(a, ta);
    layAll(b, tb);
    expect(a.road).toEqual(b.road);
    // Lines that run the same way are at least 4 tiles apart (no roads side by side)
    const plan = planRoads(a, ta);
    const rows = new Set(plan.filter((s) => s.d === 1 || s.d === 3).map((s) => s.y));
    const sorted = [...rows].sort((p, q) => p - q);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(4);
  });

  it('道路は範囲の外に出ず、段階の上限を超えない。隣り合う平行な道路も3マス未満の行き止まりもできない', () => {
    const map = flatMap();
    const t = townAt(map, 32, 32, 1);
    layAll(map, t);
    const R = townRadius(t);
    expect(t.roads.length).toBeGreaterThan(60);
    expect(t.roads.length).toBeLessThanOrEqual(TIERS[1].roads);
    for (const i of t.roads) {
      const [x, y] = xy(map, i);
      expect(Math.hypot(x - t.x, y - t.y)).toBeLessThanOrEqual(R);
      // No road running the same way right next to it (one or two tiles to the side)
      const r = map.road.get(i);
      for (const [d, sx, sy] of [
        [1, 0, 1],
        [0, 1, 0],
      ] as const) {
        if (!(r & CONN(d))) continue;
        for (const k of [1, 2]) {
          const n = map.road.get(map.idx(x + sx * k, y + sy * k));
          const m = map.road.get(map.idx(x - sx * k, y - sy * k));
          expect(!!(n & CONN(d)) && !(n & CONN((d + 1) & 3)) && !(r & CONN((d + 1) & 3))).toBe(false);
          expect(!!(m & CONN(d)) && !(m & CONN((d + 1) & 3)) && !(r & CONN((d + 1) & 3))).toBe(false);
        }
      }
    }
    // A dead end is at least 3 tiles long: from each end, 3 tiles go straight before a crossing
    for (const i of t.roads) {
      const r = map.road.get(i) & 15;
      if (r !== 1 && r !== 2 && r !== 4 && r !== 8) continue;
      let [x, y] = xy(map, i);
      const d = Math.log2(r);
      let len = 0;
      for (; len < 3; len++) {
        x += [0, 1, 0, -1][d];
        y += [-1, 0, 1, 0][d];
        if ((map.road.get(map.idx(x, y)) & 15) !== (CONN(d) | CONN((d + 2) & 3))) break;
      }
      expect(len + 1).toBeGreaterThanOrEqual(3);
    }
  });

  it('大通りが進めないときは1マスずらした線で進む', () => {
    const map = flatMap();
    const t = townAt(map, 32, 32, 1);
    // A building in the way of the street to the east
    map.building.set(map.idx(39, 32), makeBuilding(1, 0, false));
    map.owner.set(map.idx(39, 32), 99);
    layAll(map, t);
    expect(map.road.get(map.idx(39, 32))).toBe(0);
    const shifted = [31, 33].some((y) => map.road.get(map.idx(45, y)) & CONN(1));
    expect(shifted).toBe(true);
  });

  it('段階が上がって範囲が広がると、大通りの延長が先に引かれる', () => {
    const map = flatMap(160);
    const t = townAt(map, 80, 80, 1);
    layAll(map, t);
    const before = t.roads.length;
    t.tier = 2;
    const p = roadPlanOf(map, t);
    expect(p.segs[0].rank).toBe(0);
    tryPlanRoad(map, t);
    // The first new piece is a main street, out beyond the old extent
    const added = t.roads.slice(before).map((i) => xy(map, i));
    expect(added.length).toBeGreaterThan(0);
    expect(added.every(([x, y]) => x === 80 || y === 80)).toBe(true);
    expect(added.some(([x, y]) => Math.hypot(x - 80, y - 80) > TIERS[1].radius)).toBe(true);
  });

  it('プレイヤーの道路と施設を壊さず、プレイヤーの道路にはつながる', () => {
    const map = flatMap();
    const t = townAt(map, 32, 32, 1);
    // A company's road across the street to the north, and a facility on the street to the west
    for (let x = 26; x < 38; x++) {
      connect(map, x, 22, 1, false);
      map.infraOwner.set(map.idx(x, 22), 1);
      map.infraOwner.set(map.idx(x + 1, 22), 1);
    }
    const fac = map.idx(25, 32);
    map.building.set(fac, makeBuilding(1, 0, false));
    const company = map.road.get(map.idx(32, 22));
    layAll(map, t);
    // Joined: the company road keeps its own edges and gets one more to the town
    expect(map.road.get(map.idx(32, 22)) & company).toBe(company);
    expect(map.road.get(map.idx(32, 22)) & CONN(2)).toBeTruthy();
    expect(map.building.get(fac)).not.toBe(0);
    expect(map.road.get(fac)).toBe(0);
  });

  it('会社の線路を横切るところは踏切になり、地図のフックから crossingAdded が出る。分岐には踏切を作らない', () => {
    const sim = new Simulation(new GameMap(256, 3, generateTerrain({ size: 256, seed: 3 })));
    const map = flatMap();
    const got: [number, number][] = [];
    map.onCrossing = (x, y) => got.push([x, y]);
    const t = townAt(map, 32, 32, 1);
    // A straight north-south track across the street to the east
    for (let y = 20; y < 45; y++) connectRail(map, 40, y, 2);
    // A switch on the street to the west (no level crossing can go there)
    for (let y = 20; y < 45; y++) connectRail(map, 24, y, 2);
    connectRail(map, 24, 32, 3);
    layAll(map, t);
    expect(got).toContainEqual([40, 32]);
    expect(map.isLevelCrossing(map.idx(40, 32))).toBe(true);
    expect(map.road.get(map.idx(24, 32))).toBe(0);
    // In the game, the Simulation turns the hook into crossingAdded on its bus
    const seen: unknown[] = [];
    sim.bus.on('crossingAdded', (e) => seen.push(e));
    sim.map.onCrossing?.(5, 6);
    expect(seen).toEqual([{ x: 5, y: 6 }]);
  });

  it('上限まで来ると道路を引かない', () => {
    const map = flatMap();
    const t = townAt(map, 32, 32, 1);
    const tier = TIERS[1] as { roads: number };
    const cap = tier.roads;
    try {
      tier.roads = 30;
      layAll(map, t);
      expect(t.roads.length).toBeLessThanOrEqual(30);
    } finally {
      tier.roads = cap;
    }
  });

  it('計画の道路のマスには、道路より先に建物が建たない', () => {
    const map = flatMap();
    const t = townAt(map, 32, 32, 1);
    const rng = makeRng(4);
    for (let i = 0; i < 400; i++) growTown(map, t, 0, rng);
    const keep = roadPlanOf(map, t).tiles;
    for (const i of keep) {
      const [x, y] = xy(map, i);
      if (map.building.get(i) && !t.districts?.some((d) => x >= d.x0 && x <= d.x1 && y >= d.y0 && y <= d.y1)) expect(map.owner.get(i)).not.toBe(t.id);
    }
  });
});

describe('木材の住宅(H-towns.md 12)', () => {
  it('木材があれば住宅がもう1つ建ち、木材の無い街はゲーム全体の乱数も建ち方も変わらない', () => {
    const grow = (wood?: WoodSupply) => {
      const map = flatMap();
      const t = townAt(map, 32, 32, 1);
      const rng = makeRng(9);
      for (let i = 0; i < 60; i++) growTown(map, t, 0, rng, 0, undefined, 0, wood);
      return { t, state: rng.getState(), road: map.road, building: map.building };
    };
    const plain = grow();
    const none = grow({ use: () => false, rng: makeRng(1) });
    expect(none.state).toBe(plain.state);
    expect(none.building).toEqual(plain.building);
    let used = 0;
    const withWood = grow({ use: () => (used++, true), rng: makeRng(1) });
    expect(used).toBeGreaterThan(0);
    expect(withWood.t.houses).toBeGreaterThan(plain.t.houses);
  });

  it('木材の乱数はセーブに入り、無い古いセーブは初めの状態から始まる(R-57)', () => {
    const map = new GameMap(256, 3, generateTerrain({ size: 256, seed: 3 }));
    const sim = new Simulation(map);
    const s = sim.state();
    expect(typeof s.woodRng).toBe('number');
    const old = { ...s };
    delete old.woodRng;
    const again = new Simulation(map, old);
    expect(again.state().woodRng).toBe(s.woodRng);
    const moved = new Simulation(map, { ...s, woodRng: 12345 });
    expect(moved.state().woodRng).toBe(12345);
  });
});
