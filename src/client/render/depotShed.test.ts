import { describe, expect, it } from 'vitest';
import { Transit } from '../../shared/sim/network/transit';
import { SEA_LEVEL } from '../../shared/world/constants';
import { GameMap } from '../../shared/world/gameMap';
import { connectRail } from '../../shared/world/rails';
import { connect } from '../../shared/world/roads';
import { clickTarget } from '../app/bulldozeTargets';
import { depotByShed, shedPlace } from './depotShed';

const world = () => {
  const m = new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 10));
  return { m, t: new Transit(m) };
};
const rail = (m: GameMap, x0: number, x1: number, y: number) => {
  for (let x = x0; x < x1; x++) connectRail(m, x, y, 1);
};
const road = (m: GameMap, x0: number, x1: number, y: number) => {
  for (let x = x0; x < x1; x++) connect(m, x, y, 1, false);
};

describe('車両基地の小屋の位置', () => {
  it('電車: 線路の行き止まりに建ち、入口は線路の側を向く。小屋を押すと基地を撤去できる', () => {
    const { m, t } = world();
    rail(m, 10, 30, 20);
    for (let y = 10; y < 30; y++) connectRail(m, 20, y, 2); // a crossing at x=20
    const d = t.addDepot(26, 20, 'rail').depot!;
    expect(shedPlace(m, t, d)).toMatchObject({ x: 30, y: 20, dx: -1, dy: 0, over: true });
    expect(depotByShed(m, t, 30, 20, false)).toBe(d);
    expect(clickTarget(m, t, 30, 20, 0)).toMatchObject({ kinds: { depot: true, rail: false }, at: { x: 26, y: 20 } });
    // A second depot on the same siding: only the one nearer the end has its shed there
    const inner = t.addDepot(23, 20, 'rail').depot!;
    expect(shedPlace(m, t, inner)).toBeNull();
    expect(shedPlace(m, t, d)).toMatchObject({ x: 30 });
  });

  it('電車: 線路の端のマスに置くと、そのマスに建つ(斜めの線路の端も)', () => {
    const { m, t } = world();
    rail(m, 10, 30, 20);
    for (let k = 0; k < 5; k++) connectRail(m, 40 + k, 40 + k, 5);
    expect(shedPlace(m, t, t.addDepot(30, 20, 'rail').depot!)).toMatchObject({ x: 30, y: 20, dx: -1, dy: 0, over: true });
    const p = shedPlace(m, t, t.addDepot(45, 45, 'rail').depot!)!;
    expect(p).toMatchObject({ x: 45, y: 45, over: true });
    expect(p.dx).toBeCloseTo(-Math.SQRT1_2);
    expect(p.dy).toBeCloseTo(-Math.SQRT1_2);
  });

  it('電車: 行き止まりのない線路では null(線路の横に描く)。駅の先の行き止まりには建てない', () => {
    const { m, t } = world();
    rail(m, 10, 30, 20);
    for (const x of [14, 26]) for (let y = 18; y < 22; y++) connectRail(m, x, y, 2);
    expect(shedPlace(m, t, t.addDepot(20, 20, 'rail').depot!)).toBeNull();
    rail(m, 10, 30, 40);
    t.addStop(28, 40, 'rail');
    expect(shedPlace(m, t, t.addDepot(24, 40, 'rail').depot!)).toMatchObject({ x: 10, dx: 1 });
  });

  it('バス: 道の行き止まりなら道の上、通り抜ける道の横なら道に垂直で、入口は道の側を向く', () => {
    const { m, t } = world();
    road(m, 10, 30, 20);
    expect(shedPlace(m, t, t.addDepot(30, 20, 'road').depot!)).toMatchObject({ x: 30, y: 20, dx: -1, dy: 0, over: true });
    const d = t.addDepot(20, 20, 'road').depot!;
    const p = shedPlace(m, t, d)!;
    expect(p).toMatchObject({ x: 20, y: 20, dx: 0, dy: 1, over: false });
    expect(p.v).toBeLessThan(20.2); // behind the road, its door to the viewer
    m.building.set(m.idx(20, 19), 3); // built up behind: it goes to the other side
    expect(shedPlace(m, t, d)).toMatchObject({ dx: 0, dy: -1, len: p.len });
    m.building.set(m.idx(20, 21), 3); // on both sides: a short one that fits in its own tile
    const small = shedPlace(m, t, d)!;
    expect(small.len).toBeLessThan(p.len);
    expect(small.v - small.len / 2).toBeGreaterThanOrEqual(20);
  });
});
