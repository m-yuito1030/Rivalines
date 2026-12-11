import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { connectRail } from '../../world/rails';
import { layNewSubway, layPortal, removeSubwayLine } from '../../world/subway';
import { findPath } from './pathfinding';
import { Transit } from './transit';

const flat = (size = 96) => new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
const io = { afford: () => true, pay: () => true, msg: (s: string) => void s };
/** An east-west surface rail along y, from x0 to x1 */
const rail = (m: GameMap, y: number, x0 = 5, x1 = 60) => {
  for (let x = x0; x < x1; x++) connectRail(m, x, y, 1);
};
const dig = (m: GameMap, a: [number, number], b: [number, number]) => {
  const msgs: string[] = [];
  layNewSubway(m, { x: a[0], y: a[1] }, { x: b[0], y: b[1] }, 1, 1, { ...io, msg: (s) => msgs.push(s) });
  expect(msgs).toEqual([]);
};
const surface = (m: GameMap, x: number, y: number) => m.node(m.idx(x, y), false);
const under = (m: GameMap, x: number, y: number) => m.node(m.idx(x, y), true);

describe('surface rail and subway are separate networks', () => {
  it('a subway can run right under a surface rail, and a path never changes over', () => {
    const m = flat();
    rail(m, 20);
    dig(m, [5, 20], [60, 20]);
    const a = findPath(m, surface(m, 10, 20), surface(m, 50, 20), true)!;
    const b = findPath(m, under(m, 10, 20), under(m, 50, 20), true)!;
    expect(a.length).toBe(41);
    expect(b.length).toBe(41);
    expect([...a].every((n) => !m.isUnderNode(n))).toBe(true);
    expect([...b].every((n) => m.isUnderNode(n))).toBe(true);
    expect(findPath(m, surface(m, 10, 20), under(m, 50, 20), true)).toBeNull();
  });

  it('they can cross, straight or diagonally', () => {
    const m = flat();
    for (let y = 5; y < 45; y++) connectRail(m, 30, y, 2);
    dig(m, [5, 20], [60, 20]);
    dig(m, [20, 25], [40, 45]);
    expect(findPath(m, under(m, 10, 20), under(m, 50, 20), true)?.length).toBe(41);
    expect(findPath(m, under(m, 20, 25), under(m, 40, 45), true)?.length).toBe(21);
    expect(findPath(m, surface(m, 30, 6), surface(m, 30, 40), true)?.length).toBe(35);
    expect(findPath(m, under(m, 10, 20), surface(m, 30, 40), true)).toBeNull();
  });

  it('surface rail can be laid over a subway that is already there', () => {
    const m = flat();
    dig(m, [5, 20], [60, 20]);
    rail(m, 20);
    expect(findPath(m, surface(m, 10, 20), surface(m, 50, 20), true)?.length).toBe(41);
  });

  it('a subway station fits right under a surface station, and each has its own trains', () => {
    const m = flat();
    rail(m, 20);
    dig(m, [5, 20], [60, 20]);
    for (const x of [8, 9, 56, 57]) m.building.set(m.idx(x, 21), 3);
    const tr = new Transit(m);
    const top = [tr.addStop(7, 20, 'rail', false)!, tr.addStop(58, 20, 'rail', false)!];
    const low = [tr.addStop(7, 20, 'rail', true)!, tr.addStop(58, 20, 'rail', true)!];
    expect(new Set([...top, ...low].map((s) => s.id)).size).toBe(4);
    expect(tr.stopAtTile(7, 20, 'rail')).toBe(top[0]); // the surface one comes first
    expect(tr.stopAtTile(7, 20, 'rail', true)).toBe(low[0]);
    const r1 = tr.addRoute(top.map((s) => s.id))!;
    const r2 = tr.addRoute(low.map((s) => s.id))!;
    // Both can start from the same tile at once: they do not block each other
    const v1 = tr.addVehicle(r1.id, 0)!;
    const v2 = tr.addVehicle(r2.id, 0)!;
    expect(v1 && v2).toBeTruthy();
    for (let t = 1; t < 12000; t++) {
      tr.step(t);
      expect(v1.trail.every((n) => !m.isUnderNode(n))).toBe(true);
      expect(v2.trail.every((n) => m.isUnderNode(n))).toBe(true);
    }
    expect(r1.carried ?? 0).toBeGreaterThan(0);
    expect(r2.carried ?? 0).toBeGreaterThan(0);
  });

  it('multi-tile stations can be stacked', () => {
    const m = flat();
    const tr = new Transit(m);
    const opts = { len: 4, tracks: 2, axis: 1 as const, design: 0 };
    const top = tr.addStation(10, 10, opts);
    const low = tr.addStation(10, 10, opts, 2);
    expect(top.reason ?? low.reason).toBeUndefined();
    expect(tr.stopValid(top.stop!) && tr.stopValid(low.stop!)).toBe(true);
    // Removing the lower one leaves the upper one
    tr.removeStop(low.stop!.id);
    expect(tr.stopValid(top.stop!)).toBe(true);
    expect(tr.stopAtTile(10, 10, 'rail')).toBe(top.stop);
  });

  it('signals and depots are per layer', () => {
    const m = flat();
    rail(m, 20);
    dig(m, [5, 20], [60, 20]);
    const tr = new Transit(m);
    expect(tr.setSignal(30, 20, 2, true)).toBe(true);
    expect(tr.signalMask(under(m, 30, 20))).toBe(2);
    expect(tr.signalMask(surface(m, 30, 20))).toBe(0);
    const a = tr.addDepot(15, 20, 'rail', false).depot!;
    const b = tr.addDepot(15, 20, 'rail', true).depot!;
    expect(a && b && a.id !== b.id).toBe(true);
    expect(tr.depotAtTile(15, 20, true)).toBe(b);
  });

  it('removing the subway leaves the rail above as it was', () => {
    const m = flat();
    rail(m, 20);
    dig(m, [5, 20], [60, 20]);
    const before = m.rail.get(m.idx(30, 20));
    removeSubwayLine(m, { x: 5, y: 20 }, { x: 60, y: 20 }, io);
    expect(m.rail.get(m.idx(30, 20))).toBe(before);
    expect(m.railAt(under(m, 30, 20))).toBe(0);
  });

  it('nothing can be built over or under the two tiles of a portal', () => {
    const m = flat();
    rail(m, 30, 5, 19);
    dig(m, [20, 30], [50, 30]);
    layPortal(m, { x: 20, y: 30 }, io);
    expect(m.railNext(surface(m, 19, 30), 1)).toBe(under(m, 20, 30));
    expect(m.railNext(under(m, 20, 30), 3)).toBe(surface(m, 19, 30));
    const msgs: string[] = [];
    layNewSubway(m, { x: 19, y: 25 }, { x: 19, y: 35 }, 1, 1, { ...io, msg: (s) => msgs.push(s) });
    expect(msgs.length).toBe(1);
    expect(connectRail(m, 20, 29, 2)).toBe(false);
    expect(m.railNext(surface(m, 19, 30), 1)).toBe(under(m, 20, 30));
  });
});

describe('loading a save made before the layers were separate', () => {
  it('puts underground stops, signals, and trains in the subway', () => {
    const m = flat();
    dig(m, [5, 20], [60, 20]);
    for (const x of [8, 9, 56, 57]) m.building.set(m.idx(x, 21), 3);
    const tr = new Transit(m);
    const a = tr.addStop(7, 20, 'rail')!;
    const b = tr.addStop(58, 20, 'rail')!;
    const r = tr.addRoute([a.id, b.id])!;
    tr.addVehicle(r.id, 0);
    tr.setSignal(30, 20, 2);
    for (let t = 1; t < 600; t++) tr.step(t);
    // Make it look like the old format: plain tile indexes, and no layer marks
    const now = JSON.parse(JSON.stringify(tr.save()));
    const old = {
      ...now,
      layers: undefined,
      stops: now.stops.map((s: object) => ({ ...s, under: undefined })),
      signals: now.signals.map(([n, k]: [number, number]) => [m.tileOf(n), k]),
      vehicles: now.vehicles.map((v: { path: number[]; trail: number[] }) => ({ ...v, path: v.path.map((n) => m.tileOf(n)), trail: v.trail.map((n) => m.tileOf(n)) })),
    };
    const back = new Transit(m);
    back.restore(old);
    expect([...back.stops.values()].every((s) => s.under)).toBe(true);
    expect([...back.signals.keys()].every((n) => m.isUnderNode(n))).toBe(true);
    expect(back.vehicles[0].trail.every((n) => m.isUnderNode(n))).toBe(true);
    back.signals.clear(); // a one-way signal on a single track would stop the round trip
    back.touchNetwork();
    const before = back.delivered;
    for (let t = 600; t < 14000; t++) back.step(t);
    expect(back.delivered).toBeGreaterThan(before);
  });
});
