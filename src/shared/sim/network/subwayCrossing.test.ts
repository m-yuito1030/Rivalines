import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { connectRail } from '../../world/rails';
import { isTrainUnder, layNewSubway, removeSubwayLine } from '../../world/subway';
import { findPath } from './pathfinding';
import { Transit } from './transit';

const flat = (size = 96) => new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
const io = { afford: () => true, pay: () => true, msg: (s: string) => void s };

/** A north-south surface rail at x=30 (y 5..45), and an east-west subway at y=20 (x 5..60) that passes under it */
function crossed(): GameMap {
  const m = flat();
  for (let y = 5; y < 45; y++) connectRail(m, 30, y, 2);
  const msgs: string[] = [];
  layNewSubway(m, { x: 5, y: 20 }, { x: 60, y: 20 }, 1, 1, { ...io, msg: (s) => msgs.push(s) });
  expect(msgs).toEqual([]);
  return m;
}

describe('a subway crossing under a surface rail', () => {
  it('can be built, and each line keeps going straight', () => {
    const m = crossed();
    const cross = m.idx(30, 20);
    expect(m.isRailCrossing(cross)).toBe(true);
    expect(findPath(m, m.idx(10, 20), m.idx(50, 20), true)?.length).toBe(41);
    expect(findPath(m, m.idx(30, 6), m.idx(30, 40), true)?.length).toBe(35);
    expect(findPath(m, m.idx(29, 20), m.idx(31, 20), true)?.length).toBe(3);
    // No changing over from one to the other
    expect(findPath(m, m.idx(10, 20), m.idx(30, 40), true)).toBeNull();
    expect(findPath(m, m.idx(30, 6), m.idx(50, 20), true)).toBeNull();
    expect(isTrainUnder(m, cross, m.idx(29, 20))).toBe(true);
    expect(isTrainUnder(m, cross, m.idx(30, 19))).toBe(false);
  });

  it('works diagonally too', () => {
    const m = flat();
    for (let y = 5; y < 45; y++) connectRail(m, 30, y, 2);
    layNewSubway(m, { x: 20, y: 10 }, { x: 40, y: 30 }, 1, 1, io);
    expect(findPath(m, m.idx(20, 10), m.idx(40, 30), true)?.length).toBe(21);
    expect(findPath(m, m.idx(20, 10), m.idx(30, 40), true)).toBeNull();
  });

  it('trains run on both lines and never change over', () => {
    const m = crossed();
    for (const x of [8, 9, 56, 57]) m.building.set(m.idx(x, 21), 3);
    for (const y of [8, 9, 40, 41]) m.building.set(m.idx(31, y), 3);
    const tr = new Transit(m);
    const under = [tr.addStop(7, 20, 'rail')!, tr.addStop(58, 20, 'rail')!];
    const above = [tr.addStop(30, 7, 'rail')!, tr.addStop(30, 42, 'rail')!];
    const r1 = tr.addRoute(under.map((s) => s.id))!;
    const r2 = tr.addRoute(above.map((s) => s.id))!;
    const v1 = tr.addVehicle(r1.id, 0)!;
    const v2 = tr.addVehicle(r2.id, 0)!;
    for (let t = 1; t < 20000; t++) {
      tr.step(t);
      for (const i of v1.trail) expect(Math.floor(i / m.size)).toBe(20);
      for (const i of v2.trail) expect(i % m.size).toBe(30);
    }
    expect(r1.dayRevenue !== undefined || tr.delivered > 0).toBe(true);
    expect(tr.vehicles.length).toBe(2);
  });

  it('is refused under a station or signal, along the rail, and when the line would end on it', () => {
    const tries: [{ x: number; y: number }, { x: number; y: number }, ((i: number) => boolean)?][] = [
      [{ x: 5, y: 20 }, { x: 60, y: 20 }, () => true],
      [
        { x: 5, y: 20 },
        { x: 30, y: 20 },
      ],
      [
        { x: 30, y: 20 },
        { x: 60, y: 20 },
      ],
      [
        { x: 30, y: 10 },
        { x: 30, y: 30 },
      ],
    ];
    for (const [a, b, occupied] of tries) {
      const m = flat();
      for (let y = 5; y < 45; y++) connectRail(m, 30, y, 2);
      const msgs: string[] = [];
      layNewSubway(m, a, b, 1, 1, { ...io, occupied, msg: (s) => msgs.push(s) });
      expect(msgs.length).toBe(1);
      expect(m.isRailCrossing(m.idx(30, 20))).toBe(false);
    }
  });

  it('takes no station on the crossing tile, and removing the subway leaves the rail as it was', () => {
    const m = crossed();
    const tr = new Transit(m);
    expect(tr.addStop(30, 20, 'rail')).toBeNull();
    const rail = m.rail.get(m.idx(30, 20));
    removeSubwayLine(m, { x: 5, y: 20 }, { x: 60, y: 20 }, io);
    expect(m.rail.get(m.idx(30, 20))).toBe(rail);
    expect(m.isRailCrossing(m.idx(30, 20))).toBe(false);
  });
});
