import { describe, expect, it } from 'vitest';
import { generateTerrain } from './terrain';
import { GameMap } from './gameMap';
import { Simulation } from '../sim/simulation';
import { SimBus } from '../sim/events';
import { DECLINE_DAYS, DECLINE_SHARE, PROTECT_DAYS, SERVED_MIN, townForClient, type Town } from './town';
import { declineDays, growTown, isDeclining, madeUp, makeRng, servedBy, townOfTile, townsDayClose, type TownsDayHost } from './towns';

const town = (over: Partial<Town>): Town => ({ id: 1, name: 'A', x: 0, y: 0, pop: 0, houses: 0, roads: [], nextGrowth: 0, pax: 0, tier: 0, ...over });
/** A host with only towns (no buildings: nothing is pulled down) */
const host = (towns: Town[], over: Partial<TownsDayHost> = {}): TownsDayHost & { first: { townId: number; companyId: number; day: number }[] } => {
  const bus = new SimBus();
  const first: { townId: number; companyId: number; day: number }[] = [];
  bus.on('townFirstService', (e) => first.push(e));
  towns.forEach((t, i) => (t.id = i + 1));
  return { map: { towns, seed: 1 } as unknown as GameMap, bus, townsVer: 0, first, ...over };
};
/** Close days from..from+days-1; `feed` gives the day's riders and the companies that carried them */
const run = (h: TownsDayHost, from: number, days: number, feed: (t: Town, d: number) => { pax?: number; by?: number[] } = () => ({})) => {
  for (let d = from; d < from + days; d++) {
    for (const t of h.map.towns) {
      const f = feed(t, d);
      t.dayPax = (t.dayPax ?? 0) + (f.pax ?? 0);
      if (f.by) t.dayBy = [...f.by];
    }
    townsDayClose(h, d);
  }
};
const newSim = () => new Simulation(new GameMap(256, 3, generateTerrain({ size: 256, seed: 3 })), undefined, { multi: true });

describe('寂れの判定(R-11)', () => {
  it('運ばれない日が30日続くと寂れ、運ばれた日で数えが0に戻る。一度も便が来ていない街は寂れない', () => {
    const served = town({});
    const never = town({});
    const h = host([served, never]);
    run(h, 0, 1, (t) => (t === served ? { pax: SERVED_MIN[0], by: [3] } : {}));
    expect(served.everServed).toBe(true);
    run(h, 1, DECLINE_DAYS - 1);
    expect(isDeclining(served)).toBe(false);
    run(h, DECLINE_DAYS, 1);
    expect(isDeclining(served)).toBe(true);
    expect(served.decline!.noticed).toBe(true);
    expect(isDeclining(never)).toBe(false);
    expect(never.decline!.streak).toBe(0);
    run(h, DECLINE_DAYS + 1, 1, (t) => (t === served ? { pax: SERVED_MIN[0] } : {}));
    expect(isDeclining(served)).toBe(false);
    expect(served.decline).toEqual({ streak: 0, budget: 0, noticed: false });
  });

  it('食品が届いている街は寂れ始めるまでの日数が長い', () => {
    const fed = town({});
    const bare = town({});
    const h = host([fed, bare], { townSupply: (id) => (id === 1 ? 1 : 0) });
    run(h, 0, 1, () => ({ pax: SERVED_MIN[0] }));
    run(h, 1, DECLINE_DAYS);
    expect(isDeclining(bare)).toBe(true);
    expect(isDeclining(fed)).toBe(false);
    run(h, DECLINE_DAYS + 1, declineDays(1) - DECLINE_DAYS);
    expect(isDeclining(fed)).toBe(true);
  });

  it('守られている会社がつないでいない日は数えず、つないでいる日や守られない会社だけの日は数える', () => {
    const t = town({});
    let prot = true;
    const online = new Set<number>();
    const h = host([t], { onlineToday: online, isProtected: (id) => id === 5 && prot, routeTowns: () => new Map([[1, new Set([5])]]) });
    run(h, 0, 1, () => ({ pax: SERVED_MIN[0], by: [5] }));
    run(h, 1, 10);
    expect(t.decline!.streak).toBe(0);
    online.add(5);
    run(h, 11, 3);
    expect(t.decline!.streak).toBe(3);
    online.clear();
    prot = false;
    run(h, 14, 2);
    expect(t.decline!.streak).toBe(5);
  });

  it('ログアウト中で守られている会社だけが運んでいた街は、ゲームの30日を超えても衰えない。停留所をすべてなくした街は数える', () => {
    const kept = town({});
    const gone = town({});
    const h = host([kept, gone], { onlineToday: new Set(), isProtected: (id) => id === 5, routeTowns: () => new Map([[1, new Set([5])]]) });
    run(h, 0, 1, () => ({ pax: SERVED_MIN[0], by: [5] }));
    run(h, 1, DECLINE_DAYS * 3);
    expect(kept.decline!.streak).toBe(0);
    expect(isDeclining(kept)).toBe(false);
    expect(isDeclining(gone)).toBe(true);
  });

  it('初めて便が通った日に townFirstService を1度だけ出し、会社ごとの最後の日を覚える', () => {
    const t = town({});
    const h = host([t]);
    run(h, 0, 1, () => ({ pax: 1, by: [4, 2] }));
    run(h, 1, 1, () => ({ pax: 1, by: [7] }));
    expect(h.first).toEqual([{ townId: 1, companyId: 4, day: 0 }]);
    expect(t.lastServed).toEqual({ 2: 0, 4: 0, 7: 1 });
    expect(t.dayBy).toBeUndefined();
    expect(servedBy(h.map, 1, 1)).toEqual([2, 4, 7]);
    expect(servedBy(h.map, 1, 30)).toEqual([7]);
    expect(servedBy(h.map, 1, 31)).toEqual([]);
  });

  it('寂れの数えと会社ごとの記録は画面に送らない', () => {
    const c = townForClient(town({ decline: { streak: 1, budget: 2, noticed: false }, lastServed: { 1: 0 }, razed: 3, dayBy: [1] }), true) as Record<string, unknown>;
    expect(c.decline).toBeUndefined();
    expect(c.lastServed).toBeUndefined();
    expect(c.razed).toBeUndefined();
    expect(c.dayBy).toBeUndefined();
    expect(c.declining).toBe(true);
  });
});

describe('寂れた街の減り方(R-11)', () => {
  const declining = (sim: Simulation): Town => {
    const t = sim.map.towns[0];
    t.everServed = true;
    t.floor = 0;
    t.decline = { streak: DECLINE_DAYS - 1, budget: 0, noticed: false };
    return t;
  };

  it('1日に人口の1%までずつ減り、足りないときはたまってから壊す。下限で止まる', () => {
    const sim = newSim();
    const t = declining(sim);
    const h: TownsDayHost = { map: sim.map, bus: sim.bus, townsVer: 0 };
    let allowed = 0;
    const start = t.pop;
    for (let d = 0; d < 40; d++) {
      allowed += t.pop * DECLINE_SHARE;
      townsDayClose(h, d);
      expect(start - t.pop).toBeLessThanOrEqual(allowed + 1e-6);
    }
    expect(t.pop).toBeLessThan(start);
    t.floor = t.pop - 1;
    const held = t.pop;
    for (let d = 40; d < 80; d++) townsDayClose(h, d);
    expect(t.pop).toBe(held);
  });

  it('寂れている間は建たない。乗り降りできる範囲の建物は壊さない', () => {
    const sim = newSim();
    const t = declining(sim);
    const h: TownsDayHost = { map: sim.map, bus: sim.bus, townsVer: 0, stopCatch: () => [[t.x, t.y, 999]] };
    const start = t.pop;
    for (let d = 0; d < 60; d++) townsDayClose(h, d);
    expect(isDeclining(t)).toBe(true);
    expect(t.pop).toBe(start);
    const rng = makeRng(1);
    for (let i = 0; i < 50; i++) growTown(sim.map, t, 0, rng);
    expect(t.pop).toBe(start);
  });

  it('撤去で減った人口は寂れの下限の確かめから外し、建て直した分だけ減らす', () => {
    const sim = newSim();
    const t = sim.map.towns[0];
    sim.bus.emit('buildingDemolished', { townId: t.id, x: 0, y: 0, pop: 120, cause: 'center' });
    expect(t.razed).toBe(120);
    madeUp(t, 50);
    expect(t.razed).toBe(70);
    madeUp(t, 90);
    expect(t.razed).toBeUndefined();
    // growTown takes off what the town built again
    t.razed = 1e9;
    const before = t.pop;
    const rng = makeRng(3);
    for (let i = 0; i < 30; i++) growTown(sim.map, t, 0, rng);
    expect(1e9 - t.razed).toBeCloseTo(t.pop - before, 6);
  });

  it('撤去の分があると、最低人口より下の建物まで壊してよい分が広がる', () => {
    const sim = newSim();
    const t = declining(sim);
    t.floor = t.pop; // no room without razed
    const h: TownsDayHost = { map: sim.map, bus: sim.bus, townsVer: 0 };
    for (let d = 0; d < 20; d++) townsDayClose(h, d);
    const held = t.pop;
    expect(held).toBe(t.floor);
    t.razed = 1000;
    for (let d = 20; d < 60; d++) townsDayClose(h, d);
    expect(t.pop).toBeLessThan(held);
  });
});

describe('最後のログインと守られる会社(00-interfaces 8)', () => {
  it('最後のログインから14日は守り、過ぎると守らない。セーブに入る', () => {
    const sim = newSim();
    sim.setLastLogin(1, 100);
    sim.setLastLogin(1, 90); // never goes back
    expect(sim.isProtected(1, 100 + PROTECT_DAYS)).toBe(true);
    expect(sim.isProtected(1, 101 + PROTECT_DAYS)).toBe(false);
    expect(sim.isProtected(2, 100)).toBe(false);
    const back = new Simulation(sim.map, sim.state(), { multi: true });
    expect(back.isProtected(1, 100 + PROTECT_DAYS)).toBe(true);
    expect(back.realDay).toBe(100);
  });

  it('締めの初めにつないでいる会社を入れ直し、締めの前に beforeDayClose を呼ぶ', () => {
    const sim = newSim();
    sim.playerCompany(3);
    sim.setOnline([3]);
    sim.onlineToday.clear();
    let seen: number[] = [];
    sim.beforeDayClose = () => (seen = [...sim.onlineToday]);
    sim.onCloseStep = (n) => {
      if (n === 7) seen.push(-1);
    };
    while (seen.length < 2) sim.step();
    expect(seen).toEqual([3, -1]);
    expect([...sim.onlineToday]).toEqual([3]);
  });
});

describe('古いセーブと問い合わせ', () => {
  it('everServed の無い街は pax から決め、寂れの数えを作る', () => {
    const sim = newSim();
    const load = (pax: number) => {
      const st = JSON.parse(JSON.stringify(sim.state())) as ReturnType<Simulation['state']>;
      for (const t of st.towns) {
        delete t.everServed;
        delete t.decline;
        t.pax = pax;
      }
      return new Simulation(new GameMap(256, 3, generateTerrain({ size: 256, seed: 3 })), st, { multi: true }).map.towns[0];
    };
    expect(load(5).everServed).toBe(true);
    const idle = load(0);
    expect(idle.everServed).toBe(false);
    expect(idle.decline).toEqual({ streak: 0, budget: 0, noticed: false });
  });

  it('古いセーブでは、停留所に止まる路線を持つ会社を最後に締めた日に運んだことにする', () => {
    const sim = newSim();
    const t = sim.map.towns[0];
    const tiles = t.roads.slice(0, 40).map((i) => [i % sim.map.size, Math.floor(i / sim.map.size)] as const);
    const stops = tiles.map(([x, y]) => sim.transit.addStop(x, y)).filter((x) => !!x);
    expect(stops.length).toBeGreaterThan(1);
    const r = sim.transit.addRoute([stops[0]!.id, stops[stops.length - 1]!.id])!;
    r.owner = 7;
    for (const x of stops) x!.townId = t.id;
    for (let i = 0; i < 3000; i++) sim.step();
    const st = JSON.parse(JSON.stringify(sim.state())) as ReturnType<Simulation['state']>;
    for (const x of st.towns) {
      delete x.everServed;
      delete x.lastServed;
    }
    const back = new Simulation(new GameMap(256, 3, generateTerrain({ size: 256, seed: 3 })), st, { multi: true });
    expect(back.map.towns[0].lastServed).toEqual({ 7: back.day - 1 });
  });

  it('townOfTile: 建物はその街、空き地は範囲に入るいちばん近い街、どこにも入らなければ0', () => {
    const sim = newSim();
    const t = sim.map.towns[0];
    expect(townOfTile(sim.map, t.x, t.y)).toBe(t.id);
    expect(sim.townOfTile(t.x, t.y)).toBe(t.id);
    let far = 0;
    for (let x = 0; x < sim.map.size && !far; x++) if (sim.map.towns.every((o) => Math.hypot(x - o.x, 0 - o.y) > 100)) far = x + 1;
    if (far) expect(townOfTile(sim.map, far - 1, 0)).toBe(0);
  });
});
