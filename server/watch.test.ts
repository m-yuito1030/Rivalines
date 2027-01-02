import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import type { ServerMsg } from '../src/shared/protocol';
import { execute } from './commands/index';
import { Accounts } from './accounts';
import { Replicator } from './replicate';
import { AHEAD_MS, SHOT_MS } from '../src/shared/watch';
import { WatchHub } from './watch';

const world = () => {
  const map = new GameMap(128, 1, new Uint8Array(128 * 128).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true });
  for (let i = 0; i < map.size * map.size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  return sim;
};

/** A road, two stops, a route, a depot and one bus for company `who`. Returns the vehicle's id */
const busFor = (sim: Simulation, who: number) => {
  sim.setOnline([who]);
  execute(sim, who, { t: 'build', tool: 'road', a: { x: 90, y: 100 }, b: { x: 120, y: 100 } });
  const a = execute(sim, who, { t: 'ensureStop', x: 92, y: 100, kind: 'road' });
  const b = execute(sim, who, { t: 'ensureStop', x: 118, y: 100, kind: 'road' });
  const rt = execute(sim, who, { t: 'routeCreate', stops: [a.id!, b.id!] });
  const dp = execute(sim, who, { t: 'place', tool: 'depot', x: 95, y: 100 });
  execute(sim, who, { t: 'buyVehicle', depotId: dp.id!, routeId: rt.id!, modelId: sim.transit.routes.get(rt.id!)!.modelId, cars: 1 });
  return sim.transit.vehicles[0].id;
};

/** A stand-in for a browser connection */
const socket = () => {
  const got: ServerMsg[] = [];
  const on: Record<string, ((d?: unknown) => void)[]> = {};
  let closed = 0;
  const ws = {
    readyState: 1,
    send: (d: string) => got.push(JSON.parse(d) as ServerMsg),
    close: (code: number) => (closed = code),
    terminate: () => {},
    on: (ev: string, fn: (d?: unknown) => void) => (on[ev] ??= []).push(fn),
  };
  return {
    ws: ws as unknown as WebSocket,
    got,
    say: (m: unknown) => on.message?.forEach((f) => f(JSON.stringify(m))),
    leave: () => on.close?.forEach((f) => f()),
    get closed() {
      return closed;
    },
  };
};

const hubOf = (sim: Simulation, max = 5, now = () => 0) => {
  const accounts = new Accounts(join(mkdtempSync(join(tmpdir(), 'acc-')), 'accounts.json'));
  const repl = new Replicator(sim, accounts);
  return { repl, hub: new WatchHub(sim, accounts, repl, max, now, () => 0) };
};
const lastWatch = (got: ServerMsg[]) => got.filter((m) => m.type === 'watch').at(-1) as Extract<ServerMsg, { type: 'watch' }>;

describe('観戦(ログインなし)', () => {
  it('走っている車両を追いかける', () => {
    const sim = world();
    const bus = busFor(sim, 1);
    const { hub } = hubOf(sim);
    const s = socket();
    hub.add(s.ws, { size: 128, seed: 1 }, 'test', 1);
    expect(s.got[0].type).toBe('watchinit');
    expect(lastWatch(s.got).shot).toMatchObject({ vehicle: bus, company: 1 });
  });

  it('車両がなければ、街を映す。時間がたつと撮り直す', () => {
    const sim = world();
    let t = 0;
    const { hub } = hubOf(sim, 5, () => t);
    expect(hub.shotFor(null).vehicle).toBeNull();
    const bus = busFor(sim, 1);
    t = SHOT_MS + 1;
    expect(hub.shotFor(null).vehicle).toBe(bus);
  });

  it('次に映す場所を先に決め、その地図を先に送る。切り替わると、そこを映す', () => {
    const sim = world();
    busFor(sim, 1);
    let t = 0;
    const { hub, repl } = hubOf(sim, 5, () => t);
    const s = socket();
    hub.add(s.ws, { size: 128, seed: 1 }, 'test', 0);
    expect(lastWatch(s.got).next).toBeNull();
    t = SHOT_MS - AHEAD_MS;
    hub.aim();
    hub.report();
    const { next } = lastWatch(s.got);
    expect(next).not.toBeNull();
    expect(hub.clients()[0].ahead).toBeDefined();
    repl.frame(hub.clients());
    t = SHOT_MS;
    hub.aim();
    hub.report();
    expect(lastWatch(s.got).shot).toMatchObject(next!);
    expect(lastWatch(s.got).next).toBeNull();
    expect(hub.clients()[0].ahead).toBeUndefined();
  });

  it('車両を3台映したら、大きな街を1回映す。会社を選んだ人には街を挟まない', () => {
    const sim = world();
    const bus = busFor(sim, 1);
    sim.map.towns.push({ id: 1, name: '大原', x: 40, y: 40, pop: 5000, houses: 0, roads: [], nextGrowth: 1e9, pax: 0 });
    let t = 0;
    const { hub } = hubOf(sim, 5, () => t);
    const seen = (pick: number | null) => Array.from({ length: 5 }, () => ((t += SHOT_MS + 1), hub.shotFor(pick).town));
    expect(seen(null)).toEqual([null, null, null, '大原', null]);
    expect(hub.shotFor(null)).toMatchObject({ vehicle: bus });
    expect(seen(1)).toEqual([null, null, null, null, null]);
  });

  it('建物の多い所を走る車両を選ぶ', () => {
    const sim = world();
    const bus = busFor(sim, 1);
    const v = sim.transit.vehicles[0];
    const field = { ...v, id: bus + 1, path: Float64Array.from({ length: 40 }, (_, i) => sim.map.idx(20 + i, 20)), pi: 0, t: 0 };
    const city = { ...v, id: bus + 2, path: Float64Array.from({ length: 40 }, (_, i) => sim.map.idx(20 + i, 70)), pi: 0, t: 0 };
    for (let x = 10; x < 70; x++) for (let y = 62; y < 79; y++) if (y !== 70) sim.map.building.set(sim.map.idx(x, y), 1);
    sim.transit.vehicles.splice(0, 1, field, city);
    expect(hubOf(sim).hub.shotFor(null).vehicle).toBe(city.id);
  });

  it('お金や乗客数は送らず、世界も変えない', () => {
    const sim = world();
    busFor(sim, 1);
    const r = [...sim.transit.routes.values()][0];
    Object.assign(r, { income: 123456, profit: 6543, carried: 99, toll: 7 });
    const { hub, repl } = hubOf(sim);
    const s = socket();
    hub.add(s.ws, { size: 128, seed: 1 }, 'test', 0);
    const towns = sim.map.towns.length;
    const players = sim.players.size;
    hub.aim();
    repl.frame(hub.clients());
    repl.structure(hub.clients());
    const sent = JSON.stringify(s.got);
    for (const secret of ['123456', '6543', '"company":{', '"type":"misc"', '"type":"chat']) expect(sent).not.toContain(secret);
    expect(s.got.some((m) => m.type === 'struct')).toBe(true);
    expect(sim.map.towns.length).toBe(towns);
    expect(sim.players.size).toBe(players);
  });

  it('配信の画面(?stream=1)だけを数え、切れたら数えなくなる', () => {
    const sim = world();
    const { hub } = hubOf(sim);
    const a = socket();
    const b = socket();
    hub.add(a.ws, { size: 128, seed: 1 }, 'test', 0, true);
    hub.add(b.ws, { size: 128, seed: 1 }, 'test', 0);
    expect(hub.count).toBe(2);
    expect(hub.streamers).toBe(1);
    a.leave();
    expect(hub.streamers).toBe(0);
  });

  it('操作は受け付けない。選べるのは追いかける会社だけ', () => {
    const sim = world();
    busFor(sim, 1);
    const { hub } = hubOf(sim);
    const s = socket();
    hub.add(s.ws, { size: 128, seed: 1 }, 'test', 0);
    const routes = sim.transit.routes.size;
    s.say({ type: 'cmd', req: 1, cmd: { t: 'build', tool: 'road', a: { x: 1, y: 1 }, b: { x: 9, y: 1 } } });
    s.say({ type: 'view', x0: 0, y0: 0, x1: 127, y1: 127 });
    s.say({ type: 'pick', company: 999 });
    expect(sim.transit.routes.size).toBe(routes);
    expect(sim.map.road.get(sim.map.idx(5, 1))).toBe(0);
    expect(lastWatch(s.got).pick).toBeNull();
    s.say({ type: 'pick', company: 1 });
    expect(lastWatch(s.got).pick).toBe(1);
  });

  it('人数の上限を超えた接続は断り、抜けると空く', () => {
    const { hub } = hubOf(world(), 1);
    const a = socket();
    const b = socket();
    hub.add(a.ws, { size: 128, seed: 1 }, 'test', 0);
    hub.add(b.ws, { size: 128, seed: 1 }, 'test', 0);
    expect(b.closed).toBe(4003);
    a.leave();
    expect(hub.count).toBe(0);
  });
});
