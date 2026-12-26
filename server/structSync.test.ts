import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { Transit } from '../src/shared/sim/network/transit';
import type { ServerMsg } from '../src/shared/protocol';
import { execute } from './commands/index';
import { StructSync } from './structSync';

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
  sim.setOnline([1, 2]);
  return sim;
};

/** A client's side: a mirror fed with messages */
const screen = (map: GameMap) => {
  const t = new Transit(map);
  return {
    t,
    apply(msg: string | null) {
      if (!msg) return;
      const m = JSON.parse(msg) as ServerMsg;
      if (m.type === 'struct') t.mirrorStruct(m as never);
      else if (m.type === 'structd') t.mirrorStructDelta(m);
      else throw new Error(m.type);
    },
    /** Everything it holds, in order */
    seen: () => ({
      nextId: t.idCounter,
      routes: [...t.routes.values()],
      stops: [...t.stops.values()],
      stopAt: [...t.stopAt].sort((a, b) => a[0] - b[0]),
      depots: [...t.depots.values()],
      depotAt: [...t.depotAt].sort((a, b) => a[0] - b[0]),
      signals: [...t.signals],
      grants: [...t.grants],
    }),
  };
};

const line = (sim: Simulation, who: number, y: number) => {
  execute(sim, who, { t: 'build', tool: 'road', a: { x: 60, y }, b: { x: 90, y } });
  const a = execute(sim, who, { t: 'ensureStop', x: 62, y, kind: 'road' }).id!;
  const b = execute(sim, who, { t: 'ensureStop', x: 88, y, kind: 'road' }).id!;
  const route = execute(sim, who, { t: 'routeCreate', stops: [a, b] }).id!;
  const depot = execute(sim, who, { t: 'place', tool: 'depot', x: 65, y }).id;
  return { a, b, route, depot };
};

describe('StructSync', () => {
  it('a screen that gets only the changes ends up the same as one that gets everything each time', () => {
    const sim = world();
    const sync = new StructSync();
    const [byDiff, byFull] = [screen(sim.map), screen(sim.map)];
    const [watchDiff, watchFull] = [screen(sim.map), screen(sim.map)];
    let have = -1;
    let diffs = 0;
    const send = () => {
      if (have === sim.transit.version) return;
      sync.update(sim.transit);
      const msg = sync.messageFor(have);
      if (msg?.startsWith('{"type":"structd"')) diffs++;
      byDiff.apply(msg);
      byFull.apply(sync.messageFor(-1));
      watchDiff.apply(sync.messageFor(have, true));
      watchFull.apply(sync.messageFor(-1, true));
      have = sim.transit.version;
      expect(byDiff.seen()).toEqual(byFull.seen());
      expect(watchDiff.seen()).toEqual({ ...watchFull.seen(), nextId: watchDiff.seen().nextId });
    };
    send();
    const l1 = line(sim, 1, 40);
    send();
    const l2 = line(sim, 2, 50);
    send();
    const steps: (() => unknown)[] = [
      () => execute(sim, 1, { t: 'buyVehicle', routeId: l1.route, modelId: 'bus-s', cars: 1 }),
      () => execute(sim, 1, { t: 'routeSet', routeId: l1.route, patch: { name: 'renamed', fareMul: 1.2 } }),
      () => execute(sim, 1, { t: 'rename', kind: 'stop', id: l1.a, name: 'a new name' }),
      () => execute(sim, 1, { t: 'orderSet', routeId: l1.route, index: 0, patch: { kind: 'timed', departTod: 600 } }),
      () => execute(sim, 1, { t: 'orderSet', routeId: l1.route, index: 0, patch: { kind: 'dwell' } }), // `legs` goes away again
      () => sim.transit.grants.set(1, new Set([2])) && sim.transit.version++,
      () => sim.transit.signals.set(5, 3) && sim.transit.version++,
      () => execute(sim, 2, { t: 'buyVehicle', routeId: l2.route, modelId: 'bus-s', cars: 1 }),
      () => line(sim, 2, 60),
      () => sim.transit.signals.delete(5) && sim.transit.version++,
      () => sim.transit.removeRoute(l1.route),
      () => sim.transit.removeStop(l1.a),
      () => sim.transit.removeDepot(l1.depot!),
    ];
    for (const s of steps) {
      s();
      for (let i = 0; i < 300; i++) sim.step();
      send();
    }
    expect(diffs).toBeGreaterThan(8);
    expect(byDiff.t.routes.has(l1.route)).toBe(false);
    expect(byDiff.t.stops.has(l1.a)).toBe(false);
    expect(byDiff.t.depots.has(l1.depot!)).toBe(false);
  });

  it('sends one small message for a renamed route, and nothing to watchers for a fare change', () => {
    const sim = world();
    const sync = new StructSync();
    const l = line(sim, 1, 40);
    line(sim, 2, 50);
    sync.update(sim.transit);
    const have = sim.transit.version;
    sim.transit.routes.get(l.route)!.name = 'x';
    sim.transit.version++;
    sync.update(sim.transit);
    expect(JSON.parse(sync.messageFor(have)!)).toEqual({ type: 'structd', routes: { up: [[{ id: l.route, name: 'x' }]], del: [] } });
    const v2 = sim.transit.version;
    sim.transit.routes.get(l.route)!.fareMul = 1.7;
    sim.transit.version++;
    sync.update(sim.transit);
    expect(sync.messageFor(v2)).toContain('1.7');
    expect(sync.messageFor(v2, true)).toBeNull();
    expect(sync.messageFor(-1, true)).not.toContain('fareMul');
    // Two versions behind: everything
    expect(JSON.parse(sync.messageFor(have)!).type).toBe('struct');
  });
});
