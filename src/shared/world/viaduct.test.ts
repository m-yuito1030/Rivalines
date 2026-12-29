import { describe, expect, it } from 'vitest';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import { applyBuild, closeViaductsAround } from './buildApply';
import { connect, disconnect } from './roads';
import { connectRail } from './rails';
import { SPAN_BRIDGE, SPAN_VIADUCT, VIADUCT_LIFT, buildViaduct, liftOldViaducts, planViaduct, removeSpansAround, viaductLevel } from './spans';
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
  it('家・駅・ほかの橋の上には架けられない。道路や線路は、沿う向きと端では断る', () => {
    const m = flat();
    m.building.set(m.idx(20, 20), 3);
    expect(planViaduct(m, 10, 20, 30, 20).ok).toBe(false);
    const m2 = flat();
    for (let y = 15; y < 25; y++) connect(m2, 20, y, 2, false);
    expect(planViaduct(m2, 10, 20, 30, 20)).toMatchObject({ ok: true, crossed: [m2.idx(20, 20)] });
    expect(planViaduct(m2, 10, 20, 30, 20, (i) => i === m2.idx(20, 20)).reason).toMatch(/駅・停留所/);
    expect(planViaduct(m2, 10, 20, 20, 20).reason).toMatch(/端は/);
    expect(planViaduct(m2, 20, 10, 20, 30).reason).toMatch(/直角/);
    const m4 = flat();
    expect(buildViaduct(m4, 10, 20, 30, 20).ok).toBe(true);
    expect(planViaduct(m4, 20, 15, 20, 25).ok).toBe(false); // crossing the existing viaduct
    expect(planViaduct(m4, 10, 20, 100, 20).ok).toBe(false); // out of range
    expect(planViaduct(flat(), 10, 20, 70, 20).reason).toMatch(/長すぎます/);
  });
  it('一段低い土地へも同じ高さで延ばせて、その上に駅も置ける。読み込み直しても変わらない', () => {
    const m = flat();
    m.height.fill(H + 32);
    for (let y = 0; y < 96; y++) for (let x = 25; x < 96; x++) m.height[y * 96 + x] = H + 16;
    const top = m.levelAt(10, 20) + VIADUCT_LIFT;
    expect(m.levelAt(40, 20)).toBe(m.levelAt(10, 20) - 1);
    expect(buildViaduct(m, 10, 20, 22, 20).ok).toBe(true);
    expect(buildViaduct(m, 22, 20, 50, 20)).toMatchObject({ ok: true, fresh: 28 });
    for (let x = 10; x <= 50; x++) expect(m.surfaceLevel(x, 20)).toBe(top);
    expect(new Transit(m).addStation(23, 20, { axis: 1, len: 5, tracks: 1, design: 0 }).stop).toBeDefined();
    expect(buildViaduct(m, 50, 30, 10, 30).ok).toBe(true); // from the low side, in one drag
    expect(m.surfaceLevel(50, 30)).toBe(top);
    liftOldViaducts(m);
    for (let x = 10; x <= 50; x++) expect(m.surfaceLevel(x, 20)).toBe(top);
    for (let x = 45; x < 96; x++) m.height[40 * 96 + x] = H; // two levels down
    expect(planViaduct(m, 10, 40, 48, 40).reason).toMatch(/1段/);
    m.height[41 * 96 + 60] = 0;
    expect(planViaduct(m, 55, 41, 65, 41).reason).toMatch(/陸地/);
  });
  it('並べた高架の上に、番線と同じ数の駅を一度に置ける。足りない・高さが違うときは断る', () => {
    const m = flat();
    for (const y of [20, 21]) expect(buildViaduct(m, 10, y, 40, y).ok).toBe(true);
    const at = (x: number, y: number, tracks: number, axis: 0 | 1 = 1) => new Transit(m).addStation(x, y, { axis, len: 4, tracks, design: 100 });
    expect(at(15, 20, 3).reason).toMatch(/番線と同じ数の高架/);
    expect(at(15, 19, 2).reason).toMatch(/番線と同じ数の高架/); // the first tile is on the ground
    expect(at(38, 20, 1).reason).toMatch(/高架と地上/);
    expect(at(20, 20, 2, 0).stop).toBeUndefined(); // across the viaducts
    const t = new Transit(m);
    const s = t.addStation(15, 20, { axis: 1, len: 4, tracks: 2, design: 100 }).stop!;
    expect(t.stopValid(s)).toBe(true);
    expect(t.docks(s)).toHaveLength(2);
    for (const y of [20, 21]) expect(t.planner.route(m.idx(10, y), m.idx(40, y), true)).toHaveLength(31);
    // A viaduct beside it on higher land is one level higher
    for (let x = 0; x < 96; x++) for (const y of [30, 31]) m.height[y * 96 + x] = H + (y - 30) * 16;
    for (const y of [30, 31]) expect(buildViaduct(m, 10, y, 40, y).ok).toBe(true);
    expect(m.surfaceLevel(15, 31)).toBe(m.surfaceLevel(15, 30) + 1);
    expect(at(15, 30, 2).reason).toMatch(/高さの違う高架/);
  });
  it('他社の道路と線路をまたぐ。持ち主は別々のままで、高架だけを撤去できる', () => {
    const m = flat();
    const io = (owner: number, more = {}) => ({ afford: () => true, pay: () => true, msg: () => {}, owner, ...more });
    applyBuild(m, 'road', { x: 20, y: 10 }, { x: 20, y: 30 }, io(1));
    applyBuild(m, 'rail', { x: 21, y: 10 }, { x: 21, y: 30 }, io(1));
    applyBuild(m, 'railviaduct', { x: 10, y: 20 }, { x: 30, y: 20 }, io(2));
    for (const x of [20, 21]) {
      const k = m.idx(x, 20);
      expect([m.infraOwner.get(k), m.overOwner.get(k), m.over.get(k) & 15, m.overLevel(k)]).toEqual([1, 2, 10, m.levelAt(x, 20) + VIADUCT_LIFT]);
      expect(viaductLevel(m, k)).toBe(m.overLevel(k));
    }
    const p = new Transit(m).planner;
    expect(p.route(m.idx(10, 20), m.idx(30, 20), true)).toHaveLength(21);
    expect(p.route(m.idx(21, 10), m.idx(21, 30), true)).toHaveLength(21);
    expect(p.route(m.idx(10, 20), m.idx(21, 30), true)).toBeNull();
    const before = [...Array(96).keys()].map((x) => [m.span.get(m.idx(x, 20)), m.rail.get(m.idx(x, 20)), m.over.get(m.idx(x, 20))]);
    liftOldViaducts(m); // loading a save leaves it as it is
    expect([...Array(96).keys()].map((x) => [m.span.get(m.idx(x, 20)), m.rail.get(m.idx(x, 20)), m.over.get(m.idx(x, 20))])).toEqual(before);
    expect(new Transit(m).addStation(18, 20, { axis: 1, len: 4, tracks: 1, design: 0 }).reason).toMatch(/またぐ所/);
    expect(removeSpansAround(m, 20, 20)).toBe(true);
    expect([m.over.get(m.idx(20, 20)), m.road.get(m.idx(20, 20)) & 15, m.rail.get(m.idx(19, 20)), m.over.get(m.idx(21, 20)) & 15]).toEqual([0, 5, 8, 2]);
  });
  it('できている高架の下にも、道路と線路を通せる。撤去すると元の高架に戻る', () => {
    const m = flat();
    const moves: [number, number][] = [];
    const io = {
      afford: () => true,
      pay: () => true,
      msg: () => {},
      owner: 1,
      moved: (a: number, b: number) => void moves.push([a, b]),
      blocked: (i: number) => i === m.idx(25, 20),
    };
    applyBuild(m, 'railviaduct', { x: 10, y: 20 }, { x: 40, y: 20 }, { ...io, owner: 2 });
    const k = m.idx(20, 20);
    const was = [m.rail.get(k), m.span.get(k), m.infraOwner.get(k)];
    applyBuild(m, 'road', { x: 20, y: 15 }, { x: 20, y: 25 }, io);
    applyBuild(m, 'rail', { x: 22, y: 15 }, { x: 22, y: 25 }, io);
    applyBuild(m, 'railauto', { x: 30, y: 15 }, { x: 30, y: 25 }, io);
    applyBuild(m, 'road', { x: 25, y: 15 }, { x: 25, y: 25 }, io); // a station stands there
    applyBuild(m, 'road', { x: 10, y: 15 }, { x: 10, y: 25 }, io); // the end of the viaduct
    applyBuild(m, 'road', { x: 32, y: 20 }, { x: 36, y: 20 }, io); // along the viaduct
    expect([m.road.get(k) & 15, m.over.get(k) & 15, m.infraOwner.get(k), m.overOwner.get(k)]).toEqual([5, 10, 1, 2]);
    expect(m.rail.get(m.idx(22, 20))).toBe(5);
    expect(m.rail.get(m.idx(30, 20))).toBe(5);
    for (const x of [10, 25, 33]) expect([m.road.get(m.idx(x, 20)), m.over.get(m.idx(x, 20))]).toEqual([0, 0]);
    expect(moves).toContainEqual([k, m.overNode(k)]);
    expect(new Transit(m).planner.route(m.idx(10, 20), m.idx(40, 20), true)).toHaveLength(31);
    for (let d = 0; d < 4; d++) disconnect(m, 20, 20, d);
    closeViaductsAround(m, 20, 20, io);
    expect([m.rail.get(k), m.span.get(k), m.infraOwner.get(k)]).toEqual(was);
    expect([m.over.get(k), m.overOwner.get(k)]).toEqual([0, 0]);
  });
  it('高架の端に置いた車両基地から、リニアが出て走る', () => {
    const m = flat();
    buildViaduct(m, 9, 20, 49, 20);
    const t = new Transit(m);
    const st = { axis: 1 as const, len: 3, tracks: 1, design: 0 };
    const r = t.addRoute([t.addStation(14, 20, st).stop!.id, t.addStation(44, 20, st).stop!.id])!;
    const d = t.addDepot(9, 20, 'rail').depot!; // the very end
    const v = t.buyVehicle(d.id, r.id, 'lm01', 8, 0).vehicle!;
    let east = 0;
    for (let k = 1; k < 6000; k++) {
      t.step(k);
      east = Math.max(east, v.trail[0] % 96);
    }
    expect(east).toBeGreaterThanOrEqual(44);
    expect(t.vehicles).toContain(v);
    expect(t.depots.has(d.id)).toBe(true);
  });
  it('2番線の駅どうしの間を、リニアが両方の番線で走る', () => {
    const m = flat();
    for (const y of [20, 21]) buildViaduct(m, 9, y, 49, y);
    const t = new Transit(m);
    const st = { axis: 1 as const, len: 3, tracks: 2, design: 100 };
    const r = t.addRoute([t.addStation(14, 20, st).stop!.id, t.addStation(44, 20, st).stop!.id])!;
    expect(t.linearFits(r)).toBeUndefined();
    const trains = [20, 21].map((y) => t.buyVehicle(t.addDepot(9, y, 'rail').depot!.id, r.id, 'lm01', 8, 0).vehicle!);
    const east = [0, 0];
    for (let k = 1; k < 9000; k++) {
      t.step(k);
      trains.forEach((v, i) => (east[i] = Math.max(east[i], v.trail[0] % 96)));
    }
    for (const x of east) expect(x).toBeGreaterThanOrEqual(44);
    expect(trains.map((v) => m.yOf(v.trail[0])).sort()).toEqual([20, 21]);
  });
  it('走っているリニアの下に線路を通しても、リニアは止まらず、消えない', () => {
    const m = flat();
    buildViaduct(m, 9, 20, 49, 20);
    const t = new Transit(m);
    const st = { axis: 1 as const, len: 3, tracks: 1, design: 0 };
    const r = t.addRoute([t.addStation(9, 20, st).stop!.id, t.addStation(46, 20, st).stop!.id])!;
    const v = t.buyVehicle(t.addDepot(14, 20, 'rail').depot!.id, r.id, 'lm01', 8, 0).vehicle!;
    let k = 0;
    while (v.trail[Math.min(1, v.trail.length - 1)] % 96 < 27 && k < 6000) t.step(k++);
    const x = v.trail[1] % 96; // right under the train
    const node = m.idx(x, 20);
    const touched: [number, number][] = [];
    const io = {
      afford: () => true,
      pay: () => true,
      msg: () => {},
      blocked: (i: number) => t.blocksBridge(i),
      moved: (a: number, b: number) => t.moveNode(a, b),
      touched: (a: number, b: number) => void touched.push([a, b]),
    };
    applyBuild(m, 'rail', { x, y: 15 }, { x, y: 25 }, io);
    t.touchNetworkTiles(touched);
    expect(v.trail).toContain(m.overNode(node));
    expect(t.reserved.get(node)).toBeUndefined();
    const seen = new Set<number | undefined>();
    for (let i = 0; i < 12000; i++) {
      t.step(k++);
      seen.add(v.lastStop);
    }
    expect(t.vehicles).toContain(v);
    expect(r.orders.every((o) => seen.has(o.stopId))).toBe(true); // it goes on to both stations
    expect(t.linearFits(r)).toBeUndefined();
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
    expect(t.addStation(30, 20, { ...st, tracks: 2 }).reason).toMatch(/番線と同じ数の高架/);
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
  it('高架はリニア専用。ほかの電車は、買う・留置線から出す・停留所を足す、のどれでも高架に入れない', () => {
    const m = flat();
    buildViaduct(m, 9, 20, 49, 20);
    for (let x = 3; x < 60; x++) connectRail(m, x, 30, 1, true);
    const t = new Transit(m);
    const st = { axis: 1 as const, len: 3, tracks: 1, design: 0 };
    const [a, b, c] = [12, 28, 44].map((x) => t.addStation(x, 20, st).stop!.id);
    const [e, f] = [8, 50].map((x) => t.addStop(x, 30, 'rail')!.id);
    const high = t.addRoute([a, b])!;
    const low = t.addRoute([e, f])!;
    const dHigh = t.addDepot(20, 20, 'rail').depot!;
    const dLow = t.addDepot(4, 30, 'rail').depot!;
    const train = low.modelId;
    expect([!!modelOf(high.modelId).linear, !!modelOf(train).linear]).toEqual([true, false]); // the first model suits the track
    expect(t.buyVehicle(dHigh.id, high.id, train, 1, 0).reason).toBe('高架の線路を走れるのは、リニアだけです');
    expect(t.buyVehicle(dLow.id, low.id, 'lm01', 4, 0).reason).toMatch(/リニアは高架/);
    expect(t.buyToStock(dHigh.id, train, 1).reason).toMatch(/リニアだけ/);
    expect(t.buyToStock(dLow.id, 'lm01', 4).reason).toMatch(/リニアの車両基地/);
    expect(t.vehicles).toHaveLength(0);
    const sv = t.buyToStock(dLow.id, train, 1).stock!;
    expect(t.assignStock(dLow.id, sv.id, high.id, 0).reason).toBe('高架の線路を走れるのは、リニアだけです');
    expect(t.assignStock(dLow.id, sv.id, low.id, 0).vehicle).toBeDefined();
    expect(t.buyVehicle(dHigh.id, high.id, 'lm01', 4, 0).vehicle).toBeDefined();
    expect(t.insertOrder(low.id, 1, a).reason).toBe('高架の線路を走れるのは、リニアだけです');
    expect(t.insertOrder(high.id, 1, e).reason).toMatch(/リニアは高架/);
    expect(t.insertOrder(high.id, 2, c).ok).toBe(true);
    // The depot's resting trains count too
    low.rest = [{ id: 999, modelId: train, cars: 1, depot: dLow.id }];
    t.dropVehicles((v) => v.routeId === low.id);
    expect(t.insertOrder(low.id, 1, a).ok).toBe(false);
  });
});
