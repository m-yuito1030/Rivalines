import { describe, expect, it } from 'vitest';
import { BIG_DELAY_QUIET_TICKS, DAY_KEEP, Delays, WR } from './delays';
import { MIN_TICKS } from './service';
import type { Route, Vehicle } from './types';

const route = (id: number, stops: number[], owner = 1) => ({ id, owner, orders: stops.map((stopId) => ({ stopId })) }) as unknown as Route;

function setup() {
  const routes = new Map<number, Route>([[1, route(1, [10, 11, 12])]]);
  const d = new Delays((id) => routes.get(id));
  const told: { companyId: number; routeId: number; stopId: number; lateMin: number; mainReason: unknown }[] = [];
  d.onBigDelay = (companyId, ev) => told.push({ companyId, ...ev });
  return { d, routes, told, r: routes.get(1)! };
}

describe('遅延の記録', () => {
  it('v.wr は着いたときに停留所と路線の記録に移って0に戻り、いちばん長い理由を返す', () => {
    const { d } = setup();
    const v = {} as Vehicle;
    for (let k = 0; k < 30; k++) Delays.wait(v, 'crossing');
    for (let k = 0; k < 50; k++) Delays.wait(v, 'jam');
    Delays.wait(v, 'signal');
    expect(d.arrive(v, 1, 1, 11)).toBe('jam');
    expect(v.wr).toEqual([0, 0, 0, 0]);
    expect(d.stopWaits(11).slice(0, 3)).toEqual([30, 50, 1]);
    expect(d.arrive(v, 1, 2, 12)).toBeNull();
  });

  it('addWait の故障は停留所とその路線の記録に入り、車両の v.wr は変わらない', () => {
    const { d, r } = setup();
    const v = { wr: [1, 0, 0, 0] } as Vehicle;
    d.addWait(11, 'breakdown', 125, 1);
    expect(v.wr).toEqual([1, 0, 0, 0]);
    expect(d.stopWaits(11)[WR.breakdown]).toBe(125);
    expect(d.ofRoute(r).rows[1].waitMin[WR.breakdown]).toBe(10);
    d.addWait(10, 'breakdown', 125);
    expect(d.ofRoute(r).rows[0].waitMin[WR.breakdown]).toBe(0);
  });

  it('大きな遅れの知らせは、その停留所の遅れ(平均)が15分を下回るまで同じ路線で続けて出ない', () => {
    const { d, r, told } = setup();
    d.late(r, 1, 31 * MIN_TICKS, 100, 'jam');
    d.late(r, 2, 40 * MIN_TICKS, 200, null);
    expect(told).toEqual([{ companyId: 1, kind: 'bigDelay', tick: 100, routeId: 1, stopId: 11, lateMin: 31, mainReason: 'jam' }]);
    // On time now and then: the figure comes down slowly, and nothing is told again before it is below 15 minutes
    let tick = 300;
    for (let k = 0; k < 20; k++) {
      d.late(r, 1, 0, tick++, null);
      d.late(r, 1, 35 * MIN_TICKS, tick++, null);
    }
    expect(told).toHaveLength(1);
    for (let k = 0; k < 20; k++) d.late(r, 1, 0, tick++, null);
    d.late(r, 1, 35 * MIN_TICKS, tick++, null);
    expect(told).toHaveLength(2);
  });

  it('車両2台(1台は遅れ、1台は時刻どおり)が交互に着いても、知らせは1回だけ', () => {
    const { d, r, told } = setup();
    for (let k = 0; k < 40; k++) {
      d.late(r, 1, 40 * MIN_TICKS, 1000 + k * 2, 'signal');
      d.late(r, 1, 0, 1001 + k * 2, null);
    }
    expect(told).toHaveLength(1);
  });

  it('事故の知らせのあと2時間は、その路線の大きな遅れを知らせない', () => {
    const { d, r, told } = setup();
    d.accident([1], 1000);
    d.late(r, 1, 60 * MIN_TICKS, 1000 + BIG_DELAY_QUIET_TICKS - 1, 'accident');
    expect(told).toEqual([]);
    d.late(r, 1, 60 * MIN_TICKS, 1000 + BIG_DELAY_QUIET_TICKS, 'accident');
    expect(told).toHaveLength(1);
  });

  it('1日の締めで薄まり、消えた路線と停留所の記録は捨てる。保存と読み込みで残る', () => {
    const { d, r, routes } = setup();
    const v = { wr: [40, 0, 0, 0] } as Vehicle;
    d.arrive(v, 1, 1, 11);
    d.late(r, 1, 100, 0, null);
    d.addWait(99, 'jam', 10);
    d.dayClose((id) => id !== 99, 0);
    expect(d.stopWaits(11)[WR.crossing]).toBeCloseTo(40 * DAY_KEEP);
    expect(d.stopWaits(99)[WR.jam]).toBe(0);
    const saved = JSON.parse(JSON.stringify(d.save()));
    const d2 = new Delays((id) => routes.get(id));
    d2.restore(saved);
    expect(d2.ofRoute(r)).toEqual(d.ofRoute(r));
    expect(d2.stopWaits(11)).toEqual(d.stopWaits(11));
    d2.restore(undefined);
    expect(d2.stopWaits(11)).toEqual([0, 0, 0, 0, 0]);
    routes.delete(1);
    d.dayClose(() => true, 0);
    expect(d.ofRoute(r).rows[1].lateMin).toBeNull();
  });
});
