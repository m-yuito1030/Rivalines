import { describe, expect, it } from 'vitest';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import { connect } from './roads';
import { connectRail } from './rails';
import { SPAN_VIADUCT, VIADUCT_LIFT, buildViaduct, planViaduct } from './spans';
import { Transit } from '../sim/network/transit';
import { vehiclePrice, LINEAR_PRICE_MUL } from '../sim/economy/economy';
import { linearFareMul } from '../sim/network/fares';
import { modelOf } from '../data/models';

const H = SEA_LEVEL + 10;
const flat = () => new GameMap(96, 1, new Uint8Array(96 * 96).fill(H));

describe('高架(リニア用)', () => {
  it('平らな土地に架けられ、両端から1段ずつ上がって最大 VIADUCT_LIFT 段の高さになる', () => {
    const m = flat();
    const p = buildViaduct(m, 10, 20, 30, 20);
    expect(p.ok).toBe(true);
    expect(p.kind).toBe('viaduct');
    const lv = (x: number) => m.span.get(m.idx(x, 20));
    expect(lv(10)).toBe(0); // the end is ground
    expect(lv(11) & SPAN_VIADUCT).toBe(SPAN_VIADUCT);
    expect(lv(11) & 15).toBe(m.levelAt(10, 20) + 1);
    expect(lv(20) & 15).toBe(m.levelAt(10, 20) + VIADUCT_LIFT);
    expect(lv(29) & 15).toBe(m.levelAt(10, 20) + 1);
    expect(m.surfaceLevel(20, 20)).toBe(m.levelAt(20, 20) + VIADUCT_LIFT);
  });
  it('高架の坂は、地上の端のタイルから段差なくなめらかにつながる', () => {
    const m = flat();
    for (let x = 4; x < 10; x++) connectRail(m, x, 20, 1, true);
    expect(buildViaduct(m, 10, 20, 40, 20).ok).toBe(true);
    const L = m.levelAt(10, 20); // tile 10 is the ground end of the viaduct
    // The ground tile before the viaduct: flat at the far end, half a level up at the viaduct end
    expect(m.smoothLevel(10, 20, 0, 0.5)).toBeCloseTo(L);
    expect(m.smoothLevel(10, 20, 1, 0.5)).toBeCloseTo(L + 0.5);
    // The first deck tile starts where the ground tile ended and rises to the next border
    expect(m.smoothLevel(11, 20, 0, 0.5)).toBeCloseTo(L + 0.5);
    expect(m.smoothLevel(11, 20, 1, 0.5)).toBeCloseTo(L + 1.5);
    // The top of the climb is flat, and the way down mirrors the way up
    expect(m.smoothLevel(25, 20, 0, 0.5)).toBeCloseTo(L + VIADUCT_LIFT);
    expect(m.smoothLevel(25, 20, 1, 0.5)).toBeCloseTo(L + VIADUCT_LIFT);
    for (let x = 10; x < 39; x++) expect(m.smoothLevel(x, 20, 1, 0.5)).toBeCloseTo(m.smoothLevel(x + 1, 20, 0, 0.5));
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
    for (let x = 3; x < 9; x++) connectRail(m, x, 20, 1, true);
    expect(buildViaduct(m, 9, 20, 49, 20).ok).toBe(true);
    for (let x = 49; x < 55; x++) connectRail(m, x, 20, 1, true);
    for (let x = 3; x < 60; x++) connectRail(m, x, 30, 1, true);
    const t = new Transit(m);
    // The stations stand on the viaduct, on its flat top
    const st = { axis: 1 as const, len: 3, tracks: 1, design: 0 };
    expect(t.addStation(10, 20, st).reason).toMatch(/いちばん高い/); // still on the climb
    const a = t.addStation(20, 20, st).stop!;
    const b = t.addStation(38, 20, st).stop!;
    expect(t.addStation(30, 20, { ...st, tracks: 2 }).reason).toMatch(/1番線/);
    const viaductRoute = t.addRoute([a.id, b.id])!;
    const c = t.addStop(5, 30, 'rail')!;
    const e = t.addStop(57, 30, 'rail')!;
    const groundRoute = t.addRoute([c.id, e.id])!;
    const d1 = t.addDepot(30, 20, 'rail').depot!; // a depot on the viaduct
    const d2 = t.addDepot(4, 30, 'rail').depot!;
    const d3 = t.addDepot(4, 20, 'rail').depot!; // a depot on the ground, at the start of the same line
    expect(t.linearFits(viaductRoute)).toBeUndefined();
    expect(t.linearFits(groundRoute)).toMatch(/高架/);
    expect(t.buyVehicle(d2.id, groundRoute.id, 'lm01', 8, 0).reason).toMatch(/高架/);
    expect(t.buyVehicle(d3.id, viaductRoute.id, 'lm01', 8, 0).reason).toMatch(/車両基地/);
    expect(t.buyVehicle(d1.id, viaductRoute.id, 'lm01', 8, 0).vehicle).toBeDefined();
    const v = t.vehicles[0];
    for (let k = 0; k < 6000; k++) t.step(k);
    expect(v.lastStop).toBeDefined(); // it climbed the viaduct and reached a station
    expect(modelOf('lm01').linear).toBe(true);
    expect(linearFareMul(80)).toBeGreaterThan(linearFareMul(10));
    expect(linearFareMul(1000)).toBeLessThanOrEqual(2.5);
    const normal = { ...modelOf('lm01'), linear: false };
    expect(vehiclePrice(modelOf('lm01'), 8)).toBeGreaterThan(vehiclePrice(normal, 8) * (LINEAR_PRICE_MUL - 0.01));
  });
});
