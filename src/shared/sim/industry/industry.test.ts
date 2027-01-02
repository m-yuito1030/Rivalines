import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { generateTerrain } from '../../world/terrain';
import { connect, canConnect } from '../../world/roads';
import { canConnectRail } from '../../world/rails';
import { canTerraform } from '../../world/terraform';
import { canPlaceAirport } from '../../world/airports';
import { planStation } from '../../world/stations';
import { planFacility } from '../../world/facilities';
import { layNewSubway } from '../../world/subway';
import { tryPlaceHouse } from '../../world/towns';
import { FREIGHT_MODELS, modelsFor } from '../../data/models';
import { Transit } from '../network/transit';
import { CARGO_FARE, cargoFare } from '../network/fares';
import { Simulation } from '../simulation';
import { SimBus, type SimEvents } from '../events';
import { GOODS_PER_POP_MONTH, IND_EVERY, IND_SIZE, INDUSTRY_SPECS, PRICE_MAX, PRICE_MIN, RATE_MIN, RATE_START, SUPPLY_DAYS, WOOD_PER_HOUSE } from './config';
import { mineOutputMultiplier, produce, receive, stepPrice, updateProcessorPrice, updateRate, updateTown } from './economy';
import { Industries } from './industries';
import { newIndustry, placeIndustriesRegion } from './placement';

describe('生産と加工', () => {
  it('鉄鉱山は、稼働率と月ごとの産出量の倍率に応じて鉄鉱石を出す', () => {
    const m = newIndustry(1, 'mine', 0, 0);
    m.rate = 1;
    expect(produce(m)).toBe(INDUSTRY_SPECS.mine.base);
    m.rate = 0.5;
    expect(produce(m)).toBe(INDUSTRY_SPECS.mine.base / 2);
    expect(produce(m, 0.9)).toBe(9);
  });
  it('製鋼所は、原料がないと止まり、届くと動く', () => {
    const mill = newIndustry(2, 'mill', 0, 0);
    mill.rate = 1;
    expect(produce(mill)).toBe(0);
    expect(mill.idle).toBe(true);
    receive(mill, 30);
    expect(produce(mill)).toBe(INDUSTRY_SPECS.mill.base); // 1回に加工できる量まで
    expect(mill.idle).toBe(false);
    expect(mill.stock).toBe(30 - INDUSTRY_SPECS.mill.base);
    expect(produce(mill)).toBe(30 - INDUSTRY_SPECS.mill.base); // 残りを加工
    expect(produce(mill)).toBe(0);
    expect(mill.idle).toBe(true);
  });
  it('端数は次に持ち越す(少しずつの生産でも消えない)', () => {
    const m = newIndustry(1, 'mine', 0, 0);
    m.rate = 0.13;
    let sum = 0;
    for (let i = 0; i < 100; i++) sum += produce(m);
    expect(sum).toBe(Math.floor(INDUSTRY_SPECS.mine.base * 0.13 * 100 + 1e-9));
  });
});

describe('稼働率', () => {
  it('運ばれた割合が高いと上がり、運ばれないと下がる(下限あり)', () => {
    const m = newIndustry(1, 'mine', 0, 0);
    expect(m.rate).toBe(RATE_START);
    m.mProd = 100;
    m.mShip = 100;
    updateRate(m);
    expect(m.rate).toBeGreaterThan(RATE_START);
    expect(m.lastShare).toBe(1);
    const high = m.rate;
    for (let k = 0; k < 20; k++) {
      m.mProd = 100;
      m.mShip = 0;
      updateRate(m);
    }
    expect(m.rate).toBeLessThan(high);
    expect(m.rate).toBe(RATE_MIN);
    expect(m.mProd).toBe(0); // 月の集計は消える
  });
  it('加工場が何も作らなかった月は、稼働率が下がる', () => {
    const mill = newIndustry(2, 'mill', 0, 0);
    updateRate(mill);
    expect(mill.rate).toBeLessThan(RATE_START);
  });
});

describe('価格(需給)', () => {
  it('余ると下がり、足りないと上がる。基準の0.5〜2倍に収まる', () => {
    expect(stepPrice(1, 10)).toBeLessThan(1);
    expect(stepPrice(1, 0)).toBeGreaterThan(1);
    expect(stepPrice(1, 1)).toBe(1);
    let p = 1;
    for (let k = 0; k < 50; k++) p = stepPrice(p, 0);
    expect(p).toBe(PRICE_MAX);
    for (let k = 0; k < 50; k++) p = stepPrice(p, 100);
    expect(p).toBe(PRICE_MIN);
  });
  it('製鋼所: 原料の在庫が多いと値下がり、空なら値上がり', () => {
    const mill = newIndustry(2, 'mill', 0, 0);
    updateProcessorPrice(mill);
    expect(mill.price).toBeGreaterThan(1);
    receive(mill, 100000);
    updateProcessorPrice(mill);
    updateProcessorPrice(mill);
    expect(mill.price).toBeLessThan(1);
  });
  it('街: 人口に比例して商品を使い、届いた量で価格が動く', () => {
    const d = { id: 1, stock: 0, price: 1, mGot: 0, lastGot: 0 };
    updateTown(d, 1000);
    expect(d.price).toBeGreaterThan(1); // 何も届かない
    d.stock = 100000;
    d.mGot = 100000;
    updateTown(d, 1000);
    expect(d.stock).toBeLessThan(100000); // 使った
    expect(d.lastGot).toBe(100000);
    expect(d.price).toBeLessThan(1.1);
  });
});

describe('鉱山の月ごとの産出量', () => {
  it('基準の90〜110%で変動し、同じ種・鉱山・月なら同じ値になる', () => {
    const yields = (seed: number, id: number) => Array.from({ length: 200 }, (_, month) => mineOutputMultiplier(seed, id, month));
    const first = yields(42, 17);
    expect(first.every((value) => value >= 0.9 && value <= 1.1)).toBe(true);
    expect(Math.min(...first)).toBeLessThan(1);
    expect(Math.max(...first)).toBeGreaterThan(1);
    expect(yields(42, 17)).toEqual(first);
    expect(yields(43, 17)).not.toEqual(first);
    expect(yields(42, 18)).not.toEqual(first);
  });
});

describe('置き場所(世界の種で決まる)', () => {
  const world = (seed: number) => new Simulation(new GameMap(512, seed, generateTerrain({ size: 512, seed })), undefined, { multi: true, industry: true });
  it('同じ種なら同じ産業が、同じ場所にできる。3つの流れの産業がそろう', () => {
    const a = world(5).industry!.list.map((i) => [i.id, i.kind, i.x, i.y]);
    const b = world(5).industry!.list.map((i) => [i.id, i.kind, i.x, i.y]);
    expect(a).toEqual(b);
    const kinds = new Set(a.map((x) => x[1]));
    expect(kinds).toEqual(new Set(['mine', 'mill', 'factory', 'farm', 'port', 'foodplant', 'forest', 'sawmill']));
  });
  it('種が違えば、場所も違う', () => {
    const a = world(5).industry!.list.map((i) => [i.x, i.y]);
    const b = world(6).industry!.list.map((i) => [i.x, i.y]);
    expect(a).not.toEqual(b);
  });
  it('産業は陸の上にあり、鉱山・製鋼所は街の中心から離れている', () => {
    const sim = world(5);
    for (const i of sim.industry!.list) {
      expect(sim.map.heightAt(i.x + 1, i.y + 1)).toBeGreaterThan(SEA_LEVEL);
      if (i.kind !== 'factory' && i.kind !== 'port') for (const t of sim.map.towns) expect(Math.hypot(t.x - i.x, t.y - i.y)).toBeGreaterThan(20);
    }
  });
  it('産業の置き方は、街の成長の乱数を使わない(INDUSTRY を入れても、街は同じ)', () => {
    const off = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), undefined, { multi: true });
    const on = world(5);
    expect(on.map.towns.map((t) => [t.x, t.y, t.pop])).toEqual(off.map.towns.map((t) => [t.x, t.y, t.pop]));
    for (let k = 0; k < 3000; k++) {
      off.step();
      on.step();
    }
    expect(on.map.towns.map((t) => t.pop)).toEqual(off.map.towns.map((t) => t.pop));
  });
  it('地域ごとの置き方は、何度呼んでも同じ', () => {
    const map = new GameMap(512, 9, generateTerrain({ size: 512, seed: 9 }));
    expect(placeIndustriesRegion(map, 0, 0, [])).toEqual(placeIndustriesRegion(map, 0, 0, []));
  });
});

describe('運賃(fares.ts)', () => {
  it('距離・貨物の種類・価格で決まる', () => {
    expect(cargoFare('ore', 10, 0, 1)).toBe(10 * CARGO_FARE.ore.base);
    expect(cargoFare('ore', 10, 50, 1)).toBe(10 * (CARGO_FARE.ore.base + 50 * CARGO_FARE.ore.perTile));
    expect(cargoFare('goods', 10, 50, 1)).toBeGreaterThan(cargoFare('ore', 10, 50, 1));
    expect(cargoFare('steel', 10, 50, 2)).toBe(cargoFare('steel', 10, 50, 1) * 2);
  });
});

/** A straight road with a mine at one end and a mill at the other */
function line() {
  const size = 64;
  const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
  for (let x = 5; x < 50; x++) connect(map, x, 10, 1, false);
  const t = new Transit(map);
  const ind = new Industries(map, t);
  const mine = newIndustry(1, 'mine', 6, 12);
  mine.rate = 1;
  const mill = newIndustry(2, 'mill', 46, 12);
  ind.place(mine);
  ind.place(mill);
  const a = t.addStop(7, 10)!;
  const b = t.addStop(47, 10)!;
  let paid = 0;
  t.onFare = (_m, amount) => (paid += amount);
  return { map, t, ind, mine, mill, a, b, paid: () => paid };
}

describe('停留所と貨物', () => {
  it('集客圏の産業を拾い、受けとる貨物が分かる', () => {
    const { ind, a, b } = line();
    expect(a.inds).toEqual([1]);
    expect(b.inds).toEqual([2]);
    expect(ind.accepts(a).has('ore')).toBe(false);
    expect(ind.accepts(b).has('ore')).toBe(true);
  });
  it('貨物の路線に車両がいないと、鉱山の生産は停留所に流れない', () => {
    const { t, ind, a, b } = line();
    t.addRoute([a.id, b.id], true);
    ind.step();
    expect(a.cargo?.ore ?? 0).toBe(0);
  });
  it('貨物の待ち行列は、乗客の待ち人数とは別', () => {
    const { t, ind, a, b } = line();
    const r = t.addRoute([a.id, b.id], true)!;
    t.addVehicle(r.id, 0, 0, { modelId: FREIGHT_MODELS[0].id });
    ind.step();
    expect(a.cargo?.ore).toBeGreaterThan(0);
    expect(a.waiting).toBe(0);
  });
  it('積み降ろし: 貨物バスが鉄鉱石を積んで、製鋼所の停留所で降ろし、運賃が入る', () => {
    const { t, ind, a, b, mill, paid } = line();
    const r = t.addRoute([a.id, b.id], true)!;
    const v = t.addVehicle(r.id, 0, 0, { modelId: FREIGHT_MODELS[0].id })!;
    a.cargo = { ore: 50 };
    ind.load(v, r, a);
    expect(v.load).toBe(v.cap);
    expect(a.cargo.ore).toBe(50 - v.cap);
    expect(v.freight).toEqual([['ore', v.cap, a.id]]);
    ind.unload(v, r, b);
    expect(v.load).toBe(0);
    expect(mill.stock).toBe(v.cap);
    expect(paid()).toBeCloseTo(cargoFare('ore', v.cap, 40, 1));
  });
  it('受けとる停留所がない貨物は積まない(行き場のない貨物で詰まらない)', () => {
    const { t, ind, a, b } = line();
    const r = t.addRoute([a.id, b.id], true)!;
    const v = t.addVehicle(r.id, 0, 0, { modelId: FREIGHT_MODELS[0].id })!;
    b.cargo = { steel: 30 };
    ind.load(v, r, b); // 鋼材を受けとる停留所が路線にない
    expect(v.load).toBe(0);
  });
  it('乗客は貨物の路線を使わない', () => {
    const { t, a, b } = line();
    t.addRoute([a.id, b.id], true);
    expect([...t.realRoutes()]).toEqual([]);
  });
  it('貨物バスは乗客の路線に、乗客のバスは貨物の路線に買えない', () => {
    const { t, a, b } = line();
    const d = t.addDepot(20, 10).depot!;
    const pax = t.addRoute([a.id, b.id])!;
    const fr = t.addRoute([a.id, b.id], true)!;
    expect(t.buyVehicle(d.id, pax.id, FREIGHT_MODELS[0].id, 1, 0).reason).toBeTruthy();
    expect(t.buyVehicle(d.id, fr.id, 'bus-s', 1, 0).reason).toBeTruthy();
    expect(fr.modelId).toBe(FREIGHT_MODELS[0].id);
  });
});

describe('運ぶと製鋼所が動き、運ばないと止まる(走らせて確かめる)', () => {
  it('貨物バスが走ると鉄鉱石が届いて鋼材が出る。バスを外すと製鋼所は止まる', () => {
    const { t, ind, mill, a, b, paid } = line();
    const r = t.addRoute([a.id, b.id], true)!;
    t.addVehicle(r.id, 0, 0, { modelId: FREIGHT_MODELS[1].id });
    let tick = 0;
    const run = (n: number) => {
      for (let k = 0; k < n; k++) {
        t.step(++tick);
        if (tick % IND_EVERY === 0) ind.step();
      }
    };
    run(IND_EVERY * 12);
    expect(mill.mGot).toBeGreaterThan(0);
    expect(mill.mProd).toBeGreaterThan(0); // 鋼材ができた
    expect(mill.idle).toBe(false);
    expect(paid()).toBeGreaterThan(0);
    t.removeRoute(r.id);
    run(IND_EVERY * 30);
    expect(mill.stock).toBe(0);
    expect(mill.idle).toBe(true);
  });
});

describe('鉄鉱山から街までの貨物輸送', () => {
  it('鉄鉱石・鋼材・商品を順に運び、各路線に運賃が入る', () => {
    const size = 64;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
    const town = { id: 1, name: '貨物試験市', x: 51, y: 11, pop: 500, houses: 1, roads: [], nextGrowth: Infinity, pax: 0 };
    map.towns.push(town);
    const house = map.idx(town.x, town.y);
    map.building.set(house, 1);
    map.owner.set(house, town.id);
    for (let x = 7; x <= 52; x++) connect(map, x, 10, 1, false);
    const t = new Transit(map);
    const ind = new Industries(map, t);
    ind.place(newIndustry(1, 'mine', 9, 12));
    const mill = newIndustry(2, 'mill', 23, 12);
    const factory = newIndustry(3, 'factory', 37, 12);
    ind.place(mill);
    ind.place(factory);
    const stops = [9, 23, 37, 51].map((x) => t.addStop(x, 10)!);
    const routes = stops.slice(1).map((stop, i) => t.addRoute([stops[i].id, stop.id], true)!);
    for (const route of routes) t.addVehicle(route.id, 0, 0, { modelId: FREIGHT_MODELS[0].id });
    const fares = new Map<number, number>();
    t.onFare = (_mode, amount, routeId) => fares.set(routeId, (fares.get(routeId) ?? 0) + amount);
    const demand = ind.townDemand(town.id);
    for (let tick = 1; tick <= IND_EVERY * 12 && demand.stock === 0; tick++) {
      t.step(tick);
      if (tick % IND_EVERY === 0) ind.step();
    }
    expect(mill.mGot).toBeGreaterThan(0);
    expect(factory.mGot).toBeGreaterThan(0);
    expect(demand.stock).toBeGreaterThan(0);
    expect(town.pax).toBeGreaterThan(0);
    for (const route of routes) expect(fares.get(route.id) ?? 0).toBeGreaterThan(0);
  });
});

describe('産業施設の敷地', () => {
  const flatWorld = () => {
    const size = 64;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
    const transit = new Transit(map);
    return { map, transit, ind: new Industries(map, transit) };
  };

  it('施設の種類に応じた広さを確保し、地上の建設と整地を防ぐ', () => {
    const { map, ind } = flatWorld();
    const industries = [newIndustry(1, 'mine', 12, 12), newIndustry(2, 'mill', 22, 12), newIndustry(3, 'factory', 32, 12)];
    for (const site of industries) {
      ind.place(site);
      const size = IND_SIZE[site.kind];
      expect(ind.near(site.x + size - 1, site.y + size - 1, site.x + size - 1, site.y + size - 1)).toContain(site);
      expect(ind.near(site.x + size, site.y, site.x + size, site.y)).not.toContain(site);
    }
    expect(map.industryTiles.size).toBe(4 + 16 + 9);
    expect(canConnect(map, 11, 12, 1)).toBe(false);
    expect(canConnectRail(map, 11, 12, 1)).toBe(false);
    expect(canConnect(map, 10, 12, 1)).toBe(true);
    expect(canTerraform(map, 13, 13)).toBe(false);
    expect(canTerraform(map, 14, 13)).toBe(true);
    expect(canPlaceAirport(map, 12, 12)).toBe(false);
    expect(planStation(map, 12, 12, { axis: 0, len: 2, tracks: 1, design: 0 }, () => false).ok).toBe(false);
    expect(planFacility(map, 12, 12, 'stadium', () => false).ok).toBe(false);

    layNewSubway(map, { x: 11, y: 12 }, { x: 14, y: 12 }, 1, 1, { afford: () => true, pay: () => true, msg: () => {} });
    expect(map.subway.get(map.idx(12, 12))).not.toBe(0);
  });

  it('街は産業施設の敷地に家を建てない', () => {
    const { map, ind } = flatWorld();
    ind.place(newIndustry(1, 'mine', 12, 12));
    connect(map, 11, 12, 0, false);
    const town = { id: 1, name: '試験市', x: 11, y: 12, pop: 500, houses: 0, roads: [map.idx(11, 12)], nextGrowth: Infinity, pax: 0 };
    // The first draw picks the only road, the second picks the east side of it.
    const rng = (() => {
      let called = 0;
      return () => (called++ % 2 ? 0.3 : 0);
    })();
    expect(tryPlaceHouse(map, town, rng)).toBe(false);
    expect(map.building.get(map.idx(12, 12))).toBe(0);
  });

  it('旧セーブの道路と他の施設を残し、バス停の集客圏を優先して重なった施設を移す', () => {
    const { map, transit, ind } = flatWorld();
    // A mill used to overlap a road through the first row of its footprint.
    for (let x = 22; x < 31; x++) connect(map, x, 22, 1, false);
    const stop = transit.addStop(24, 22)!;
    stop.inds = [1];
    const road = map.road.get(stop.idx);
    const mill = { ...newIndustry(1, 'mill', 24, 22), stock: 37 };
    const mine = newIndustry(2, 'mine', 24, 23);
    // No regions: the v3 kinds are not placed, so only the two sites below are reserved
    ind.restore({ v: 1, list: [mill, mine], towns: [], regions: [], month: 0 });

    expect(map.road.get(stop.idx)).toBe(road);
    expect(map.industryTiles.has(stop.idx)).toBe(false);
    expect(ind.get(mine.id)).toMatchObject({ x: mine.x, y: mine.y });
    expect(ind.get(mill.id)).toMatchObject({ stock: 37 });
    expect(ind.get(mill.id)).not.toMatchObject({ x: mill.x, y: mill.y });
    expect(map.industryTiles.size).toBe(20);
    expect(stop.inds).toContain(mill.id);

    const saved = ind.save();
    ind.restore(saved);
    expect(ind.save()).toEqual(saved);
  });

  it('近くに空き地がない場合は既存の建物を残し、施設の操業を続ける', () => {
    const { map, ind } = flatWorld();
    for (let y = 0; y < map.size; y++) for (let x = 0; x < map.size; x++) map.building.set(map.idx(x, y), 1);
    const mine = newIndustry(1, 'mine', 30, 30);
    ind.restore({ v: 1, list: [mine], towns: [], regions: [0], month: 0 });

    expect(map.industryTiles.size).toBe(0);
    expect(map.building.get(map.idx(mine.x, mine.y))).toBe(1);
    ind.step();
    expect(ind.get(mine.id)!.mProd).toBeGreaterThan(0);
    expect(ind.view(ind.get(mine.id)!)).toMatchObject({ x: mine.x, y: mine.y, unreserved: true });
  });
});

describe('保存と読み込み', () => {
  it('セーブして読み直すと、産業・停留所の貨物・車両の積み荷が同じ', () => {
    const sim = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), undefined, { multi: true, industry: true });
    const i0 = sim.industry!.list[0];
    i0.rate = 0.37;
    i0.stock = 12;
    sim.industry!.townDemand(1).stock = 55;
    const json = JSON.parse(JSON.stringify(sim.state()));
    const map2 = new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 }));
    const back = new Simulation(map2, json, { multi: true, industry: true });
    expect(back.industry!.save()).toEqual(sim.industry!.save());
    expect(back.state().industry).toEqual(json.industry);
  });
  it('旧セーブで枯渇した鉱山も同じ場所で生産を再開し、月が変わっても移らない', () => {
    const { ind, mine, a, map } = line();
    const { list, ...saved } = ind.save();
    ind.restore({
      ...saved,
      month: 500,
      list: list.map((i) =>
        i.id === mine.id
          ? {
              ...i,
              life: 0,
              gen: 1,
              sites: [
                [12, 18],
                [mine.x, mine.y],
              ],
            }
          : i,
      ),
    });
    const restored = ind.get(mine.id)!;
    expect([restored.x, restored.y]).toEqual([mine.x, mine.y]);
    ind.step();
    expect(restored.mProd).toBe(Math.floor(INDUSTRY_SPECS.mine.base * mineOutputMultiplier(map.seed, mine.id, 500)));
    ind.monthly(900);
    ind.step();
    expect([restored.x, restored.y]).toEqual([mine.x, mine.y]);
    expect(a.inds).toContain(mine.id);
    expect(restored.mProd).toBeGreaterThan(0);
    expect(ind.save().list.find((i) => i.id === mine.id)).not.toHaveProperty('sites');
  });
  it('停留所の貨物と、車両の積み荷も保存される', () => {
    const { t, a, b } = line();
    const r = t.addRoute([a.id, b.id], true)!;
    const v = t.addVehicle(r.id, 0, 0, { modelId: FREIGHT_MODELS[0].id })!;
    a.cargo = { ore: 7 };
    v.freight = [['ore', 5, a.id]];
    v.load = 5;
    const saved = JSON.parse(JSON.stringify(t.save()));
    const t2 = new Transit(t.map);
    t2.restore(saved);
    expect(t2.stops.get(a.id)!.cargo).toEqual({ ore: 7 });
    expect(t2.routes.get(r.id)!.freight).toBe(true);
    expect(t2.vehicles[0].freight).toEqual([['ore', 5, a.id]]);
  });
  it('産業のない古いセーブも読め、INDUSTRY を入れると産業ができる(移行)', () => {
    const old = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), undefined, { multi: true });
    const json = JSON.parse(JSON.stringify(old.state()));
    expect(json.industry).toBeUndefined();
    const sim = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), json, { multi: true, industry: true });
    expect(sim.industry!.list.length).toBeGreaterThan(0);
    expect(sim.industry!.month).toBe(sim.monthNow);
  });
  it('INDUSTRY を切っても、産業のデータはセーブに残る(あとで入れ直せる)', () => {
    const on = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), undefined, { multi: true, industry: true });
    const json = JSON.parse(JSON.stringify(on.state()));
    const off = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), json, { multi: true });
    expect(off.industry).toBeUndefined();
    expect(off.state().industry).toEqual(json.industry);
  });
});

describe('INDUSTRY=0 の世界は今までどおり', () => {
  it('セーブに産業の項目がなく、停留所に産業・貨物の項目がない', () => {
    const sim = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), undefined, { multi: true });
    expect(sim.industry).toBeUndefined();
    expect('industry' in sim.state()).toBe(false);
    const town = sim.map.towns[0];
    const s = sim.transit.addStop(town.x, town.y);
    if (s) expect('inds' in s || 'cargo' in s).toBe(false);
  });
  it('乗客の車種一覧に貨物バスは出ない', () => {
    expect(modelsFor('road').some((m) => m.freight)).toBe(false);
  });
});

describe('月ごとの更新', () => {
  it('新しい月に稼働率・価格が動き、同じ月に2度は動かない', () => {
    const { ind, mine, mill } = line();
    mine.mProd = 100;
    mine.mShip = 0;
    ind.monthly(1);
    const r = mine.rate;
    expect(r).toBeLessThan(1);
    expect(mill.price).toBeGreaterThan(1);
    ind.monthly(1);
    expect(mine.rate).toBe(r);
  });
});

describe('置き場所(種をいくつか変えても)', () => {
  it('街のある区画には、鉱山・製鋼所・工場と、農場・食品工場・森林・製材工場がそろう', () => {
    for (const seed of [777, 11, 23]) {
      const map = new GameMap(1024, seed, generateTerrain({ size: 1024, seed }));
      const sim = new Simulation(map, undefined, { multi: true, industry: true });
      const kinds = new Set(sim.industry!.list.map((i) => i.kind));
      for (const k of ['mine', 'mill', 'factory', 'farm', 'foodplant', 'forest', 'sawmill']) expect([seed, kinds.has(k as never)]).toEqual([seed, true]);
    }
  });
});

/** A road from a factory to a town, with a bus to hear `cargoDelivered` (G-3) */
function townLine() {
  const size = 64;
  const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
  const town = { id: 1, name: '貨物試験市', x: 51, y: 11, pop: 500, houses: 1, roads: [], nextGrowth: Infinity, pax: 0 };
  map.towns.push(town);
  const house = map.idx(town.x, town.y);
  map.building.set(house, 1);
  map.owner.set(house, town.id);
  for (let x = 7; x <= 52; x++) connect(map, x, 10, 1, false);
  const t = new Transit(map);
  const bus = new SimBus();
  const got: SimEvents['cargoDelivered'][] = [];
  bus.on('cargoDelivered', (e) => got.push(e));
  const ind = new Industries(map, t, bus);
  const mill = newIndustry(2, 'mill', 23, 12);
  ind.place(mill);
  const a = t.addStop(9, 10)!;
  const b = t.addStop(23, 10)!;
  const c = t.addStop(51, 10)!;
  const r = t.addRoute([a.id, b.id, c.id], true)!;
  r.owner = 7;
  const v = t.addVehicle(r.id, 0, 0, { modelId: FREIGHT_MODELS[0].id })!;
  /** Deliver `units` of `k` at the town's stop */
  const toTown = (k: 'goods' | 'food' | 'lumber', units: number) => {
    v.freight = [[k, units, a.id]];
    v.load = units;
    ind.unload(v, r, c);
  };
  return { map, town, ind, mill, a, b, c, r, v, got, toTown };
}

describe('街への効果の口(G-3)', () => {
  it('PT-G3-1: 荷を下ろすと、会社・種類・量・行き先の付いた cargoDelivered が出る(街にも加工場にも)', () => {
    const { ind, mill, a, b, r, v, got, toTown, town } = townLine();
    v.freight = [['ore', 12, a.id]];
    v.load = 12;
    v.arrived = 345;
    ind.unload(v, r, b);
    expect(got).toEqual([{ companyId: 7, cargo: 'ore', units: 12, to: { kind: 'industry', id: mill.id }, tick: 345 }]);
    toTown('food', 9);
    expect(got[1]).toMatchObject({ companyId: 7, cargo: 'food', units: 9, to: { kind: 'town', id: town.id } });
  });
  it('PT-G3-2: 受けとる相手がいない荷は下ろさず、知らせも出ない', () => {
    const { ind, a, c, r, v, got } = townLine();
    v.freight = [['ore', 5, a.id]];
    v.load = 5;
    ind.unload(v, r, c);
    expect(got).toEqual([]);
    expect(v.load).toBe(5);
  });
  it('PT-G3-3: 出た cargoDelivered は、束 H の街の記録(dayCargo)にそのまま足される', () => {
    const sim = new Simulation(new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 10)), undefined, { industry: true });
    const town = { id: 1, name: '貨物試験市', x: 30, y: 30, pop: 500, houses: 1, roads: [], nextGrowth: Infinity, pax: 0 };
    sim.map.towns.push(town);
    const seen: number[] = [];
    sim.bus.on('cargoDelivered', (e) => seen.push(e.units));
    // The Simulation hands its own bus to the industries
    (sim.industry as unknown as { bus: SimBus }).bus.emit('cargoDelivered', { companyId: 1, cargo: 'food', units: 4, to: { kind: 'town', id: 1 }, tick: 0 });
    expect(seen).toEqual([4]);
    expect(sim.map.towns[0].dayCargo).toBe(4);
  });
  it('PT-G3-4: townSupply は直近30日に届いた量で決まり、月初めの在庫の減りでは変わらない', () => {
    const { ind, town, toTown } = townLine();
    const need = town.pop * GOODS_PER_POP_MONTH; // 30 days of demand
    expect(ind.townSupply(town.id, 'food')).toBe(0);
    for (let day = 0; day < 10; day++) {
      toTown('food', need / 20);
      ind.daily();
    }
    expect(ind.townSupply(town.id, 'food')).toBeCloseTo(0.5);
    expect(ind.townSupply(town.id, 'lumber')).toBe(0);
    ind.monthly(1);
    expect(ind.townDemand(town.id, 'food').stock).toBe(0);
    expect(ind.townSupply(town.id, 'food')).toBeCloseTo(0.5);
    toTown('food', need * 2);
    expect(ind.townSupply(town.id, 'food')).toBeCloseTo(0.5); // today is counted once the day closes
    ind.daily();
    expect(ind.townSupply(town.id, 'food')).toBe(1);
    // After 30 days without deliveries, nothing is counted any more
    for (let day = 0; day < SUPPLY_DAYS; day++) ind.daily();
    expect(ind.townSupply(town.id, 'food')).toBe(0);
    expect(ind.towns.get(town.id)!.got30.food).toEqual([]);
  });
  it('PT-G3-5: 30日より前に届いた分は数えない', () => {
    const { ind, town, toTown } = townLine();
    toTown('goods', 100);
    for (let day = 0; day < SUPPLY_DAYS; day++) ind.daily();
    expect(ind.towns.get(town.id)!.got30.goods.length).toBe(SUPPLY_DAYS + 1);
    expect(ind.townSupply(town.id, 'goods')).toBeGreaterThan(0);
    ind.daily();
    expect(ind.townSupply(town.id, 'goods')).toBe(0);
  });
  it('PT-G3-5b: 締めのあと(7番)に読むと、終わった30日分がそろって数えられる', () => {
    const { ind, town, toTown } = townLine();
    const need = town.pop * GOODS_PER_POP_MONTH;
    for (let day = 0; day < SUPPLY_DAYS + 5; day++) {
      toTown('food', need / SUPPLY_DAYS);
      ind.daily();
    }
    expect(ind.townSupply(town.id, 'food')).toBeCloseTo(1, 10);
    toTown('food', need); // during the day, today does not change it
    expect(ind.townSupply(town.id, 'food')).toBeCloseTo(1, 10);
  });
  it('PT-G3-6: consumeWood は木材の在庫があるときだけ使って true を返す', () => {
    const { ind, town, toTown } = townLine();
    expect(ind.consumeWood(town)).toBe(false);
    toTown('lumber', WOOD_PER_HOUSE + 2);
    expect(ind.consumeWood(town)).toBe(true);
    expect(ind.townDemand(town.id, 'lumber').stock).toBe(2);
    expect(ind.consumeWood(town)).toBe(false);
    expect(ind.townDemand(town.id, 'lumber').stock).toBe(2);
  });
  it('PT-G3-7(R-57): 届いた量の記録はセーブで残り、記録のない古いセーブは 0 から始まる', () => {
    const { ind, town, toTown, map } = townLine();
    toTown('food', 30);
    ind.daily();
    const saved = JSON.parse(JSON.stringify(ind.save()));
    const back = new Industries(map, new Transit(map));
    back.restore(saved);
    expect(back.townSupply(town.id, 'food')).toBeCloseTo(ind.townSupply(town.id, 'food'));
    const old = new Industries(map, new Transit(map));
    old.restore({ ...saved, towns: saved.towns.map(({ got30: _g, ...t }: { got30: unknown }) => t) });
    expect(old.townSupply(town.id, 'food')).toBe(0);
    expect(old.townDemand(town.id, 'food').stock).toBe(30);
  });
});
