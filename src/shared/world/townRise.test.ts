import { describe, expect, it } from 'vitest';
import { generateTerrain } from './terrain';
import { GameMap } from './gameMap';
import { Simulation } from '../sim/simulation';
import { SimBus } from '../sim/events';
import { applyLayers, decodeSave, encodeSave } from '../save/serialize';
import { POP_PER_LEVEL, RISE_DAYS, TIERS, popMul, tierOfPop, townTier, type Town } from './town';
import { removeBuilding } from './roads';
import { popFactorOf } from './buildings';
import { advanceTownRise, raiseTownTier, townsDayClose } from './towns';

const SIZE = 512;
const make = (seed: number) => new Simulation(new GameMap(SIZE, seed, generateTerrain({ size: SIZE, seed })));
const town = (over: Partial<Town>): Town => ({ id: 1, name: 'A', x: 0, y: 0, pop: 0, houses: 0, roads: [], nextGrowth: 0, pax: 0, ...over });

describe('街の倍率と段階(R-09)', () => {
  it('段階を上げた日は人口が跳ねず、倍率は30日かけて新しい段階の値になる。人口は毎日、建物の数と合う', () => {
    const bus = new SimBus();
    const got: unknown[] = [];
    bus.on('townTierUp', (e) => got.push(e));
    // A town (mul 1) becomes a city (mul 2)
    const t = town({ tier: 1, pop: 5000 });
    const base = t.pop / popMul(t); // population per unit multiplier = what the buildings hold
    expect(raiseTownTier(t, 10, bus)).toBe(true);
    expect(got).toEqual([{ townId: 1, from: 1, to: 2, day: 10 }]);
    expect(t.tier).toBe(2);
    expect(t.pop).toBe(5000);
    expect(popMul(t)).toBe(1);
    expect(t.floor).toBe(5000); // below the city minimum, so today's population
    let last = t.pop;
    for (let d = 11; d <= 10 + RISE_DAYS; d++) {
      advanceTownRise(t, d);
      expect(Math.abs(t.pop - base * popMul(t))).toBeLessThanOrEqual(1);
      expect(t.pop).toBeGreaterThan(last);
      last = t.pop;
    }
    expect(t.mul).toBeUndefined();
    expect(t.rise).toBeUndefined();
    expect(popMul(t)).toBe(TIERS[2].mul);
    expect(Math.abs(t.pop - 10000)).toBeLessThanOrEqual(1);
  });

  it('村から街へは倍率が同じなので人口は変わらない。首都より上には上がらない', () => {
    const bus = new SimBus();
    const t = town({ tier: 0, pop: 980 });
    raiseTownTier(t, 0, bus);
    for (let d = 1; d <= RISE_DAYS; d++) advanceTownRise(t, d);
    expect(t.pop).toBe(980);
    expect(townTier(t)).toBe(1);
    expect(t.floor).toBe(980);
    expect(raiseTownTier(town({ tier: TIERS.length - 1, pop: 400000 }), 0, bus)).toBe(false);
  });

  it('上がっている途中に建物を壊すと、その時点の倍率の人口が引かれる(建物の数と合ったまま)', () => {
    const sim = make(7);
    const t = sim.map.towns.find((x) => townTier(x) === 1 || townTier(x) === 0)!;
    const before = t.pop;
    raiseTownTier(t, 0, sim.bus);
    if (townTier(t) === 1) raiseTownTier(t, 0, sim.bus); // a village goes to town and then city, so the multiplier changes
    for (let d = 1; d <= 15; d++) advanceTownRise(t, d);
    const mul = popMul(t);
    expect(mul).toBeGreaterThan(1);
    expect(Math.abs(t.pop - before * mul)).toBeLessThanOrEqual(1);
    // Remove one whole building (an anchor tile) of this town
    const m = sim.map;
    let i = 0;
    while (i < m.building.length && !(m.owner.get(i) === t.id && (m.building.get(i) & 3) !== 0)) i++;
    const b = m.building.get(i);
    const pop0 = t.pop;
    expect(removeBuilding(m, i % m.size, Math.floor(i / m.size))).not.toBeNull();
    expect(pop0 - t.pop).toBeCloseTo(POP_PER_LEVEL[b & 3] * popFactorOf(b) * mul, 6);
  });

  it('1日の締めで倍率が進み、締めの行に街ごとの人口(丸めた値)と段階が入る', () => {
    const sim = make(7);
    const t = sim.map.towns[0];
    const rows: { townId: number; pop: number; tier: number }[][] = [];
    sim.onDayClosed = (c) => rows.push(c.towns);
    raiseTownTier(t, sim.day - 1, sim.bus);
    const day = sim.day;
    while (sim.day === day) sim.step();
    expect(rows.length).toBe(1);
    expect(rows[0].length).toBe(sim.map.towns.length);
    const row = rows[0].find((r) => r.townId === t.id)!;
    expect(row.tier).toBe(townTier(t));
    expect(Number.isInteger(row.pop)).toBe(true);
    expect(t.rise).toBeDefined(); // still rising after a day or two
    expect(townsDayClose(sim, t.rise!.day + RISE_DAYS).length).toBe(sim.map.towns.length);
    expect(t.rise).toBeUndefined();
  });
});

describe('古いセーブ(R-57)', () => {
  it('tier の無い v2 の街を読むと、その時の人口で段階を固定し、人口・建物・pax・ニュースは読む前と同じ', async () => {
    const a = make(5);
    for (let i = 0; i < 6000; i++) a.step();
    const bytes = await encodeSave(a.map, a.state());
    const d = await decodeSave(bytes);
    const sim = JSON.parse(JSON.stringify(d.header.sim));
    // A v2 save: no tier, mul, rise or floor on the towns
    for (const t of sim.towns) {
      delete t.tier;
      delete t.mul;
      delete t.rise;
      delete t.floor;
    }
    const oldTowns = JSON.parse(JSON.stringify(sim.towns)) as Town[];
    const map = new GameMap(SIZE, 5, generateTerrain({ size: SIZE, seed: 5 }));
    applyLayers(map, d);
    const b = new Simulation(map, sim);
    expect(b.map.towns.length).toBe(oldTowns.length);
    for (const [i, t] of b.map.towns.entries()) {
      const o = oldTowns[i];
      expect(t.tier).toBe(tierOfPop(o.pop));
      expect(t.pop).toBe(o.pop);
      expect(t.pax).toBe(o.pax);
      expect(t.houses).toBe(o.houses);
      expect(t.roads).toEqual(o.roads);
      expect(t.mul).toBeUndefined();
      expect(popMul(t)).toBe(TIERS[tierOfPop(o.pop)].mul);
    }
    let diff = 0;
    for (let i = 0; i < SIZE * SIZE; i++) if (b.map.building.get(i) !== a.map.building.get(i) || b.map.owner.get(i) !== a.map.owner.get(i)) diff++;
    expect(diff).toBe(0);
    expect(b.news).toEqual(a.news);
  }, 60_000);
});
