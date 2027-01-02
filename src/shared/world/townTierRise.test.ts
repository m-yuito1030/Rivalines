import { describe, expect, it } from 'vitest';
import { generateTerrain } from './terrain';
import { GameMap } from './gameMap';
import { Simulation } from '../sim/simulation';
import { SimBus } from '../sim/events';
import { CARGO_NEED, LOG_DAYS, PAX_NEED, RISE_DAYS, TIERS, TOWN_CENTRE_GAP, townForClient, townRadius, townTier, type Town } from './town';
import { foreignTile, growTown, makeRng, raiseTownTier, townsDayClose, type TownsDayHost } from './towns';
import type { TownNews } from './districts';

const town = (over: Partial<Town>): Town => ({ id: 1, name: 'A', x: 0, y: 0, pop: 0, houses: 0, roads: [], nextGrowth: 0, pax: 0, ...over });
/** A host with only towns (the day close of the towns reads nothing else of the map) */
const host = (towns: Town[]): TownsDayHost & { ups: { townId: number; from: number; to: number; day: number }[] } => {
  const bus = new SimBus();
  const ups: { townId: number; from: number; to: number; day: number }[] = [];
  bus.on('townTierUp', (e) => ups.push(e));
  towns.forEach((t, i) => (t.id = i + 1));
  return { map: { towns } as unknown as GameMap, bus, townsVer: 0, ups };
};
/** Close `days` days, feeding each town's riders and cargo for the day first */
const run = (h: TownsDayHost, from: number, days: number, feed: (t: Town) => { pax?: number; cargo?: number }) => {
  for (let d = from; d < from + days; d++) {
    for (const t of h.map.towns) {
      const f = feed(t);
      t.dayPax = (t.dayPax ?? 0) + (f.pax ?? 0);
      t.dayCargo = (t.dayCargo ?? 0) + (f.cargo ?? 0);
    }
    townsDayClose(h, d);
  }
};

describe('街の記録(R-10)', () => {
  it('締めでその日の乗客と貨物を直近30日の記録に移し、0に戻す。記録の無い古い街は初めての締めで作る', () => {
    const t = town({});
    const h = host([t]);
    run(h, 0, LOG_DAYS + 5, () => ({ pax: 3, cargo: 2 }));
    expect(t.log!.pax.length).toBe(LOG_DAYS);
    expect(t.log!.cargo.length).toBe(LOG_DAYS);
    expect(t.log!.pax.every((n) => n === 3)).toBe(true);
    expect(t.dayPax).toBe(0);
    expect(t.dayCargo).toBe(0);
  });

  it('街へ届いた貨物(cargoDelivered)がその日の貨物に足される。産業へ届いた分は足さない', () => {
    const sim = new Simulation(new GameMap(256, 3, generateTerrain({ size: 256, seed: 3 })));
    const t = sim.map.towns[0];
    sim.bus.emit('cargoDelivered', { companyId: 1, cargo: 'goods', units: 7, to: { kind: 'town', id: t.id }, tick: 0 });
    sim.bus.emit('cargoDelivered', { companyId: 1, cargo: 'goods', units: 5, to: { kind: 'industry', id: t.id }, tick: 0 });
    expect(t.dayCargo).toBe(7);
  });
});

describe('段階が上がる条件(R-10)', () => {
  const nearMax = (tier: number) => Math.ceil(TIERS[tier].max * 0.96);

  it('運び続けた村は30日分の記録がそろってから街に上がり、運ばない村は上がらない', () => {
    const fed = town({ tier: 0, pop: nearMax(0), x: 100, y: 100 });
    const idle = town({ tier: 0, pop: nearMax(0), x: 2000, y: 100 });
    const h = host([fed, idle]);
    run(h, 0, LOG_DAYS - 1, (t) => ({ pax: t === fed ? PAX_NEED[0] : 0 }));
    expect(townTier(fed)).toBe(0);
    run(h, LOG_DAYS - 1, 1, (t) => ({ pax: t === fed ? PAX_NEED[0] : 0 }));
    expect(townTier(fed)).toBe(1);
    expect(townTier(idle)).toBe(0);
    expect(h.ups).toEqual([{ townId: fed.id, from: 0, to: 1, day: LOG_DAYS - 1 }]);
  });

  it('同じ段階・同じ人口の街で、貨物を届けた街は上がり、届けない街は上がらない', () => {
    const a = town({ tier: 1, pop: nearMax(1), x: 100, y: 100 });
    const b = town({ tier: 1, pop: nearMax(1), x: 1100, y: 100 });
    const h = host([a, b]);
    run(h, 0, LOG_DAYS, (t) => ({ pax: PAX_NEED[1], cargo: t === a ? Math.ceil(CARGO_NEED[1] / LOG_DAYS) : 0 }));
    expect(townTier(a)).toBe(2);
    expect(townTier(b)).toBe(1);
  });

  it('人口が上限の手前まで来ていない街は上がらない', () => {
    const a = town({ tier: 0, pop: TIERS[0].max * 0.5 });
    const h = host([a]);
    run(h, 0, LOG_DAYS, () => ({ pax: PAX_NEED[0] * 10 }));
    expect(townTier(a)).toBe(0);
  });

  it('区画で上がるのは1日に1つまで。条件を大きく超えた街が先で、残りは次の日', () => {
    const a = town({ tier: 0, pop: nearMax(0), x: 100, y: 100 });
    const b = town({ tier: 0, pop: nearMax(0), x: 400, y: 400 });
    const h = host([a, b]);
    run(h, 0, LOG_DAYS, (t) => ({ pax: t === b ? PAX_NEED[0] * 2 : PAX_NEED[0] }));
    expect(h.ups.map((e) => e.townId)).toEqual([b.id]);
    run(h, LOG_DAYS, 1, () => ({ pax: PAX_NEED[0] }));
    expect(h.ups.map((e) => e.townId)).toEqual([b.id, a.id]);
  });

  it('同じ区画に首都があると首都には上がらない。首都の無い区画では上がる', () => {
    const capital = town({ tier: 4, pop: 400000, x: 500, y: 500 });
    const a = town({ tier: 3, pop: nearMax(3), x: 100, y: 100 });
    const b = town({ tier: 3, pop: nearMax(3), x: 1100, y: 100 });
    const h = host([capital, a, b]);
    run(h, 0, LOG_DAYS, () => ({ pax: PAX_NEED[3], cargo: Math.ceil(CARGO_NEED[3] / LOG_DAYS) }));
    expect(townTier(a)).toBe(3);
    expect(townTier(b)).toBe(4);
  });

  it('範囲は30日かけて新しい段階の広さになる。締めで段階が変わった日は townsVer が上がり、何も変わらない日は上がらない', () => {
    const t = town({ tier: 0, pop: nearMax(0) });
    const h = host([t]);
    run(h, 0, LOG_DAYS - 1, () => ({ pax: PAX_NEED[0] }));
    const v = h.townsVer;
    run(h, LOG_DAYS - 1, 1, () => ({ pax: 0 })); // a quiet day (the average still meets the need only with today's riders)
    expect(h.townsVer).toBe(v);
    run(h, LOG_DAYS, 1, () => ({ pax: PAX_NEED[0] * 2 }));
    expect(townTier(t)).toBe(1);
    expect(h.townsVer).toBe(v + 1);
    expect(townRadius(t)).toBe(TIERS[0].radius);
    let last = townRadius(t);
    for (let d = LOG_DAYS + 1; d <= LOG_DAYS + RISE_DAYS; d++) {
      run(h, d, 1, () => ({}));
      expect(townRadius(t)).toBeGreaterThan(last);
      last = townRadius(t);
    }
    expect(townRadius(t)).toBe(TIERS[1].radius);
    expect(t.rise).toBeUndefined();
  });
});

describe('ほかの街とぶつからない決まり', () => {
  it('ほかの街の中心の近くと、ほかの街の範囲の奥には置かない。大きな街の範囲の中に生まれた小さな街は自分の中心のまわりに置ける', () => {
    const big = town({ tier: 2, pop: 50000, x: 300, y: 300 });
    const small = town({ tier: 0, pop: 200, x: 340, y: 300 });
    const h = host([big, small]);
    const map = h.map;
    expect(foreignTile(map, small, 300 + TOWN_CENTRE_GAP, 300)).toBe(true);
    expect(foreignTile(map, small, 310 + TOWN_CENTRE_GAP, 300)).toBe(true); // deeper in the city than in the village
    expect(foreignTile(map, small, 342, 300)).toBe(false);
    expect(foreignTile(map, big, 340, 300 + TOWN_CENTRE_GAP - 1)).toBe(true);
    expect(foreignTile(map, big, 280, 300)).toBe(false);
  });

  it('街が育っても、新しい建物と道路はほかの街のものにならない所だけに置かれる', () => {
    const sim = new Simulation(new GameMap(512, 7, generateTerrain({ size: 512, seed: 7 })));
    const map = sim.map;
    const owner0 = Uint32Array.from({ length: map.size * map.size }, (_, i) => map.owner.get(i));
    const roads0 = map.towns.map((t) => t.roads.length);
    const rng = makeRng(1);
    for (let i = 0; i < 300; i++) for (const t of map.towns) growTown(map, t, 0, rng);
    let checked = 0;
    for (let i = 0; i < owner0.length; i++) {
      const o = map.owner.get(i);
      if (!o || o === owner0[i]) continue;
      checked++;
      expect(foreignTile(map, map.towns[o - 1], i % map.size, Math.floor(i / map.size))).toBe(false);
    }
    for (const [k, t] of map.towns.entries()) for (const idx of t.roads.slice(roads0[k])) expect(foreignTile(map, t, idx % map.size, Math.floor(idx / map.size))).toBe(false);
    expect(checked).toBeGreaterThan(0);
  }, 60_000);
});

describe('倍率が上がったときの人口の節目のニュース', () => {
  it('段階が上がって倍率で人口が増えると、締めで越えた節目の pop のニュースが1回ずつ出る(ニュースの先が無くても止まらない)', () => {
    const sim = new Simulation(new GameMap(512, 7, generateTerrain({ size: 512, seed: 7 })));
    const t = sim.map.towns[0];
    t.tier = 1;
    t.pop = 9000;
    t.milestone = 2; // past 1,000 and 5,000
    const news: Omit<TownNews, 'id' | 'tick'>[] = [];
    const rng = makeRng(2);
    raiseTownTier(t, 0, sim.bus);
    growTown(sim.map, t, 0, rng, 0, (e) => news.push(e));
    expect(news.filter((e) => e.kind === 'pop')).toEqual([]);
    const h: TownsDayHost = { map: sim.map, bus: sim.bus, townsVer: 0, pushNews: (e) => news.push(e) };
    for (let d = 1; d <= RISE_DAYS; d++) townsDayClose(h, d);
    expect(t.pop).toBeGreaterThan(17000);
    growTown(sim.map, t, 0, rng, 0, (e) => news.push(e));
    expect(news.filter((e) => e.kind === 'pop')).toEqual([{ kind: 'pop', town: t.name, townId: t.id, x: t.x, y: t.y, n: 10000 }]);
    // Without a sink the marks are still counted (the loop ends)
    const u = sim.map.towns[1];
    u.tier = 1;
    u.pop = 9900;
    u.milestone = 2;
    raiseTownTier(u, 0, sim.bus);
    for (let d = 1; d <= RISE_DAYS; d++) townsDayClose({ map: sim.map, bus: sim.bus, townsVer: 0 }, d);
    expect(u.milestone).toBe(3);
  });
});

describe('画面への街の送り方(10節)', () => {
  it('記録とその日の数は送らず、寂れているかを付ける', () => {
    const t = town({ roads: [1, 2], log: { pax: [1], cargo: [2] }, dayPax: 3, dayCargo: 4 });
    const c = townForClient(t, false) as Record<string, unknown>;
    expect(c.log).toBeUndefined();
    expect(c.dayPax).toBeUndefined();
    expect(c.dayCargo).toBeUndefined();
    expect(c.roads).toEqual([]);
    expect(c.declining).toBe(false);
    expect(c.name).toBe('A');
  });
});
