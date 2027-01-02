import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { connectRail } from '../../world/rails';
import { FREIGHT_MODELS, modelOf, modelsForRoute } from '../../data/models';
import { IND_EVERY } from '../industry/config';
import { Industries } from '../industry/industries';
import { newIndustry } from '../industry/placement';
import { Transit } from './transit';

const FT = FREIGHT_MODELS.filter((m) => m.mode === 'rail');

/** A straight track with an iron mine near one station and a steel mill near the other */
function railLine() {
  const size = 96;
  const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
  for (let x = 5; x < 70; x++) connectRail(map, x, 20, 1);
  for (const x of [18, 19, 22, 23]) map.building.set(map.idx(x, 21), 3);
  const t = new Transit(map);
  const ind = new Industries(map, t);
  const mine = newIndustry(1, 'mine', 20, 23);
  mine.rate = 1;
  const mill = newIndustry(2, 'mill', 60, 23);
  ind.place(mine);
  ind.place(mill);
  const a = t.addStop(20, 20, 'rail')!;
  const b = t.addStop(60, 20, 'rail')!;
  const fares: { amount: number; freight?: boolean }[] = [];
  t.onFare = (_mode, amount, _routeId, _vehicleId, freight) => fares.push({ amount, freight });
  return { map, t, ind, mine, mill, a, b, fares };
}

describe('貨物列車の車種', () => {
  it('鉄道の貨物の路線では貨物列車を選べ、バスの貨物の路線では貨物バスだけ', () => {
    expect(FT).toHaveLength(2);
    expect(modelsForRoute('rail', true)).toEqual(FT);
    expect(modelsForRoute('road', true).every((m) => m.mode === 'road' && m.freight)).toBe(true);
    expect(modelsForRoute('rail').some((m) => m.freight)).toBe(false);
    for (const m of FT) expect(modelOf(m.id)).toBe(m);
  });
});

describe('駅だけの貨物の路線', () => {
  it('地上の駅だけで作れ、既定の車種は貨物列車', () => {
    const { t, a, b } = railLine();
    const r = t.addRoute([a.id, b.id], true)!;
    expect(r.freight).toBe(true);
    expect(r.mode).toBe('rail');
    expect(r.modelId).toBe(FT[0].id);
  });
  it('地下鉄の駅を含むと作れず、あとから足すこともできない', () => {
    const { t, a, b } = railLine();
    b.under = true;
    expect(t.addRoute([a.id, b.id], true)).toBeNull();
    b.under = false;
    const c = t.addStop(40, 20, 'rail')!;
    const r = t.addRoute([a.id, b.id], true)!;
    c.under = true;
    expect(t.insertOrder(r.id, 1, c.id).ok).toBe(false);
  });
  it('乗客の路線に貨物列車、貨物の路線に乗客の電車は買えない', () => {
    const { t, a, b } = railLine();
    const d = t.addDepot(10, 20).depot!;
    const pax = t.addRoute([a.id, b.id])!;
    const fr = t.addRoute([a.id, b.id], true)!;
    expect(t.buyVehicle(d.id, pax.id, FT[0].id, 4, 0).reason).toBe('貨物の車両は、貨物の路線にだけ走らせられます');
    expect(t.buyVehicle(d.id, fr.id, pax.modelId, 4, 0).reason).toBe('貨物の路線には、貨物の車両だけを走らせられます');
  });
});

describe('貨物列車が走る', () => {
  it('鉄鉱石を製鋼所へ届け、貨物の運賃は freight=true で入る', () => {
    const { t, ind, mill, a, b, fares } = railLine();
    const r = t.addRoute([a.id, b.id], true)!;
    t.addVehicle(r.id, 0, 0, { modelId: FT[0].id });
    for (let tick = 1; tick <= 12000; tick++) {
      t.step(tick);
      if (tick % IND_EVERY === 0) ind.step();
    }
    expect(mill.mGot).toBeGreaterThan(0);
    expect(fares.length).toBeGreaterThan(0);
    expect(fares.every((f) => f.freight === true)).toBe(true);
  });
  it('乗客の運賃は freight を付けずに入る', () => {
    const { t, a, b, fares } = railLine();
    const r = t.addRoute([a.id, b.id])!;
    const v = t.addVehicle(r.id, 0)!;
    v.cargo.set(b.id, 10);
    v.load = 10;
    for (let tick = 1; tick <= 3000 && !fares.length; tick++) t.step(tick);
    expect(fares.length).toBeGreaterThan(0);
    expect(fares.every((f) => !f.freight)).toBe(true);
  });
});

describe('貨物列車の分割・併結', () => {
  function loaded() {
    const { t, a, b } = railLine();
    const r = t.addRoute([a.id, b.id], true)!;
    r.modelId = FT[0].id;
    r.cars = 6;
    const v = t.addVehicle(r.id, 0)!;
    v.freight = [
      ['ore', 100, a.id],
      ['steel', 7, b.id],
    ];
    v.load = 107;
    return { t, v, a, b };
  }
  const total = (...vs: { freight?: [string, number, number][] }[]) => vs.reduce((s, v) => s + (v.freight ?? []).reduce((n, l) => n + l[1], 0), 0);

  it('分割で積み荷を両数の割合で分け(端数は前)、配列を共有せず、合計が変わらない', () => {
    const { t, v, a, b } = loaded();
    const rear = t.splitTrain(v.id, 2, 0)!;
    expect(rear).not.toBeNull();
    expect(rear.freight).toEqual([
      ['ore', 33, a.id],
      ['steel', 2, b.id],
    ]);
    expect(v.freight).toEqual([
      ['ore', 67, a.id],
      ['steel', 5, b.id],
    ]);
    expect(rear.freight).not.toBe(v.freight);
    expect(rear.freight![0]).not.toBe(v.freight![0]);
    expect(total(v, rear)).toBe(107);
    expect(v.load).toBe(72);
    expect(rear.load).toBe(35);
  });
  it('併結で同じ貨物・同じ積んだ駅のロットをまとめ、合計が変わらない', () => {
    const { t, v, a, b } = loaded();
    const rear = t.splitTrain(v.id, 2, 0)!;
    rear.freight!.push(['goods', 4, b.id]);
    rear.load += 4;
    expect(t.coupleTrains(v.id, rear.id)).toBe(true);
    expect(v.freight).toEqual([
      ['ore', 100, a.id],
      ['steel', 7, b.id],
      ['goods', 4, b.id],
    ]);
    expect(v.load).toBe(111);
    expect(total(v)).toBe(111);
  });
  it('貨物列車と乗客の電車は併結できない', () => {
    const { t, v } = loaded();
    const rear = t.splitTrain(v.id, 2, 0)!;
    expect(t.canCouple(v.id, rear.id)).toBe(true);
    rear.modelId = 'mirai8000';
    expect(t.canCouple(v.id, rear.id)).toBe(false);
    expect(t.coupleTrains(v.id, rear.id)).toBe(false);
  });
});
