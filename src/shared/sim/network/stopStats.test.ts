import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { connect } from '../../world/roads';
import { makeBuilding } from '../../world/buildings';
import { isHoliday, weatherOf } from '../world/events';
import { Transit } from './transit';
import type { Town } from '../../world/town';
import { DAY_TICKS, GEN_EVERY, OFFICE_HOLIDAY, OFFICE_WEEKDAY, PAX_RATE, RESIDENT_HOLIDAY, RESIDENT_WEEKDAY, START_TOD, bandOf, dayOf, hourOf, type Stop } from './types';

const SEED = 1;
const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);
const findDay = (ok: (day: number) => boolean): number => {
  for (let d = 10; d < 2000; d++) if (ok(d)) return d;
  throw new Error('no such day');
};
const WEEKDAY_SUNNY = findDay((d) => !isHoliday(d) && weatherOf(SEED, d) === 'sunny');
const HOLIDAY_SUNNY = findDay((d) => isHoliday(d) && weatherOf(SEED, d) === 'sunny');
const WEEKDAY_RAIN = findDay((d) => !isHoliday(d) && weatherOf(SEED, d) === 'rain');
const WEEKDAY_SNOW = findDay((d) => !isHoliday(d) && weatherOf(SEED, d) === 'snow');
/** The first tick of a day (00:00) */
const dayStart = (day: number) => day * DAY_TICKS - START_TOD;

/**
 * Three bus stops on one road: A with only homes, B with only offices, C with half of each, all with the same population.
 * A town (a city) is centred on B.
 */
function setup() {
  const size = 96;
  const map = new GameMap(size, SEED, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
  for (let x = 2; x < 90; x++) connect(map, x, 10, 1, false);
  const town = { id: 1, name: 'T', x: 45, y: 10, pop: 20000, houses: 0, roads: [], nextGrowth: 0, pax: 0, tier: 2 } as Town;
  map.towns.push(town);
  const put = (x: number, office: boolean) => {
    const i = map.idx(x, 12);
    map.building.set(i, makeBuilding(1, 0, office));
    map.owner.set(i, 1);
  };
  for (const x of [8, 9, 10, 11]) put(x, false);
  for (const x of [44, 45, 46, 47]) put(x, true);
  for (const x of [78, 79]) put(x, false);
  for (const x of [80, 81]) put(x, true);
  const tr = new Transit(map);
  const a = tr.addStop(10, 10)!;
  const b = tr.addStop(46, 10)!;
  const c = tr.addStop(80, 10)!;
  tr.addRoute([a.id, b.id, c.id]);
  return { map, tr, a, b, c };
}

/** Passengers a stop makes between two ticks (the waiting room is emptied after each call, so the cap never bites) */
function generated(tr: Transit, s: Stop, from: number, to: number): number {
  let n = 0;
  s.frac = 0;
  for (let t = from; t < to; t++) {
    if ((t + s.id) % GEN_EVERY !== 0) continue;
    tr.flow.generate(s, t);
    n += s.waiting;
    s.wait.clear();
    s.waiting = 0;
  }
  return n + s.frac;
}
/** What the stop made before v3 over the same ticks: its whole population on the old home table */
function before(tr: Transit, s: Stop, from: number, to: number): number {
  let n = 0;
  for (let t = from; t < to; t++) if ((t + s.id) % GEN_EVERY === 0) n += s.pop * RESIDENT_WEEKDAY[hourOf(t)] * PAX_RATE * GEN_EVERY * tr.flow.stopFareDemand(s.id);
  return n;
}
const hourSpan = (day: number, hour: number): [number, number] => {
  const s = dayStart(day) + Math.ceil((hour * DAY_TICKS) / 24);
  return [s, dayStart(day) + Math.ceil(((hour + 1) * DAY_TICKS) / 24)];
};

describe('hour tables (R-38)', () => {
  it('have 24 hours, no hour at 0, and no hour under a tenth of noon', () => {
    for (const tbl of [RESIDENT_WEEKDAY, RESIDENT_HOLIDAY, OFFICE_WEEKDAY]) {
      expect(tbl).toHaveLength(24);
      for (const v of tbl) expect(v).toBeGreaterThanOrEqual(tbl[12] * 0.1 - 1e-9);
    }
    expect(OFFICE_HOLIDAY).toHaveLength(24);
    for (const v of OFFICE_HOLIDAY) expect(v).toBeGreaterThanOrEqual(RESIDENT_WEEKDAY[12] * 0.1 - 1e-9);
  });
  it('keep the daily totals: homes on any day and offices on a weekday as before, offices on a holiday at 40%', () => {
    const R = 24;
    expect(sum(RESIDENT_WEEKDAY)).toBeCloseTo(R, 6);
    expect(sum(RESIDENT_HOLIDAY)).toBeCloseTo(R, 6);
    expect(sum(OFFICE_WEEKDAY)).toBeCloseTo(R, 6);
    expect(sum(OFFICE_HOLIDAY)).toBeCloseTo(R * 0.4, 6);
  });
  it('have the busiest hours where the design puts them', () => {
    const top = (t: readonly number[]) => t.indexOf(Math.max(...t));
    expect([7, 8]).toContain(top(RESIDENT_WEEKDAY));
    expect([17, 18, 19]).toContain(top(OFFICE_WEEKDAY));
    expect(Math.max(RESIDENT_HOLIDAY[7], RESIDENT_HOLIDAY[8])).toBeLessThan(RESIDENT_WEEKDAY[7]);
  });
  it('splits the day into four bands', () => {
    expect([5, 6, 9, 10, 15, 16, 19, 20, 0].map(bandOf)).toEqual([3, 0, 0, 1, 1, 2, 2, 3, 3]);
  });
});

describe('passenger generation (R-38)', () => {
  it('counts homes and offices apart without changing the stop population', () => {
    const { tr, a, b, c } = setup();
    expect(a.pop).toBe(b.pop);
    expect(c.pop).toBe(a.pop);
    expect(tr.stats.officeShare(a.id)).toBe(0);
    expect(tr.stats.officeShare(b.id)).toBe(1);
    expect(tr.stats.officeShare(c.id)).toBeCloseTo(0.5, 6);
    expect(tr.stats.isCentre(b.id)).toBe(true);
    expect(tr.stats.isCentre(a.id)).toBe(false);
  });
  it('keeps a sunny weekday within 2% of before, for homes only, offices only and half of each', () => {
    const { tr, a, b, c } = setup();
    const [from, to] = [dayStart(WEEKDAY_SUNNY), dayStart(WEEKDAY_SUNNY + 1)];
    for (const s of [a, b, c]) {
      const now = generated(tr, s, from, to);
      const old = before(tr, s, from, to);
      expect(old).toBeGreaterThan(0);
      expect(Math.abs(now / old - 1)).toBeLessThan(0.02);
    }
  });
  it('on a holiday keeps homes as on a weekday and cuts offices to 40%', () => {
    const { tr, a, b } = setup();
    const wd = [dayStart(WEEKDAY_SUNNY), dayStart(WEEKDAY_SUNNY + 1)] as const;
    const hd = [dayStart(HOLIDAY_SUNNY), dayStart(HOLIDAY_SUNNY + 1)] as const;
    expect(generated(tr, a, ...hd) / generated(tr, a, ...wd)).toBeCloseTo(1, 1);
    expect(generated(tr, b, ...hd) / generated(tr, b, ...wd)).toBeCloseTo(0.4, 1);
  });
  it('makes more riders at homes in the morning and at offices in the evening', () => {
    const { tr, a, b } = setup();
    const m = hourSpan(WEEKDAY_SUNNY, 7);
    const e = hourSpan(WEEKDAY_SUNNY, 18);
    expect(generated(tr, a, ...m)).toBeGreaterThan(generated(tr, b, ...m) * 1.5);
    expect(generated(tr, b, ...e)).toBeGreaterThan(generated(tr, a, ...e) * 1.2);
  });
  it('has a lower morning peak on a holiday', () => {
    const { tr, a } = setup();
    expect(generated(tr, a, ...hourSpan(HOLIDAY_SUNNY, 7))).toBeLessThan(generated(tr, a, ...hourSpan(WEEKDAY_SUNNY, 7)));
  });
  it('makes more riders in rain and fewer in snow', () => {
    const { tr, a } = setup();
    const at = (day: number) => tr.stats.hourMul(SEED, day, 12).res;
    expect(at(WEEKDAY_RAIN)).toBeCloseTo(at(WEEKDAY_SUNNY) * 1.05, 9);
    expect(at(WEEKDAY_SNOW)).toBeCloseTo(at(WEEKDAY_SUNNY) * 0.95, 9);
    const day = (d: number) => generated(tr, a, dayStart(d), dayStart(d + 1));
    expect(day(WEEKDAY_RAIN)).toBeGreaterThan(day(WEEKDAY_SUNNY));
    expect(day(WEEKDAY_SNOW)).toBeLessThan(day(WEEKDAY_SUNNY));
  });
  it('applies the multipliers added with registerStopMul', () => {
    const { tr, a, b } = setup();
    const span = hourSpan(WEEKDAY_SUNNY, 12);
    const plain = generated(tr, a, ...span);
    const plainB = generated(tr, b, ...span);
    const base = tr.stopDemandMul(a.id, 12, false);
    expect(base).toBeCloseTo(RESIDENT_WEEKDAY[12], 9);
    tr.registerStopMul('test', (id, hour, holiday) => (id === a.id && hour === 12 && !holiday ? 2 : 1));
    expect(tr.stopDemandMul(a.id, 12, false)).toBeCloseTo(base * 2, 9);
    expect(tr.stopDemandMul(a.id, 12, true)).toBeCloseTo(RESIDENT_HOLIDAY[12], 9);
    expect(generated(tr, a, ...span)).toBeCloseTo(plain * 2, 6);
    expect(generated(tr, b, ...span)).toBeCloseTo(plainB, 6);
    // The same source replaces the earlier one
    tr.registerStopMul('test', () => 1);
    expect(tr.stopDemandMul(a.id, 12, false)).toBeCloseTo(base, 9);
  });
});

describe('destinations by time band (R-38)', () => {
  const weight = (tr: Transit, from: number, to: number, band: number) => {
    const tbl = tr.router.table(from, tr.version);
    const i = tbl.dests.indexOf(to);
    const cum = tbl.cumBy[band];
    return cum[i] - (i > 0 ? cum[i - 1] : 0);
  };
  it('send people to offices (and the city centre) in the morning and home in the evening', () => {
    const { tr, a, b, c } = setup();
    // Daytime and night keep the old weights (population only); A and B have the same population
    expect(weight(tr, c.id, b.id, 1)).toBeCloseTo(weight(tr, c.id, a.id, 1), 9);
    expect(weight(tr, c.id, b.id, 3)).toBeCloseTo(weight(tr, c.id, a.id, 3), 9);
    // Morning: B is all offices and in a city centre
    expect(weight(tr, c.id, b.id, 0) / weight(tr, c.id, a.id, 0)).toBeCloseTo(2.5 * 1.3, 6);
    // Evening: A is all homes
    expect(weight(tr, c.id, a.id, 2) / weight(tr, c.id, b.id, 2)).toBeCloseTo(2.5, 6);
  });
  it('draw destinations from the band of the hour', () => {
    const { tr, a, b, c } = setup();
    c.pop = 100000; // a big crowd, so every call makes passengers (the home/office split stays half and half)
    const count = (hour: number) => {
      const got = new Map<number, number>();
      const [from] = hourSpan(WEEKDAY_SUNNY, hour);
      const t = from + ((((GEN_EVERY - ((from + c.id) % GEN_EVERY)) % GEN_EVERY) + GEN_EVERY) % GEN_EVERY);
      for (let k = 0; k < 200; k++) {
        c.wait.clear();
        c.waiting = 0;
        tr.flow.generate(c, t);
        for (const [d, n] of c.wait) got.set(d, (got.get(d) ?? 0) + n);
      }
      return got;
    };
    const m = count(8);
    expect(m.get(b.id) ?? 0).toBeGreaterThan(m.get(a.id) ?? 0);
    const e = count(18);
    expect(e.get(a.id) ?? 0).toBeGreaterThan(e.get(b.id) ?? 0);
    expect(dayOf(hourSpan(WEEKDAY_SUNNY, 8)[0])).toBe(WEEKDAY_SUNNY);
  });
});

describe('old saves (R-57)', () => {
  it('load a save made before the split and count homes and offices again within 100 ticks', () => {
    const { map, tr, b } = setup();
    const saved = JSON.parse(JSON.stringify(tr.store.save()));
    const t2 = new Transit(map);
    t2.store.restore(saved);
    const b2 = t2.stops.get(b.id)!;
    expect(b2.pop).toBe(b.pop);
    for (let t = 1; t <= 100; t++) t2.step(t);
    expect(t2.stats.officeShare(b.id)).toBe(1);
    expect(t2.stops.get(b.id)!.waiting).toBeGreaterThanOrEqual(0);
  });
  it('leans the first route tables after loading toward offices in the morning', () => {
    const { map, tr, a, b, c } = setup();
    const saved = JSON.parse(JSON.stringify(tr.store.save()));
    const t2 = new Transit(map);
    t2.store.restore(saved);
    const tbl = t2.router.table(c.id, t2.version);
    const w = (id: number) => {
      const i = tbl.dests.indexOf(id);
      return tbl.cumBy[0][i] - (i > 0 ? tbl.cumBy[0][i - 1] : 0);
    };
    expect(w(b.id) / w(a.id)).toBeCloseTo(2.5 * 1.3, 6);
  });
  it('forgets a removed stop', () => {
    const { tr, b } = setup();
    tr.removeStop(b.id);
    expect(tr.stats.officeShare(b.id)).toBe(0);
  });
});
