import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { execute } from './commands/index';
import { assetValue } from '../src/shared/sim/economy/economy';
import { centerCost, trackCost } from '../src/shared/world/vehicleCenter';

/** The fix of construction costs counted twice in net worth (E-staff-money.md 2, 13): depots, vehicle centers, tracks and facilities are only valued */
function world() {
  const map = new GameMap(128, 1, new Uint8Array(128 * 128).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true });
  for (let i = 0; i < map.size * map.size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  sim.setOnline([1]);
  return sim;
}
const nw = (sim: Simulation) => sim.playerCompany(1).netWorth(assetValue(sim.map, sim.transit, 1));

describe('建設費の二重計上の直し', () => {
  it('鉄道の車両基地(15万円): 純資産は −75,000円、infra は増えない', () => {
    const sim = world();
    sim.map.rail.set(sim.map.idx(95, 100), 5);
    const before = nw(sim);
    const r = execute(sim, 1, { t: 'place', tool: 'depot', x: 95, y: 100, kind: 'rail' });
    expect(r.ok).toBe(true);
    expect(sim.playerCompany(1).infra).toBe(0);
    expect(nw(sim) - before).toBe(-75_000);
  });

  it('国策の倍率 1.2: 車両基地で現金は 180,000円減り、infra は増えない', () => {
    const sim = world();
    const co = sim.playerCompany(1);
    co.buildMul = 1.2;
    sim.map.rail.set(sim.map.idx(95, 100), 5);
    const cash = co.cash;
    expect(execute(sim, 1, { t: 'place', tool: 'depot', x: 95, y: 100, kind: 'rail' }).ok).toBe(true);
    expect(cash - co.cash).toBe(180_000);
    expect(co.infra).toBe(0);
  });

  it('車両センター(8両×2番線、地上): 純資産は −220,000円。番線を1本足すと −60,000円', () => {
    const sim = world();
    const shape = { rot: 0, tracks: 2, cars: 8 };
    expect(centerCost(shape, false)).toBe(440_000);
    const before = nw(sim);
    const r = execute(sim, 1, { t: 'buildCenter', x: 64, y: 64, shape });
    expect(r.ok).toBe(true);
    expect(sim.playerCompany(1).infra).toBe(0);
    expect(nw(sim) - before).toBe(-220_000);
    const mid = nw(sim);
    expect(trackCost(8, false)).toBe(120_000);
    expect(execute(sim, 1, { t: 'centerTracks', depotId: r.id!, delta: 1 }).ok).toBe(true);
    expect(sim.playerCompany(1).infra).toBe(0);
    expect(nw(sim) - mid).toBe(-60_000);
  });

  it('スタジアム(600万円): 純資産は −2,220,000円、infra は増えない', () => {
    const sim = world();
    const before = nw(sim);
    const r = execute(sim, 1, { t: 'place', tool: 'stadium', x: 60, y: 60 });
    expect(r.ok).toBe(true);
    const f = sim.map.facilities[0];
    expect(sim.playerCompany(1).total.build).toBe(6_000_000);
    expect(f.playerId).toBe(1);
    expect(sim.playerCompany(1).infra).toBe(0);
    expect(nw(sim) - before).toBe(-2_220_000);
  });
});
