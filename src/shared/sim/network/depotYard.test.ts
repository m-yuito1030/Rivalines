import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { connectRail } from '../../world/rails';
import { connect } from '../../world/roads';
import { Transit } from './transit';

/** A main road along y=10 and a dead-end spur south of x=20 (y=11..14) */
function setup(spur = 4) {
  const size = 64;
  const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
  for (let x = 5; x < 40; x++) connect(map, x, 10, 1, false);
  for (let y = 10; y < 10 + spur; y++) connect(map, 20, y, 2, false);
  for (const x of [8, 9, 36, 37]) map.building.set(map.idx(x, 11), 3);
  return { map, tr: new Transit(map) };
}

describe('depot siding (yard)', () => {
  it('a depot on a dead-end spur has a yard from the exit to the dead end', () => {
    const { map, tr } = setup();
    const d = tr.addDepot(20, 12)!.depot!;
    const yard = tr.yardOf(d)!;
    expect(yard).toEqual([11, 12, 13, 14].map((y) => map.idx(20, y)));
  });
  it('a depot on a through road has no yard', () => {
    const { map, tr } = setup();
    connect(map, 30, 10, 2, false); // a junction at x=30, so x=25 lies between two junctions
    const d = tr.addDepot(25, 10)!.depot!;
    expect(tr.yardOf(d)).toBeNull();
  });
  it('vehicles are bought into the siding up to its capacity and sent out onto a route', () => {
    const { tr } = setup();
    const d = tr.addDepot(20, 12)!.depot!;
    const a = tr.addStop(8, 10)!;
    const b = tr.addStop(37, 10)!;
    const route = tr.addRoute([a.id, b.id])!;
    const ids: number[] = [];
    for (let i = 0; i < 8; i++) {
      const r = tr.buyToStock(d.id, 'bus-s', 1);
      expect(r.stock).toBeDefined();
      ids.push(r.stock!.id);
    }
    expect(tr.buyToStock(d.id, 'bus-s', 1).reason).toContain('いっぱい');
    const out = tr.assignStock(d.id, ids[0], route.id, 0);
    expect(out.vehicle).toBeDefined();
    expect(d.stock!.length).toBe(7);
    expect(tr.buyToStock(d.id, 'bus-s', 1).stock).toBeDefined();
    for (let t = 1; t < 6000; t++) tr.step(t);
    expect(tr.delivered).toBeGreaterThan(0);
  });
  it('buyVehicle straight onto a route works at a yard depot without using the siding', () => {
    const { tr } = setup();
    const d = tr.addDepot(20, 12)!.depot!;
    const a = tr.addStop(8, 10)!;
    const b = tr.addStop(37, 10)!;
    const route = tr.addRoute([a.id, b.id])!;
    const r = tr.buyVehicle(d.id, route.id, 'bus-s', 1, 0);
    expect(r.vehicle).toBeDefined();
    expect(d.stock ?? []).toHaveLength(0);
  });

  it('a rail siding holds trains by length and a train leaves it onto the main line', () => {
    const size = 96;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
    for (let x = 5; x < 60; x++) connectRail(map, x, 20, 1);
    connectRail(map, 30, 20, 5); // the spur leaves the main line diagonally: a right-angle turn is not allowed
    for (let y = 21; y < 30; y++) connectRail(map, 31, y, 2); // a 10-tile spur south of x=31
    for (const x of [8, 9, 56, 57]) map.building.set(map.idx(x, 21), 3);
    const tr = new Transit(map);
    const d = tr.addDepot(31, 24)!.depot!;
    expect(d.kind).toBe('rail');
    const yard = tr.yardOf(d)!;
    expect(yard[0]).toBe(map.idx(31, 21));
    expect(yard.length).toBe(10);
    const a = tr.addStop(7, 20, 'rail')!;
    const b = tr.addStop(58, 20, 'rail')!;
    const route = tr.addRoute([a.id, b.id])!;
    const first = tr.buyToStock(d.id, 'mirai8000', 6);
    expect(first.stock).toBeDefined();
    expect(tr.buyToStock(d.id, 'mirai8000', 6).stock).toBeDefined(); // a 6-car train takes 4 tiles: two fit in ten
    expect(tr.buyToStock(d.id, 'mirai8000', 6).reason).toContain('いっぱい');
    const out = tr.assignStock(d.id, first.stock!.id, route.id, 0);
    expect(out.vehicle).toBeDefined();
    expect(out.vehicle!.trail[0]).toBe(yard[0]);
    expect(out.vehicle!.trail[1]).toBe(yard[1]);
    for (let t = 1; t < 12000; t++) tr.step(t);
    expect(tr.delivered).toBeGreaterThan(0);
  });

  it('a depot goes on the very end of a track, straight or diagonal: trains are stored up to it and leave from it', () => {
    for (const diagonal of [false, true]) {
      const size = 96;
      const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
      for (let x = 5; x < 60; x++) connectRail(map, x, 20, 1);
      // A 10-tile spur that leaves the main line diagonally, to the south-east
      for (let k = 0; k < 10; k++) {
        if (diagonal || k === 0) connectRail(map, 30 + k, 20 + k, 5);
        else connectRail(map, 31, 20 + k, 2);
      }
      const [x, y] = diagonal ? [40, 30] : [31, 30];
      for (const bx of [8, 9, 56, 57]) map.building.set(map.idx(bx, 21), 3);
      const tr = new Transit(map);
      const d = tr.addDepot(x, y, 'rail').depot!;
      expect(d.kind).toBe('rail');
      expect(tr.depotValid(d)).toBe(true);
      expect(tr.yardOf(d)).toHaveLength(10);
      expect(tr.yardOf(d)!.at(-1)).toBe(map.idx(x, y));
      const route = tr.addRoute([tr.addStop(7, 20, 'rail')!.id, tr.addStop(58, 20, 'rail')!.id])!;
      const stock = tr.buyToStock(d.id, 'mirai8000', 6).stock!;
      expect(tr.assignStock(d.id, stock.id, route.id, 0).vehicle).toBeDefined();
      for (let t = 1; t < 12000; t++) tr.step(t);
      expect(tr.delivered).toBeGreaterThan(0);
      expect(tr.depots.has(d.id)).toBe(true);
    }
  });

  it('a depot still cannot go on a curve, a junction, or in the middle of a diagonal track', () => {
    const map = new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 10));
    for (let x = 5; x < 20; x++) connectRail(map, x, 10, 1);
    connectRail(map, 12, 10, 2); // a junction at x=12
    connectRail(map, 20, 10, 5); // a curve at x=20, then diagonal
    connectRail(map, 21, 11, 5);
    const tr = new Transit(map);
    for (const [x, y] of [
      [12, 10],
      [20, 10],
      [21, 11],
    ])
      expect(tr.addDepot(x, y, 'rail').reason).toContain('まっすぐな線路');
  });
});
