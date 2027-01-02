import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import type { ServerMsg, VehDelta } from '../src/shared/protocol';
import { MIN_TICKS } from '../src/shared/sim/network/service';
import { vehicleLateMin } from '../src/shared/sim/network/delays';
import type { Vehicle } from '../src/shared/sim/network/types';
import { execute } from './commands/index';
import { Replicator } from './replicate';
import { Accounts } from './accounts';

type Frame = Extract<ServerMsg, { type: 'frame' }>;

/** A road, two stops, a bus route and two buses of company 1, moving for a while */
const setup = () => {
  const size = 128;
  const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true });
  for (let i = 0; i < size * size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  sim.setOnline([1]);
  execute(sim, 1, { t: 'build', tool: 'road', a: { x: 90, y: 100 }, b: { x: 120, y: 100 } });
  const a = execute(sim, 1, { t: 'ensureStop', x: 92, y: 100, kind: 'road' });
  const b = execute(sim, 1, { t: 'ensureStop', x: 118, y: 100, kind: 'road' });
  const rt = execute(sim, 1, { t: 'routeCreate', stops: [a.id!, b.id!] });
  const dp = execute(sim, 1, { t: 'place', tool: 'depot', x: 95, y: 100 });
  for (let i = 0; i < 2; i++) execute(sim, 1, { t: 'buyVehicle', depotId: dp.id!, routeId: rt.id!, modelId: sim.transit.routes.get(rt.id!)!.modelId, cars: 1 });
  for (let i = 0; i < 20; i++) sim.advance(0.1, 1000);
  return sim;
};

describe('地図の遅延の表示(setDelayOverlay と VehDelta の dl)', () => {
  it('今の遅れは、前の停留所での遅れと、そのあと待った時間の合計(分)', () => {
    const v = { wr: [MIN_TICKS, 2 * MIN_TICKS, 0, 0] } as unknown as Vehicle;
    expect(vehicleLateMin(v)).toBe(3);
    v.lateBy = 4.5 * MIN_TICKS;
    expect(vehicleLateMin(v)).toBe(7);
    expect(vehicleLateMin({} as Vehicle)).toBe(0);
  });

  it('停留所に着くと、前の停留所での遅れは消える', () => {
    const sim = setup();
    const v = sim.transit.vehicles[0];
    const r = sim.transit.routes.get(v.routeId)!;
    v.lateBy = 10 * MIN_TICKS;
    sim.transit.delays.arrive(v, r.id, 0, r.orders[0].stopId);
    expect(v.lateBy).toBeUndefined();
  });

  it('入にした接続にだけ自社の車両の遅れが届き、同じ会社のほかの接続と観戦者には届かない。変わった分だけ送る', () => {
    const sim = setup();
    const repl = new Replicator(sim, new Accounts(join(mkdtempSync(join(tmpdir(), 'acc-')), 'accounts.json')));
    const inbox = new Map<string, Frame[]>();
    const make = (name: string, watcher = false) => {
      const box: Frame[] = [];
      inbox.set(name, box);
      const c = repl.newClient({ readyState: 1, send: (s: string) => (JSON.parse(s) as ServerMsg).type === 'frame' && box.push(JSON.parse(s)) } as never, 1, name);
      if (watcher) c.watcher = true;
      repl.setView(c, 80, 90, 130, 110);
      return c;
    };
    const on = make('on');
    const off = make('off');
    const watcher = make('w', true);
    on.delayOn = true;
    watcher.delayOn = true; // the server never sets it for a watcher; even so nothing goes out
    const v = sim.transit.vehicles[0];
    const other = sim.transit.vehicles[1];
    v.wr = [5 * MIN_TICKS, 0, 0, 0];
    other.wr = [0, 0, 0, 0];
    other.lateBy = undefined;
    const frame = () => {
      repl.frame([on, off, watcher]);
      const last = (n: string): VehDelta[] => inbox.get(n)!.at(-1)!.veh;
      return { on: last('on'), off: last('off'), w: last('w') };
    };
    const first = frame();
    expect(first.on.find((x) => x.id === v.id)!.dl).toBe(5);
    expect(first.on.find((x) => x.id === other.id)!.dl).toBe(0);
    for (const x of [...first.off, ...first.w]) expect(x.dl).toBeUndefined();
    // Nothing changed: the minutes are not sent again
    const again = frame();
    for (const x of again.on) expect(x.dl).toBeUndefined();
    // One more minute of waiting: only that vehicle's minutes go out
    v.wr[1] += MIN_TICKS;
    const next = frame();
    expect(next.on.find((x) => x.id === v.id)?.dl).toBe(6);
    expect(next.on.find((x) => x.id === other.id)?.dl).toBeUndefined();
    // Switched off, then on again: every vehicle in view gets its minutes again
    on.delayOn = false;
    for (const x of frame().on) expect(x.dl).toBeUndefined();
    on.delayOn = true;
    const back = frame();
    expect(back.on.find((x) => x.id === v.id)!.dl).toBe(6);
    expect(back.on.find((x) => x.id === other.id)!.dl).toBe(0);
  });
});
