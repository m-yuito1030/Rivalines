import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { connectRail } from '../../world/rails';
import { connect } from '../../world/roads';
import { Transit } from './transit';

/** 東西の線路(y=20)と、それを x=30 で横切る南北の道路(設計書 I の 8.2 と同じ形) */
function crossingWorld() {
  const size = 96;
  const m = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
  for (let x = 5; x < 60; x++) connectRail(m, x, 20, 1);
  for (let y = 5; y < 40; y++) connect(m, 30, y, 2, false);
  const tr = new Transit(m);
  return { m, tr, reserved: (tr as unknown as { reserved: Map<number, number> }).reserved };
}

describe('バスの道路の予約', () => {
  it('バスが走っても reserved にバスの ID が入らない', () => {
    const { m, tr, reserved } = crossingWorld();
    expect(m.rail.get(m.idx(30, 20))).not.toBe(0);
    expect(m.road.get(m.idx(30, 20))).not.toBe(0);
    const a = tr.addStop(30, 8)!;
    const b = tr.addStop(30, 35)!;
    const bus = tr.addVehicle(tr.addRoute([a.id, b.id])!.id, 0)!;
    for (let t = 1; t < 3000; t++) {
      tr.step(t);
      expect([...reserved.values()]).not.toContain(bus.id);
    }
    expect(bus.state).not.toBe('noroute');
  });

  it('バスが踏切を通ったあとも電車が踏切を通れる', () => {
    const { m, tr, reserved } = crossingWorld();
    const a = tr.addStop(30, 8)!;
    const b = tr.addStop(30, 35)!;
    const bus = tr.addVehicle(tr.addRoute([a.id, b.id])!.id, 0)!;
    let t = 1;
    // バスが踏切を越えて先の停留所に着くまで走らせる
    const crossIdx = m.idx(30, 20);
    let passed = false;
    for (; t < 3000 && !(passed && bus.order === 1 && bus.state === 'load'); t++) {
      tr.step(t);
      if (bus.state === 'move' && bus.path[bus.pi] === crossIdx) passed = true;
    }
    expect(passed).toBe(true);
    expect(reserved.has(crossIdx)).toBe(false);

    const ra = tr.addStop(7, 20, 'rail')!;
    const rb = tr.addStop(58, 20, 'rail')!;
    const r = tr.addRoute([ra.id, rb.id])!;
    r.modelId = 'mirai8000';
    r.cars = 2;
    const train = tr.addVehicle(r.id, 0)!;
    let maxX = 0;
    for (const end = t + 8000; t < end; t++) {
      tr.step(t);
      if (train.state === 'move') maxX = Math.max(maxX, train.path[train.pi] % m.size);
    }
    expect(train.state).not.toBe('noroute');
    expect(maxX).toBeGreaterThan(30);
  });
});
