import { describe, expect, it } from 'vitest';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import { connect } from './roads';
import { connectRail } from './rails';
import { SPAN_BRIDGE, SPAN_VIADUCT, VIADUCT_LIFT, buildViaduct, liftOldViaducts, planViaduct, removeSpansAround } from './spans';
import { Transit } from '../sim/network/transit';
import { vehiclePrice, LINEAR_PRICE_MUL } from '../sim/economy/economy';
import { linearFareMul } from '../sim/network/fares';
import { modelOf } from '../data/models';

const H = SEA_LEVEL + 10;
const flat = () => new GameMap(96, 1, new Uint8Array(96 * 96).fill(H));

describe('高架(リニア用)', () => {
  it('端から端まで同じ高さで、途中でも端でも地上に下りない', () => {
    const m = flat();
    const p = buildViaduct(m, 10, 20, 30, 20);
    expect(p).toMatchObject({ ok: true, kind: 'viaduct', fresh: 21 });
    for (let x = 10; x <= 30; x++) {
      expect(m.span.get(m.idx(x, 20)) & SPAN_VIADUCT).toBe(SPAN_VIADUCT);
      for (const f of [0, 0.5, 1]) expect(m.smoothLevel(x, 20, f, 0.5)).toBe(m.levelAt(x, 20) + VIADUCT_LIFT);
    }
    expect(connectRail(m, 9, 20, 1, true)).toBe(false); // no ground track leads onto it
  });
  it('高架の端から続けて架けると、同じ高さのままつながる。払うのは新しいタイルの分だけ', () => {
    const m = flat();
    buildViaduct(m, 10, 20, 30, 20);
    expect(buildViaduct(m, 30, 20, 50, 20)).toMatchObject({ ok: true, fresh: 20 });
    for (let x = 11; x < 50; x++) expect(m.rail.get(m.idx(x, 20))).toBe(10);
    expect(m.smoothLevel(30, 20, 0.5, 0.5)).toBe(m.levelAt(30, 20) + VIADUCT_LIFT);
    expect(planViaduct(m, 30, 20, 30, 30).ok).toBe(false); // a right-angled turn: trains could not take it
  });
  it('撤去は1タイルずつ。残りの高架はそのまま残る', () => {
    const m = flat();
    buildViaduct(m, 10, 20, 30, 20);
    expect(removeSpansAround(m, 20, 20)).toBe(true);
    expect([m.span.get(m.idx(20, 20)), m.rail.get(m.idx(20, 20))]).toEqual([0, 0]);
    expect([m.rail.get(m.idx(19, 20)), m.rail.get(m.idx(21, 20))]).toEqual([8, 2]);
    expect(m.span.get(m.idx(19, 20)) & SPAN_VIADUCT).toBe(SPAN_VIADUCT);
    expect(buildViaduct(m, 19, 20, 21, 20)).toMatchObject({ ok: true, fresh: 1 });
  });
  it('前の版の高架(両端が地上に下りる)は、読み込むときに同じ高さになる。つなぎ目もつながる', () => {
    const m = flat();
    /** A viaduct as it used to be saved: the ends are ground track, and the deck climbs one level per tile */
    const old = (x0: number, x1: number) => {
      const g = m.levelAt(x0, 20);
      for (let x = x0; x <= x1; x++) {
        const k = m.idx(x, 20);
        m.rail.set(k, m.rail.get(k) | (x < x1 ? 2 : 0) | (x > x0 ? 8 : 0));
        if (x > x0 && x < x1) m.span.set(k, SPAN_BRIDGE | SPAN_VIADUCT | (g + Math.min(3, x - x0, x1 - x)));
      }
    };
    old(10, 20);
    old(20, 30); // joined at tile 20, on the ground
    for (let x = 30; x < 33; x++) connectRail(m, x + 1, 20, 1, true);
    m.rail.set(m.idx(30, 20), 10); // ground track goes on from the last end
    m.rail.set(m.idx(31, 20), 10);
    liftOldViaducts(m);
    for (let x = 10; x < 30; x++) expect(m.surfaceLevel(x, 20)).toBe(m.levelAt(x, 20) + VIADUCT_LIFT);
    expect(m.span.get(m.idx(30, 20))).toBe(0); // the ground track stays, cut from the viaduct
    expect([m.rail.get(m.idx(29, 20)), m.rail.get(m.idx(30, 20))]).toEqual([8, 2]);
    const once = [...Array(96).keys()].map((x) => [m.span.get(m.idx(x, 20)), m.rail.get(m.idx(x, 20))]);
    liftOldViaducts(m);
    expect([...Array(96).keys()].map((x) => [m.span.get(m.idx(x, 20)), m.rail.get(m.idx(x, 20))])).toEqual(once);
  });
  it('家・道路・線路・橋の上や、高さの違う所には架けられない', () => {
    const m = flat();
    m.building.set(m.idx(20, 20), 3);
    expect(planViaduct(m, 10, 20, 30, 20).ok).toBe(false);
    const m2 = flat();
    connect(m2, 20, 19, 3, false);
    connect(m2, 20, 20, 3, false);
    expect(planViaduct(m2, 10, 20, 30, 20).reason).toMatch(/道路・線路/);
    const m3 = flat();
    m3.height[20 * 96 + 20] = H + 16;
    expect(planViaduct(m3, 10, 20, 30, 20).ok).toBe(false);
    const m4 = flat();
    expect(buildViaduct(m4, 10, 20, 30, 20).ok).toBe(true);
    expect(planViaduct(m4, 20, 15, 20, 25).ok).toBe(false); // crossing the existing viaduct
    expect(planViaduct(m4, 10, 20, 100, 20).ok).toBe(false); // out of range
    expect(planViaduct(flat(), 10, 20, 70, 20).reason).toMatch(/長すぎます/);
  });
  it('リニアは高架の線路にだけ走らせられ、運賃は遠いほど高く、車両は高い', () => {
    const m = flat();
    for (let x = 3; x < 8; x++) connectRail(m, x, 20, 1, true);
    expect(buildViaduct(m, 9, 20, 49, 20).ok).toBe(true);
    for (let x = 3; x < 60; x++) connectRail(m, x, 30, 1, true);
    const t = new Transit(m);
    // The stations stand on the viaduct, up to its very end
    const st = { axis: 1 as const, len: 3, tracks: 1, design: 0 };
    const a = t.addStation(9, 20, st).stop!;
    const b = t.addStation(38, 20, st).stop!;
    expect(t.addStation(30, 20, { ...st, tracks: 2 }).reason).toMatch(/1番線/);
    const viaductRoute = t.addRoute([a.id, b.id])!;
    const c = t.addStop(5, 30, 'rail')!;
    const e = t.addStop(57, 30, 'rail')!;
    const groundRoute = t.addRoute([c.id, e.id])!;
    const d1 = t.addDepot(30, 20, 'rail').depot!; // a depot on the viaduct
    const d2 = t.addDepot(4, 30, 'rail').depot!;
    const d3 = t.addDepot(4, 20, 'rail').depot!; // a depot on the ground
    expect(t.linearFits(viaductRoute)).toBeUndefined();
    expect(t.linearFits(groundRoute)).toMatch(/高架/);
    expect(t.buyVehicle(d2.id, groundRoute.id, 'lm01', 8, 0).reason).toMatch(/高架/);
    expect(t.buyVehicle(d3.id, viaductRoute.id, 'lm01', 8, 0).reason).toMatch(/車両基地/);
    expect(t.buyVehicle(d1.id, viaductRoute.id, 'lm01', 8, 0).vehicle).toBeDefined();
    const v = t.vehicles[0];
    const top = m.levelAt(9, 20) + VIADUCT_LIFT;
    for (let k = 0; k < 6000; k++) {
      t.step(k);
      for (const n of [v.path[v.pi] ?? v.trail[0], ...v.trail]) expect(m.surfaceLevel(m.xOf(n), m.yOf(n))).toBe(top); // never on the ground
    }
    expect(v.lastStop).toBeDefined(); // it reached a station
    expect(t.depots.has(d1.id)).toBe(true); // the regular check does not remove a depot on a viaduct
    expect(modelOf('lm01').linear).toBe(true);
    expect(linearFareMul(80)).toBeGreaterThan(linearFareMul(10));
    expect(linearFareMul(1000)).toBeLessThanOrEqual(2.5);
    const normal = { ...modelOf('lm01'), linear: false };
    expect(vehiclePrice(modelOf('lm01'), 8)).toBeGreaterThan(vehiclePrice(normal, 8) * (LINEAR_PRICE_MUL - 0.01));
  });
});
