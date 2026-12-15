import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { generateTerrain } from '../../world/terrain';
import { connect } from '../../world/roads';
import { FREIGHT_MODELS, modelsFor } from '../../data/models';
import { Transit } from '../network/transit';
import { CARGO_FARE, cargoFare } from '../network/fares';
import { Simulation } from '../simulation';
import { IND_EVERY, INDUSTRY_SPECS, PRICE_MAX, PRICE_MIN, RATE_MIN, RATE_START } from './config';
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
  it('同じ種なら同じ産業が、同じ場所にできる。鉱山・製鋼所・工場がそろう', () => {
    const a = world(5).industry!.list.map((i) => [i.id, i.kind, i.x, i.y]);
    const b = world(5).industry!.list.map((i) => [i.id, i.kind, i.x, i.y]);
    expect(a).toEqual(b);
    const kinds = new Set(a.map((x) => x[1]));
    expect(kinds).toEqual(new Set(['mine', 'mill', 'factory']));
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
      if (i.kind !== 'factory') for (const t of sim.map.towns) expect(Math.hypot(t.x - i.x, t.y - i.y)).toBeGreaterThan(20);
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
  it('街のある区画には、鉱山・製鋼所・工場がそろう', () => {
    for (const seed of [777, 11, 23]) {
      const map = new GameMap(1024, seed, generateTerrain({ size: 1024, seed }));
      const sim = new Simulation(map, undefined, { multi: true, industry: true });
      const kinds = new Set(sim.industry!.list.map((i) => i.kind));
      expect([seed, [...kinds].sort()]).toEqual([seed, ['factory', 'mill', 'mine']]);
    }
  });
});
