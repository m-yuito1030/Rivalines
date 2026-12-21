import { describe, expect, it } from 'vitest';
import { GameMap } from '../../world/gameMap';
import { SEA_LEVEL } from '../../world/constants';
import { layMono } from '../../world/monorail';
import { connect } from '../../world/roads';
import { Transit } from './transit';
import { modelOf } from '../../data/models';

const H = SEA_LEVEL + 10;
const io = { afford: () => true, pay: () => true, msg: () => {} };
function world() {
  const m = new GameMap(96, 1, new Uint8Array(96 * 96).fill(H));
  layMono(m, { x: 10, y: 20 }, { x: 40, y: 20 }, io);
  const t = new Transit(m);
  return { m, t };
}

describe('モノレールの駅・車両基地・車両', () => {
  it('モノレールの駅・車両基地を置き、路線を作って車両を走らせると、客を運ぶ', () => {
    const { m, t } = world();
    // a town house near each station so that people appear
    for (const x of [12, 13, 37, 38]) m.building.set(m.idx(x, 21), 3);
    const a = t.addMonoStop(12, 20)!;
    const b = t.addMonoStop(38, 20)!;
    expect(a.mono).toBe(true);
    expect(t.stopAtTile(12, 20)).toBe(a);
    expect(t.addMonoStop(12, 20)).toBe(a); // already there
    expect(t.addMonoStop(12, 22)).toBeNull(); // no monorail track
    const depot = t.addMonoDepot(25, 20).depot!;
    expect(depot.mono).toBe(true);
    expect(t.addMonoDepot(12, 20).reason).toMatch(/停留所/);
    const r = t.addRoute([a.id, b.id])!;
    expect(r.mono).toBe(true);
    expect(modelOf(r.modelId).mono).toBe(true);
    expect(t.planner.route(t.nodeOf(depot), t.nodeOf(a), true)).not.toBeNull();
    let fares = 0;
    t.onFare = (_mode, amount) => (fares += amount);
    const bought = t.buyVehicle(depot.id, r.id, 'mn01', 4, 0);
    expect(bought.vehicle).toBeDefined();
    for (let k = 0; k < 40000; k++) t.step(k);
    expect(t.vehicles[0].lastStop).toBeDefined(); // it ran along the beam and called at a station
    // Passengers were carried, and fares were paid (the same fare rules as the rail)
    expect(r.carried).toBeGreaterThan(0);
    expect(t.delivered).toBeGreaterThan(0);
    expect(fares).toBeGreaterThan(0);
  });
  it('モノレールと地上の鉄道・バスは混ざらない(路線・車種・基地)', () => {
    const { m, t } = world();
    for (let x = 50; x < 70; x++) connect(m, x, 30, 1, false);
    const bus = [t.addStop(52, 30)!, t.addStop(66, 30)!];
    const a = t.addMonoStop(12, 20)!;
    const b = t.addMonoStop(38, 20)!;
    expect(t.addRoute([a.id, bus[0].id])).toBeNull(); // mixed
    const r = t.addRoute([a.id, b.id])!;
    const depot = t.addMonoDepot(25, 20).depot!;
    expect(t.buyVehicle(depot.id, r.id, 'tr001', 4, 0).reason).toMatch(/モノレール/);
    const busRoute = t.addRoute([bus[0].id, bus[1].id])!;
    expect(t.buyVehicle(depot.id, busRoute.id, 'mn01', 4, 0).reason).toBeDefined();
  });
});
