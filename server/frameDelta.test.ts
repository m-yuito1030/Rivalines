import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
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
    const repl = new Replicator(sim, new Accounts(join(mkdtempSync(join(tmpdir(), 'acc-')), 'accounts.json')));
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

  for (const under of [false, true])
    it(`${under ? '地下鉄' : '地上の電車'}は、画面でなめらかに動く(途中で飛んだり戻ったりしない)`, () => {
      const { sim } = blank(128);
      sim.setOnline([1]);
      sim.playerCompany(1).cash = 1e12;
      const run = (c: Parameters<typeof execute>[2]) => {
        const r = execute(sim, 1, c);
        expect(r.ok, r.msg).toBe(true);
        return r.id!;
      };
      const [a, b] = [
        { x: 60, y: 100 },
        { x: 110, y: 100 },
      ];
      run(under ? { t: 'build', tool: 'subway', a, b, z: [2, 2] } : { t: 'build', tool: 'rail', a, b });
      const station = (x: number) => run(under ? { t: 'place', tool: 'substation', x, y: 100 } : { t: 'ensureStop', x, y: 100, kind: 'rail' });
      const routeId = run({ t: 'routeCreate', stops: [station(72), station(104)] });
      const depotId = run({ t: 'place', tool: 'depot', x: 62, y: 100, kind: 'rail' });
      run({ t: 'buyVehicle', depotId, routeId, modelId: 'sw11', cars: 4 });

      let clock = 1000;
      const time = vi.spyOn(performance, 'now').mockImplementation(() => clock);
      const sent: ServerMsg[] = [];
      const repl = new Replicator(sim, new Accounts(join(mkdtempSync(join(tmpdir(), 'acc-')), 'accounts.json')));
      const client = repl.newClient({ readyState: 1, send: (s: string) => sent.push(JSON.parse(s)) } as never, 1, 'p1');
      repl.setView(client, 50, 90, 120, 110);
      const cmap = new GameMap(128, 1, new Uint8Array(128 * 128).fill(SEA_LEVEL + 20));
      const csim = new Simulation(cmap, undefined, { multi: true });
      const mirror = new Mirror(cmap, csim);
      let last: { x: number; dir: number } | undefined;
      let moved = 0;
      let turns = 0;
      for (let i = 0; i < 1200; i++) {
        clock += 100;
        sim.advance(0.1, 1000);
        repl.frame([client]);
        if (i % 5 === 0) repl.structure([client]);
        for (const m of sent.splice(0)) mirror.apply(m);
        for (let k = 0; k < 5; k++) {
          csim.transit.smoothMirror(clock + k * 20);
          const v = csim.transit.vehicles[0];
          if (!v) continue;
          const x = csim.transit.trainPoints(v)[0][0];
          const dir = Math.sign(v.trail[0] - v.trail[1]);
          // A train that turns round has its head at the other end: compare only while it runs the same way
          if (last && last.dir === dir) {
            const step = (x - last.x) * dir;
            expect(step).toBeGreaterThan(-0.01);
            expect(step).toBeLessThan(0.3);
            moved += step;
          } else if (last) turns++;
          last = { x, dir };
        }
      }
      time.mockRestore();
      expect(turns).toBeGreaterThan(1);
      expect(moved).toBeGreaterThan(60);
    });
});
