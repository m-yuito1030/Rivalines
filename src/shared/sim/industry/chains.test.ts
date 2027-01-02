import { describe, expect, it } from 'vitest';
import { GameMap } from '../../world/gameMap';
import { generateTerrain } from '../../world/terrain';
import { CARGO_FARE } from '../network/fares';
import type { Stop } from '../network/transit';
import { Simulation } from '../simulation';
import { CHAINS, freightLegs, type FreightSource } from './chains';
import { CARGO_KEYS, CARGO_NAMES, INDUSTRY_SPECS, type IndustryKind, PER_REGION, TOWN_CARGO } from './config';
import { produce } from './economy';
import { Industries, stopAccepts } from './industries';
import { newIndustry } from './placement';
import type { IndustrySave, IndustrySaveV1 } from './types';

const KINDS = Object.keys(INDUSTRY_SPECS) as IndustryKind[];

describe('流れの表(CHAINS)', () => {
  it('各段の貨物が、どれかの産業の出力になっている', () => {
    for (const c of CHAINS) for (const step of c.steps) for (const k of step) expect(KINDS.some((kind) => INDUSTRY_SPECS[kind].output === k)).toBe(true);
  });
  it('2段目からの貨物は、前の段の貨物を受けとる産業が作る', () => {
    for (const c of CHAINS)
      for (let s = 1; s < c.steps.length; s++)
        for (const k of c.steps[s]) {
          const maker = KINDS.filter((kind) => INDUSTRY_SPECS[kind].output === k);
          expect(maker.some((kind) => INDUSTRY_SPECS[kind].inputs?.some((i) => c.steps[s - 1].includes(i)))).toBe(true);
        }
  });
  it('最後の段は街が受けとる貨物で、どの貨物も1つの流れにだけ出てくる', () => {
    expect(CHAINS.map((c) => c.steps[c.steps.length - 1]).flat()).toEqual([...TOWN_CARGO]);
    const all = CHAINS.flatMap((c) => c.steps.flat());
    expect([...all].sort()).toEqual([...CARGO_KEYS].sort());
  });
  it('すべての貨物に名前と運賃がある', () => {
    for (const k of CARGO_KEYS) {
      expect(CARGO_NAMES[k]).toBeTruthy();
      expect(CARGO_FARE[k].base).toBeGreaterThan(0);
    }
  });
});

describe('種類の一般化', () => {
  it('食品工場は農産物と水産物のどちらでも動き、同じ量の食品を作る', () => {
    const plant = { ...newIndustry(1, 'foodplant', 0, 0), rate: 1, stock: 10 };
    expect(produce(plant)).toBe(10);
    const stop = { inds: [1], pop: 0, townId: 0 } as unknown as Stop;
    const takes = stopAccepts(stop, () => 'foodplant', undefined);
    expect([...takes].sort()).toEqual(['crop', 'fish']);
  });
  it('新しい種類も区画ごとに置き、大きい街の停留所は商品・食品・木材を受けとる', () => {
    for (const kind of ['farm', 'port', 'foodplant', 'forest', 'sawmill'] as const) expect(PER_REGION[kind]).toBeGreaterThan(0);
    const stop = { inds: [], pop: 10, townId: 1 } as unknown as Stop;
    expect([...stopAccepts(stop, () => undefined, { pop: 1000 })]).toEqual([...TOWN_CARGO]);
    expect([...stopAccepts(stop, () => undefined, { pop: 100 })]).toEqual([]);
    const sim = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), undefined, { multi: true, industry: true });
    const kinds = new Set(sim.industry!.list.map((i) => i.kind));
    for (const kind of ['mine', 'mill', 'factory', 'farm', 'foodplant', 'forest', 'sawmill'] as const) expect(kinds.has(kind)).toBe(true);
  });
});

describe('古いセーブ(産業のセーブ v1)を読む', () => {
  it('v1 を読むと v2 になり、鉄の流れの値がすべて同じ', () => {
    const sim = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), undefined, { multi: true, industry: true });
    const ind = sim.industry!;
    ind.list[0].rate = 0.37;
    ind.list[1].stock = 12;
    ind.list[1].price = 1.3;
    Object.assign(ind.townDemand(1), { stock: 55, price: 1.7, mGot: 9, lastGot: 4 });
    const v2 = ind.save();
    expect(v2.v).toBe(2);
    // The same state as v2.x wrote it
    // v2.x had only the iron chain (ids 1..4 of a region)
    const iron = v2.list.filter((i) => ['mine', 'mill', 'factory'].includes(i.kind));
    const v1: IndustrySaveV1 = {
      v: 1,
      list: iron,
      towns: v2.towns.map((t) => ({ id: t.id, ...t.by.goods! })),
      regions: v2.regions,
      month: v2.month,
    };
    const json = JSON.parse(JSON.stringify(sim.state()));
    json.industry = JSON.parse(JSON.stringify(v1));
    const back = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), json, { multi: true, industry: true });
    const read: IndustrySave = back.industry!.save();
    expect(read.v).toBe(2);
    expect(read.list.filter((i) => i.id % 16 <= 4)).toEqual(iron);
    // The food and wood chains are placed again where a new world has them
    expect(read.list).toEqual(v2.list);
    expect(read.regions3).toEqual(v2.regions);
    expect(read.regions).toEqual(v2.regions);
    expect(read.month).toBe(v2.month);
    expect(read.towns).toEqual([{ id: 1, by: { goods: { stock: 55, price: 1.7, mGot: 9, lastGot: 4 } }, got30: { goods: [], food: [], lumber: [] } }]);
  });
  it('v1 の街の需要は、月が変わっても v2 と同じに動く', () => {
    const map = new GameMap(64, 1, generateTerrain({ size: 64, seed: 1 }));
    const sim = new Simulation(map, undefined, { multi: true, industry: true });
    const a = new Industries(map, sim.transit);
    a.restore({ v: 1, list: [], towns: [{ id: 1, stock: 500, price: 1, mGot: 3, lastGot: 0 }], regions: [], month: 0 });
    a.monthly(1);
    expect(a.townDemand(1)).toMatchObject({ lastGot: 3, mGot: 0 });
    expect(a.townDemand(1).stock).toBeLessThan(500);
    expect(a.save().towns[0].by).not.toHaveProperty('food');
  });
});

describe('AI が運ぶ候補(freightLegs)', () => {
  const src = (list: ReturnType<typeof newIndustry>[], towns: FreightSource['towns'], served?: Set<number>): FreightSource => ({
    near: (x0, y0, x1, y1) => list.filter((i) => i.x + 4 >= x0 && i.x <= x1 && i.y + 4 >= y0 && i.y <= y1),
    towns,
    served,
  });
  it('生産している産業ごとに、受けとるいちばん近い相手を1つ選ぶ。在庫のない加工場と範囲の外は選ばない', () => {
    const mine = newIndustry(1, 'mine', 100, 100);
    const millNear = newIndustry(2, 'mill', 140, 100);
    const millFar = newIndustry(3, 'mill', 100, 180);
    const factory = newIndustry(4, 'factory', 500, 500); // out of reach
    const farm = newIndustry(5, 'farm', 60, 100); // no food plant within reach
    const legs = freightLegs(src([mine, millNear, millFar, factory, farm], []), { x: 100, y: 100 }, 120);
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({ from: 1, cargo: 'ore', to: { kind: 'industry', id: 2 } });
    expect(legs[0].dist).toBeCloseTo(Math.hypot(41, 1), 5); // centre to centre
    // A mill with ore in stock makes steel; the nearest factory is too far
    millNear.stock = 50;
    expect(freightLegs(src([mine, millNear, factory], []), { x: 100, y: 100 }, 120).map((l) => l.from)).toEqual([1]);
  });
  it('街が受けとる貨物は、人口 300 以上の街へ。すでに貨物の路線が停まっている産業は、点数が半分', () => {
    const plant = newIndustry(8, 'foodplant', 100, 100);
    plant.stock = 10;
    plant.lastProd = 300;
    const towns = [
      { id: 1, x: 120, y: 101, pop: 100 },
      { id: 2, x: 160, y: 101, pop: 900 },
    ];
    const [leg] = freightLegs(src([plant], towns), { x: 100, y: 100 }, 200);
    expect(leg).toMatchObject({ from: 8, cargo: 'food', to: { kind: 'town', id: 2 } });
    const [half] = freightLegs(src([plant], towns, new Set([8])), { x: 100, y: 100 }, 200);
    expect(half.score).toBeCloseTo(leg.score / 2, 5);
  });
});
