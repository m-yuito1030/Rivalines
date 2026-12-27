import { describe, expect, it } from 'vitest';
import { type LineLimits, type Trip, moveHolds, settingOf, tripsOk, vehiclesNeeded } from './service';
import { type LineRoute, catches, crowded, problems, settle, tripLine, tripsFromBands } from './tripPlan';

const M = 12.5;
/** Out and back over `stops` stations, 5 minutes between them and 1 minute at each */
function line(id: number, ids: number[], leg = 5): LineRoute {
  const all = [...ids, ...ids.slice(1, -1).reverse()];
  return {
    id,
    orders: all.map((stopId) => ({ stopId, dwell: M })),
    isWay: () => false,
    plan: { at: all.map((_, i) => i * (leg + 1) * M), lap: all.length * (leg + 1) * M },
  };
}
const two = () => 2;

describe('detailed timetable: lists of departures', () => {
  it('makes departures from the parts of the day, without a gap or a double at the joints', () => {
    const t = tripsFromBands([
      [300, 420, 50],
      [420, 480, 20],
      [480, 600, 0],
      [600, 660, 30],
    ]);
    expect(t.map((x) => x.dep)).toEqual([300, 350, 400, 420, 440, 460, 600, 630, 660]);
    expect(tripsFromBands([[0, 1500, 60]])).toHaveLength(24);
  });
  it('accepts only departures in order within a day, and stays at stops of the lap', () => {
    expect(tripsOk([{ dep: 300 }, { dep: 1739 }], 4)).toBe(true);
    expect(tripsOk([{ dep: 300 }, { dep: 1740 }], 4)).toBe(false);
    expect(tripsOk([{ dep: 300 }, { dep: 300 }], 4)).toBe(false);
    expect(tripsOk([], 4)).toBe(false);
    expect(tripsOk([{ dep: 300, hold: { 4: 5 } }], 4)).toBe(false);
    expect(tripsOk([{ dep: 300, hold: { 0: 5 } }], 4)).toBe(false);
    expect(tripsOk([{ dep: 300, hold: { 2: 5 } }], 4)).toBe(true);
    expect(tripsOk([{ dep: 300, hold: { 2: 1.5 } }], 4)).toBe(false);
  });
  it('needs more vehicles where the departures are closer together, and for a longer stay', () => {
    const rare = [300, 360, 420].map((dep) => ({ dep }));
    expect(vehiclesNeeded(settingOf(rare), 50 * M)).toBe(1);
    expect(vehiclesNeeded(settingOf([...rare, { dep: 440 }]), 50 * M)).toBe(2);
    expect(vehiclesNeeded(settingOf([{ dep: 300, hold: { 1: 20 } }, { dep: 360 }]), 50 * M)).toBe(2);
    // One that is still out when the next day begins
    expect(vehiclesNeeded(settingOf([{ dep: 300 }, { dep: 1720, hold: { 1: 1 } }]), 50 * M)).toBe(2);
  });
  it('keeps an extra stay with its stop when a stop is added or removed', () => {
    const t: Trip[] = [{ dep: 300, hold: { 1: 3, 3: 4 } }];
    expect(moveHolds(t, [1, 2, 3, 2], [1, 9, 2, 3, 2])).toEqual([{ dep: 300, hold: { 2: 3, 4: 4 } }]);
    expect(moveHolds(t, [1, 2, 3, 2], [1, 2, 3])).toEqual([{ dep: 300, hold: { 1: 3 } }]);
  });
});

describe('detailed timetable: trains in each other’s way', () => {
  const single: LineLimits = { opposed: [[0, 1]], one: [0, 1] };
  it('finds two trains facing each other on a single track, and moves departures so that they do not', () => {
    const r = line(1, [1, 2], 10); // 10 minutes each way, one lap 22 minutes
    const trips = [{ dep: 300 }, { dep: 312 }, { dep: 360 }];
    expect(problems(r, trips, single, [], two).map((p) => [p.kind, p.b.trip])).toEqual([['meet', 0]]);
    const ok = settle(r, trips, single, [], two);
    expect(problems(r, ok, single, [], two)).toEqual([]);
    expect(ok.map((t) => t.dep)).toEqual([300, 321, 360]);
    // Far too many trains: it stays a problem instead of being hidden
    const many = tripsFromBands([[300, 360, 2]]);
    expect(problems(r, settle(r, many, single, [], two), single, [], two).length).toBeGreaterThan(0);
  });
  it('says when too many trains are under way, in agreement with the number of vehicles', () => {
    const trips = [300, 310, 320, 330, 600, 610, 900, 1000].map((dep) => ({ dep }));
    expect(crowded(trips, 35 * M, 2)).toEqual([{ from: 320, to: 345, n: 4 }]);
    // At 335 the first one is back, so three are left; the last of the four leaves at 330
    expect(crowded(trips, 35 * M, 4)).toEqual([]);
    expect(crowded(trips, 35 * M, 1)).toEqual([
      { from: 310, to: 355, n: 4 },
      { from: 610, to: 635, n: 2 },
    ]);
    // A longer stay counts, and so do trains of the day before
    expect(crowded([{ dep: 300 }, { dep: 340, hold: { 1: 20 } }, { dep: 390 }], 35 * M, 1)).toEqual([{ from: 390, to: 395, n: 2 }]);
    expect(crowded([{ dep: 300 }, { dep: 1730 }], 35 * M, 1)).toEqual([{ from: 300, to: 325, n: 2 }]);
    for (const lap of [20, 35, 90, 700]) {
      const need = vehiclesNeeded(settingOf(trips), lap * M);
      expect([crowded(trips, lap * M, need).length, crowded(trips, lap * M, need - 1).length > 0]).toEqual([0, true]);
    }
  });
  it('sees a faster train of another route catch up, and lets the slower one wait at a station with two tracks', () => {
    const slow = line(1, [1, 2, 3, 4]);
    const fast: LineRoute = { ...line(2, [1, 4], 9), plan: { at: [0, 10 * M], lap: 20 * M } };
    const other = [tripLine(fast, { dep: 304 }, 0)];
    const tracks = (id: number) => (id === 2 ? 2 : 1);
    const p = problems(slow, [{ dep: 300 }], undefined, other, tracks);
    expect(p[0]).toMatchObject({ kind: 'catch', fix: { order: 1 } });
    const ok = settle(slow, [{ dep: 300 }], undefined, other, tracks);
    expect(ok[0].hold?.[1]).toBeGreaterThan(0);
    expect(problems(slow, ok, undefined, other, tracks)).toEqual([]);
    // Still so when the other train turns out to run a little earlier or a few minutes later
    for (const dep of [303, 305, 306, 307]) expect(problems(slow, ok, undefined, [tripLine(fast, { dep }, 0)], tracks)).toEqual([]);
    // Held up for a moment until the next station: no warning where it can pass there, a warning where it cannot
    const late = [tripLine(fast, { dep: 309 }, 0)];
    const at3 = catches(tripLine(slow, { dep: 300 }, 0), late[0], () => 2);
    expect(at3 ? [at3.kind, problems(slow, [{ dep: 300 }], undefined, late, () => 2)] : null).toEqual(['catch', []]);
    expect(problems(slow, [{ dep: 300 }], undefined, late, (id) => (id === 2 ? 2 : 1))).toHaveLength(1);
    // Nowhere to wait: no way out is offered
    expect(problems(slow, [{ dep: 300 }], undefined, other, () => 1)[0].fix).toBeUndefined();
  });
});
