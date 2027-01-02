import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { Simulation } from '../src/shared/sim/simulation';
import { FREIGHT_MODELS } from '../src/shared/data/models';
import { execute } from './commands/index';

const world = () => {
  const map = new GameMap(128, 1, new Uint8Array(128 * 128).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true, industry: true });
  for (let i = 0; i < map.size * map.size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  sim.setOnline([1]);
  sim.playerCompany(1).cash = 1e12;
  return sim;
};

describe('サーバーの命令: 駅だけの貨物の路線(G-4)', () => {
  it('地上の駅だけで貨物の路線を作れ、貨物列車を選べる。乗客の電車は選べない', () => {
    const sim = world();
    const t = sim.transit;
    execute(sim, 1, { t: 'build', tool: 'rail', a: { x: 20, y: 60 }, b: { x: 100, y: 60 } });
    const st = { axis: 1 as const, len: 3, tracks: 1, design: 0 };
    const stops = [30, 90].map((x) => t.addStation(x, 60, st).stop!.id);
    const res = execute(sim, 1, { t: 'routeCreate', stops, freight: true });
    expect(res.ok).toBe(true);
    const r = t.routes.get(res.id!)!;
    expect(r.freight).toBe(true);
    expect(r.mode).toBe('rail');
    const train = FREIGHT_MODELS.find((m) => m.mode === 'rail' && m.id !== r.modelId)!;
    expect(execute(sim, 1, { t: 'routeSet', routeId: r.id, patch: { modelId: train.id } }).ok).toBe(true);
    expect(execute(sim, 1, { t: 'routeSet', routeId: r.id, patch: { modelId: 'mirai8000' } }).ok).toBe(false);
  });
  it('地下鉄の駅や、バス停と駅を混ぜた貨物の路線は作れない', () => {
    const sim = world();
    const t = sim.transit;
    execute(sim, 1, { t: 'build', tool: 'rail', a: { x: 20, y: 60 }, b: { x: 100, y: 60 } });
    execute(sim, 1, { t: 'build', tool: 'road', a: { x: 20, y: 80 }, b: { x: 100, y: 80 } });
    const st = { axis: 1 as const, len: 3, tracks: 1, design: 0 };
    const [a, b] = [30, 90].map((x) => t.addStation(x, 60, st).stop!);
    const bus = execute(sim, 1, { t: 'ensureStop', x: 40, y: 80, kind: 'road' });
    expect(execute(sim, 1, { t: 'routeCreate', stops: [a.id, bus.id!], freight: true }).ok).toBe(false);
    b.under = true;
    const res = execute(sim, 1, { t: 'routeCreate', stops: [a.id, b.id], freight: true });
    expect(res.ok).toBe(false);
    expect(t.routes.size).toBe(0);
  });
});
