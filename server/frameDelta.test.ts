import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { Mirror } from '../src/client/connection/mirror';
import { FULL_VEH_EVERY, type ServerMsg } from '../src/shared/protocol';
import { execute } from './commands/index';
import { Replicator } from './replicate';
import { Accounts } from './accounts';

const blank = (size: number) => {
  const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true });
  for (let i = 0; i < size * size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  return { map, sim };
};

/** 道路・停留所2つ・路線・基地・バス2台(自社=プレイヤー1) */
const setup = () => {
  const { sim } = blank(128);
  sim.setOnline([1]);
  execute(sim, 1, { t: 'build', tool: 'road', a: { x: 90, y: 100 }, b: { x: 120, y: 100 } });
  const a = execute(sim, 1, { t: 'ensureStop', x: 92, y: 100, kind: 'road' });
  const b = execute(sim, 1, { t: 'ensureStop', x: 118, y: 100, kind: 'road' });
  const rt = execute(sim, 1, { t: 'routeCreate', stops: [a.id!, b.id!] });
  const dp = execute(sim, 1, { t: 'place', tool: 'depot', x: 95, y: 100 });
  for (let i = 0; i < 2; i++) execute(sim, 1, { t: 'buyVehicle', depotId: dp.id!, routeId: rt.id!, modelId: sim.transit.routes.get(rt.id!)!.modelId, cars: 1 });
  return { sim, a: a.id!, b: b.id! };
};

describe('車両の通信は、変わった項目だけを送る', () => {
  it('2回目以降は小さく、画面側の車両の状態はサーバーと同じ。全項目は一定のコマごとに送り直される', () => {
    const { sim, a, b } = setup();
    const sent: ServerMsg[] = [];
    const repl = new Replicator(sim, new Accounts('/tmp/none-' + Math.random() + '.json'));
    const client = repl.newClient({ readyState: 1, send: (s: string) => sent.push(JSON.parse(s)) } as never, 1, 'p1');
    repl.setView(client, 80, 90, 130, 110);
    const cmap = new GameMap(128, 1, new Uint8Array(128 * 128).fill(SEA_LEVEL + 20));
    const csim = new Simulation(cmap, undefined, { multi: true });
    const mirror = new Mirror(cmap, csim);
    let frames = 0;
    let firstBytes = 0;
    let laterBytes = 0;
    let laterCount = 0;
    let fullFrames = 0;
    let compared = 0;
    for (let i = 0; i < 1500; i++) {
      if (i % 20 === 0) {
        sim.transit.flow.addWaiting(sim.transit.stops.get(a)!, b, 15);
        sim.transit.flow.addWaiting(sim.transit.stops.get(b)!, a, 15);
      }
      sim.advance(0.1, 1000);
      repl.frame([client]);
      if (i % 5 === 0) repl.structure([client]);
      for (const m of sent.splice(0)) {
        mirror.apply(m);
        if (m.type !== 'frame' || !m.veh.length) continue;
        const bytes = JSON.stringify(m.veh).length;
        if (frames === 0) firstBytes = bytes;
        else if (m.veh.every((v) => Object.keys(v).length > 20)) fullFrames++;
        else {
          laterBytes += bytes;
          laterCount++;
        }
        frames++;
      }
      // 画面側が持っているサーバーの位置(pi, t)と、通行止めの目印(stuck > 20)は、サーバーと同じ
      for (const sv of sim.transit.vehicles) {
        const cv = csim.transit.mirrorVeh.get(sv.id);
        const sn = csim.transit.snaps.get(sv.id);
        if (!cv || !sn) continue;
        expect(sn.cur.pi).toBe(sv.pi);
        expect(sn.cur.t).toBeCloseTo(sv.t, 9);
        expect(cv.stuck > 20).toBe(sv.stuck > 20);
        expect(cv.state).toBe(sv.state);
        expect(cv.routeId).toBe(sv.routeId);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(1000);
    expect(laterCount).toBeGreaterThan(100);
    // 差分のコマは、最初の(全項目の)コマの、半分より小さい
    expect(laterBytes / laterCount).toBeLessThan(firstBytes * 0.5);
    // 全項目のコマは、FULL_VEH_EVERY コマごとに来る(1500/150 = 10回ほど)
    expect(fullFrames).toBeGreaterThanOrEqual(Math.floor(1500 / FULL_VEH_EVERY) - 1);
  });
});
