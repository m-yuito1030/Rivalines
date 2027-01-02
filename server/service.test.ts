import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { DAY_TICKS, todOf } from '../src/shared/sim/network/transit';
import { dirBetween } from '../src/shared/sim/network/types';
import { connectRail } from '../src/shared/world/rails';
import { MIN_TICKS, clearInterval, nextTrip, trainsMeet, tripMinutes, vehiclesNeeded } from '../src/shared/sim/network/service';
import { RESIDENT_WEEKDAY } from '../src/shared/sim/network/types';
import { RUNNING_RATE, vehiclePrice } from '../src/shared/sim/economy/economy';
import { modelOf } from '../src/shared/data/models';
import type { ServicePlan } from '../src/shared/protocol';
import { execute } from './commands/index';
import { Accounts } from './accounts';
import { Replicator } from './replicate';

/** A straight line with a depot on a siding, and a route back and forth between two stops `len` tiles apart */
function setup(len: number, kind: 'road' | 'rail' = 'road') {
  const size = 512;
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
  sim.playerCompany(1).cash = 1e12;
  const ok = (r: { ok: boolean; msg?: string; id?: number }) => {
    expect(r.ok, r.msg).toBe(true);
    return r.id!;
  };
  for (let x = 60; x < 60 + len + 12; x += 20) ok(execute(sim, 1, { t: 'build', tool: kind, a: { x, y: 300 }, b: { x: Math.min(x + 20, 72 + len), y: 300 } }));
  const a = ok(execute(sim, 1, { t: 'ensureStop', x: 66, y: 300, kind }));
  const b = ok(execute(sim, 1, { t: 'ensureStop', x: 66 + len, y: 300, kind }));
  const depot = ok(execute(sim, 1, { t: 'place', tool: 'depot', x: 61, y: 300 }));
  const rid = ok(execute(sim, 1, { t: 'routeCreate', stops: [a, b] }));
  return { sim, rid, depot, r: sim.transit.routes.get(rid)! };
}

/** Run the transport for `days`, and return when vehicles left the first stop (minutes since the start of the run) */
function run(sim: Simulation, rid: number, days: number): { min: number; tod: number }[] {
  const out: { min: number; tod: number }[] = [];
  const was = new Map<number, string>();
  const t = sim.transit;
  const from = sim.tick;
  for (let k = 1; k <= DAY_TICKS * days; k++) {
    sim.tick = from + k;
    t.step(sim.tick);
    for (const v of t.vehicles) {
      if (v.routeId !== rid) continue;
      const now = `${v.state}${v.order}`;
      if (was.get(v.id) === 'load0' && now !== 'load0') out.push({ min: k / MIN_TICKS, tod: todOf(sim.tick) / MIN_TICKS });
      was.set(v.id, now);
    }
  }
  return out;
}

describe('simple timetable: the plan', () => {
  it('lists the departures of a day, past midnight too', () => {
    expect(tripMinutes({ interval: 30, first: 300, last: 360 })).toEqual([300, 330, 360]);
    expect(tripMinutes({ interval: 60, first: 1380, last: 1470 })).toEqual([1380, 1440]);
    expect(tripMinutes({ interval: 25, first: 0, last: null })).toHaveLength(57);
  });
  it('finds the next departure across midnight', () => {
    const s = { interval: 30, first: 300, last: 1470 }; // 5:00 to 0:30
    const at = (tod: number, day = 5) => Math.round((day * 1440 + tod) * MIN_TICKS - DAY_TICKS / 4);
    expect(nextTrip(s, at(301))).toBe(at(330));
    expect(nextTrip(s, at(1439))).toBe(at(1440));
    expect(nextTrip(s, at(1441))).toBe(at(1470));
    expect(nextTrip(s, at(1470))).toBe(at(300, 6));
  });
  it('needs one vehicle per interval that fits in a lap, and no more than there are departures', () => {
    const day = { first: 300, last: 1440 };
    expect(vehiclesNeeded({ interval: 30, ...day }, 72 * MIN_TICKS)).toBe(3);
    expect(vehiclesNeeded({ interval: 60, ...day }, 60 * MIN_TICKS)).toBe(1);
    expect(vehiclesNeeded({ interval: 10, first: 300, last: 310 }, 72 * MIN_TICKS)).toBe(2);
    expect(vehiclesNeeded({ interval: 720, first: 0, last: null }, 3 * DAY_TICKS)).toBe(6);
  });
  it('keeps the number of residents who travel in a day', () => {
    expect(RESIDENT_WEEKDAY).toHaveLength(24);
    expect(RESIDENT_WEEKDAY.reduce((a, b) => a + b, 0)).toBeCloseTo(24, 6);
  });
});

describe('simple timetable: running it', () => {
  for (const [len, interval] of [
    [20, 10],
    [60, 10],
    [90, 30],
    [120, 30],
    [180, 10],
  ])
    it(`buses leave every ${interval} minutes on a line of ${len} tiles, without falling behind`, () => {
      const { sim, rid, r } = setup(len);
      const res = execute(sim, 1, { t: 'routeService', routeId: rid, interval, first: 0, last: null });
      expect(res.ok, res.msg).toBe(true);
      const have = sim.transit.service.count(r);
      expect(have).toBe(r.svc!.need);
      const deps = run(sim, rid, 2).filter((d) => d.min > 1440);
      expect(Math.abs(deps.length - 1440 / interval)).toBeLessThanOrEqual(1); // one may fall just past the end
      for (let i = 1; i < deps.length; i++) expect(Math.abs(deps[i].min - deps[i - 1].min - interval)).toBeLessThan(2);
      expect(r.late / MIN_TICKS).toBeLessThan(2);
      // No vehicle was added. The measured lap may come out shorter than the first estimate, so one fewer may be needed (the spare rests)
      expect(sim.transit.service.count(r)).toBe(have);
      expect(r.svc!.need).toBeLessThanOrEqual(have);
    });

  it('runs from the first to the last departure, spends the night in the depot, and starts on time the next morning', () => {
    const { sim, rid, r } = setup(60);
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 20, first: 5 * 60, last: 24 * 60 + 20 });
    const n = r.svc!.need;
    const deps = run(sim, rid, 3).filter((d) => d.min > 1440);
    const night = deps.filter((d) => d.tod > 23 && d.tod < 298);
    expect(night).toEqual([]);
    const first = deps.filter((d) => d.tod >= 298 && d.tod < 302);
    expect(first).toHaveLength(2);
    expect(deps).toHaveLength(2 * tripMinutes(r.svc!).length);
    // In the middle of the night everything is in the depot
    while (Math.abs(todOf(sim.tick) - 3 * 60 * MIN_TICKS) > 1) sim.transit.step(++sim.tick);
    expect(sim.transit.vehicles.filter((v) => v.routeId === rid)).toHaveLength(0);
    expect(r.rest).toHaveLength(n);
  });

  it('tells each company which depot its own resting vehicles are in, also after that depot is removed', () => {
    const { sim, rid, depot, r } = setup(60);
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 20, first: 5 * 60, last: 24 * 60 });
    run(sim, rid, 1);
    while (Math.abs(todOf(sim.tick) - 3 * 60 * MIN_TICKS) > 1) sim.transit.step(++sim.tick);
    const n = r.rest!.length;
    expect(n).toBeGreaterThan(0);
    const repl = new Replicator(sim, new Accounts(join(mkdtempSync(join(tmpdir(), 'acc-')), 'accounts.json')));
    const seen = (id: number) => {
      const sent: { type: string; resting?: number[][] }[] = [];
      repl.misc([repl.newClient({ readyState: 1, send: (m: string) => sent.push(JSON.parse(m)) } as never, id, `p${id}`)]);
      return sent.find((m) => m.type === 'misc')!.resting;
    };
    expect(seen(1)).toEqual([[rid, depot, n]]);
    expect(seen(2)).toEqual([]);
    const other = execute(sim, 1, { t: 'place', tool: 'depot', x: 64, y: 300 }).id!;
    expect(other).toBeTruthy();
    execute(sim, 1, { t: 'tx', m: 'removeDepot', a: [depot] });
    expect(seen(1)).toEqual([[rid, other, n]]);
  });

  /** Step until a vehicle of the route sets off for (or waits to go to) the depot */
  const untilBack = (sim: Simulation, rid: number) => {
    for (let k = 0; k < DAY_TICKS * 2; k++) {
      sim.transit.step(++sim.tick);
      const v = sim.transit.vehicles.find((x) => x.routeId === rid && x.back !== undefined);
      if (v) return v;
    }
    throw new Error('no vehicle went back');
  };

  for (const kind of ['road', 'rail'] as const)
    it(`drives back to the depot after the last departure, empty (${kind}), also after a save on the way`, () => {
      const { sim, rid, depot, r } = setup(60, kind);
      execute(sim, 1, { t: 'routeService', routeId: rid, interval: 120, first: 6 * 60, last: 22 * 60 });
      const n = r.svc!.need;
      const v = untilBack(sim, rid);
      expect(v).toMatchObject({ back: depot, state: 'move', load: 0 });
      expect(sim.transit.service.count(r)).toBe(n); // still one of the route's vehicles
      expect(sim.transit.departures(r.orders[0].stopId, sim.tick).some((d) => d.vehicleId === v.id)).toBe(false);
      sim.transit.step(++sim.tick);
      sim.transit.restore(JSON.parse(JSON.stringify(sim.transit.save())));
      const at = () => sim.transit.vehicles.find((x) => x.id === v.id);
      let end = -1;
      for (let k = 0; k < 60 * MIN_TICKS && at(); k++) {
        end = at()!.path[at()!.pi];
        sim.transit.step(++sim.tick);
      }
      expect(at()).toBeUndefined();
      expect(Math.abs(sim.map.xOf(end) - 61)).toBeLessThanOrEqual(1); // it left the map at the depot
      const now = sim.transit.routes.get(rid)!;
      expect(now.rest!.some((x) => x.id === v.id && x.depot === depot)).toBe(true);
    });

  it('keeps a train at the platform while the way to the depot is taken, and puts it in the depot after a few minutes', () => {
    const { sim, rid, r } = setup(60, 'rail');
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 120, first: 6 * 60, last: 22 * 60 });
    run(sim, rid, 0.3);
    const tile = 62 + 300 * 512;
    sim.transit.reserved.set(tile, 9999); // another train
    const v = untilBack(sim, rid);
    expect(v.state).toBe('noroute');
    const from = sim.tick;
    while (sim.transit.vehicles.includes(v)) {
      expect(v.state).toBe('noroute');
      sim.transit.step(++sim.tick);
    }
    expect((sim.tick - from) / MIN_TICKS).toBeLessThan(7);
    expect(r.rest).toHaveLength(1);
    expect([...sim.transit.reserved.values()].filter((id) => id === v.id)).toEqual([]);
  });

  it('goes back into service when the depot is removed on the way and there is no other', () => {
    const { sim, rid, depot, r } = setup(60);
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 120, first: 6 * 60, last: 22 * 60 });
    const v = untilBack(sim, rid);
    execute(sim, 1, { t: 'tx', m: 'removeDepot', a: [depot] });
    for (let k = 0; k < 60 * MIN_TICKS; k++) sim.transit.step(++sim.tick);
    expect(v.back).toBeUndefined();
    expect(sim.transit.vehicles).toContain(v);
    expect(sim.transit.service.count(r)).toBe(r.svc!.need);
  });

  it('works for trains', () => {
    const { sim, rid, r } = setup(60, 'rail');
    const res = execute(sim, 1, { t: 'routeService', routeId: rid, interval: 120, first: 6 * 60, last: 22 * 60 });
    expect(res.ok, res.msg).toBe(true);
    expect(r.svc!.need).toBe(1);
    const deps = run(sim, rid, 2).filter((d) => d.min > 1440);
    expect(new Set(deps.map((d) => Math.round(d.tod / 10) * 10))).toEqual(new Set([6, 8, 10, 12, 14, 16, 18, 20, 22].map((h) => h * 60)));
    expect(sim.transit.reserved.size).toBeGreaterThan(0);
  });

  it('works for aircraft: they rest in the hangar at night and are back for the first departure', () => {
    const { sim } = setup(60);
    const place = (c: object) => {
      const r = execute(sim, 1, { t: 'place', ...c } as never);
      expect(r.ok, r.msg).toBe(true);
      return r.id!;
    };
    const a = place({ tool: 'airport', x: 40, y: 100, air: { size: 'M', axis: 'x' } });
    const b = place({ tool: 'airport', x: 200, y: 100, air: { size: 'M', axis: 'x' } });
    expect([...sim.transit.depots.values()].filter((d) => d.kind === 'air')).toHaveLength(2); // each airport comes with one hangar
    const rid = execute(sim, 1, { t: 'routeCreate', stops: [a, b] }).id!;
    const r = sim.transit.routes.get(rid)!;
    const res = execute(sim, 1, { t: 'routeService', routeId: rid, interval: 180, first: 6 * 60, last: 21 * 60 });
    expect(res.ok, res.msg).toBe(true);
    const deps = run(sim, rid, 3).filter((d) => d.min > 1440);
    expect(deps).toHaveLength(2 * tripMinutes(r.svc!).length);
    expect(deps.every((d) => d.tod > 358 && d.tod < 21 * 60 + 5)).toBe(true);
    while (Math.abs(todOf(sim.tick) - 3 * 60 * MIN_TICKS) > 1) sim.transit.step(++sim.tick);
    expect(sim.transit.vehicles.filter((v) => v.routeId === rid)).toHaveLength(0);
  });

  it('a longer interval sends the spare vehicles to the depot, and a shorter one uses them again', () => {
    const { sim, rid, r } = setup(120);
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 10, first: 0, last: null });
    const all = r.svc!.need;
    run(sim, rid, 0.5);
    const cash = sim.playerCompany(1).cash;
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 30, first: 0, last: null });
    run(sim, rid, 0.75); // past the end of the day, where the number needed is worked out again, and one more lap
    expect(sim.transit.vehicles.filter((v) => v.routeId === rid).length).toBeLessThanOrEqual(r.svc!.need);
    expect(sim.transit.service.count(r)).toBe(all);
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 10, first: 0, last: null });
    expect(sim.playerCompany(1).cash).toBeGreaterThanOrEqual(cash);
    expect(sim.transit.service.count(r)).toBe(all);
  });

  it('knows when trains cannot pass each other on a single track, and which interval avoids it', () => {
    const { sim, rid, r } = setup(60, 'rail');
    const plan = execute(sim, 1, { t: 'servicePlan', routeId: rid }).data as ServicePlan;
    const way = () => false;
    const lap = Math.ceil(plan.lap / MIN_TICKS);
    const s = { interval: Math.ceil(lap / 2), first: 300, last: 1440 };
    expect(trainsMeet(s, plan, vehiclesNeeded(s, plan.lap), r.orders, way, plan.line)).toBe(true);
    expect(clearInterval(s, plan, r.orders, way, plan.line)).toBe(lap);
    // It does happen: both trains end up at a platform, each in the way of the other
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: s.interval, first: 0, last: null });
    run(sim, rid, 0.5);
    expect(sim.transit.vehicles.filter((v) => v.routeId === rid && v.state === 'noroute').length).toBeGreaterThan(1);
    expect(r.late).toBeGreaterThan(60 * MIN_TICKS);
    // With the longer interval the spare train leaves, and the other one runs again
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: lap, first: 0, last: null });
    expect(run(sim, rid, 0.5).length).toBeGreaterThan(5);
    expect(r.rest).toHaveLength(1);
  });

  it('does not warn on a double track, or on buses', () => {
    const { sim, rid } = setup(60);
    expect((execute(sim, 1, { t: 'servicePlan', routeId: rid }).data as ServicePlan).line).toBeUndefined();
    const o = { axis: 1 as const, len: 3, tracks: 2, design: 0 };
    const ok = (c: object) => {
      const x = execute(sim, 1, c as never);
      expect(x.ok, x.msg).toBe(true);
      return x.id!;
    };
    const a = ok({ t: 'place', tool: 'station', opts: o, x: 70, y: 340 });
    const b = ok({ t: 'place', tool: 'station', opts: o, x: 110, y: 340 });
    const [sa, sb] = [sim.transit.stops.get(a)!.station!, sim.transit.stops.get(b)!.station!];
    for (const dy of [0, 1])
      for (let x = sa.x0; x < sb.x0 + 2; x += 20) ok({ t: 'build', tool: 'rail', a: { x, y: sa.y0 + dy }, b: { x: Math.min(x + 20, sb.x0 + 2), y: sa.y0 + dy } });
    const [i, k] = [sim.map.idx(sa.x0 + 15, sa.y0), sim.map.idx(sa.x0 + 16, sa.y0 + 1)];
    expect(connectRail(sim.map, sa.x0 + 15, sa.y0, dirBetween(i, k, 512))).toBe(true);
    const line = ok({ t: 'routeCreate', stops: [a, b] });
    expect((execute(sim, 1, { t: 'servicePlan', routeId: line }).data as ServicePlan).line?.opposed).toEqual([]);
  });

  /** Two stations with two tracks each, 1 tile apart, both tracks laid, and a depot on the first one, joined to the second by a square corner or a diagonal */
  function twoTracks(join: 'square' | 'diagonal', crossover = false) {
    const { sim } = setup(60);
    const ok = (c: object) => {
      const x = execute(sim, 1, c as never);
      expect(x.ok, x.msg).toBe(true);
      return x.id!;
    };
    const o = { axis: 1 as const, len: 3, tracks: 2, design: 0 };
    const a = ok({ t: 'place', tool: 'station', opts: o, x: 90, y: 340 });
    const b = ok({ t: 'place', tool: 'station', opts: o, x: 130, y: 340 });
    const [sa, sb] = [sim.transit.stops.get(a)!.station!, sim.transit.stops.get(b)!.station!];
    const y = sa.y0;
    const lay = (x: number, y: number, d: number) => expect(connectRail(sim.map, x, y, d)).toBe(true);
    for (const dy of [0, 1]) for (let x = sa.x0 - (dy ? 2 : 12); x < sb.x0 + 3; x++) lay(x, y + dy, dirBetween(sim.map.idx(x, y), sim.map.idx(x + 1, y), 512));
    const [p, q] = [sim.map.idx(sa.x0 - 2, y + 1), sim.map.idx(sa.x0 - (join === 'square' ? 2 : 3), y)];
    lay(sa.x0 - 2, y + 1, dirBetween(p, q, 512));
    // Halfway, a diagonal from one track to the other
    if (crossover) lay(sa.x0 + 15, y, dirBetween(sim.map.idx(sa.x0 + 15, y), sim.map.idx(sa.x0 + 16, y + 1), 512));
    sim.transit.touchNetwork(sa.x0, y);
    ok({ t: 'place', tool: 'depot', kind: 'rail', x: sa.x0 - 8, y });
    const rid = ok({ t: 'routeCreate', stops: [a, b] });
    const plan = execute(sim, 1, { t: 'servicePlan', routeId: rid }).data as ServicePlan;
    return { sim, rid, r: sim.transit.routes.get(rid)!, plan, a, b };
  }

  it('does not count platforms that trains cannot get to: a second track joined by a square corner', () => {
    const { plan, a, b } = twoTracks('square');
    expect([a, b]).toContain(plan.line?.cut);
    expect(plan.line!.one).toHaveLength(2);
  });

  it('warns about two tracks with no way across between the stations: two trains can face each other on one of them', () => {
    const { plan } = twoTracks('diagonal');
    expect(plan.line?.opposed).toEqual([[0, 1]]);
    expect(plan.line?.cut).toBeUndefined();
  });

  it('runs two trains on two tracks with a diagonal between them', () => {
    const { sim, rid, r, plan } = twoTracks('diagonal', true);
    expect(plan.line).toEqual({ opposed: [], one: [], most: 2 });
    const interval = Math.ceil(plan.lap / MIN_TICKS / 2) + 1;
    expect(execute(sim, 1, { t: 'routeService', routeId: rid, interval, first: 0, last: null }).ok).toBe(true);
    expect(r.svc!.need).toBe(2);
    const deps = run(sim, rid, 2).filter((d) => d.min > 1440);
    expect(Math.abs(deps.length - Math.floor(1440 / interval))).toBeLessThanOrEqual(1);
    expect(sim.transit.vehicles.filter((v) => v.stuck > 20)).toEqual([]);
  });

  it('warns when there are too many trains for the platforms: with one for each of them none can move', () => {
    const { sim, rid, r, plan } = twoTracks('diagonal', true);
    const interval = Math.floor(plan.lap / MIN_TICKS / 3.2);
    expect(execute(sim, 1, { t: 'routeService', routeId: rid, interval, first: 0, last: null }).ok).toBe(true);
    const s = r.svc!;
    expect(s.need).toBe(4);
    const way = () => false;
    expect(trainsMeet(s, s, 4, r.orders, way, plan.line)).toBe(true);
    expect(vehiclesNeeded({ ...s, interval: clearInterval(s, s, r.orders, way, plan.line)! }, s.lap)).toBe(2);
    run(sim, rid, 1);
    expect(run(sim, rid, 0.5)).toEqual([]);
  });

  it('changing a stop keeps the timetable and works out the times again', () => {
    const { sim, rid, r } = setup(60);
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 30, first: 0, last: null });
    const lap = r.svc!.lap;
    expect(execute(sim, 1, { t: 'orderSet', routeId: rid, index: 1, patch: { dwell: 600 } }).ok).toBe(true);
    expect(r.svc!.lap).toBeGreaterThan(lap);
    expect(execute(sim, 1, { t: 'orderSet', routeId: rid, index: 1, patch: { departTod: 5 } }).ok).toBe(false);
    expect(execute(sim, 1, { t: 'orderSet', routeId: rid, index: 1, patch: { kind: 'timed' } }).ok).toBe(false);
  });

  it('goes back to the old timetable with all its vehicles', () => {
    const { sim, rid, r } = setup(60);
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 20, first: 300, last: 1200 });
    const n = r.svc!.need;
    execute(sim, 1, { t: 'tx', m: 'autoTimetable', a: [rid, 0] });
    expect(r.svc).toBeUndefined();
    run(sim, rid, 0.5);
    expect(sim.transit.vehicles.filter((v) => v.routeId === rid)).toHaveLength(n);
    expect(r.rest ?? []).toHaveLength(0);
  });

  it('buys all the vehicles or changes nothing', () => {
    const { sim, rid, r } = setup(120);
    const co = sim.playerCompany(1);
    const price = vehiclePrice(modelOf(r.modelId), 1);
    co.cash = price * 1.5;
    const plan = execute(sim, 1, { t: 'servicePlan', routeId: rid }).data as ServicePlan;
    expect(plan).toMatchObject({ have: 0, stock: 0, price });
    expect(execute(sim, 1, { t: 'routeService', routeId: rid, interval: 10, first: 0, last: null }).ok).toBe(false);
    expect(co.cash).toBe(price * 1.5);
    expect(r.svc).toBeUndefined();
    for (const bad of [
      { interval: 0, first: 0, last: null },
      { interval: 1.5, first: 0, last: null },
      { interval: 10, first: 1440, last: null },
      { interval: 10, first: 300, last: 200 },
      { interval: 10, first: 300, last: 1740 },
    ])
      expect(execute(sim, 1, { t: 'routeService', routeId: rid, ...bad }).ok).toBe(false);
    expect(execute(sim, 2, { t: 'routeService', routeId: rid, interval: 60, first: 0, last: null }).ok).toBe(false);
    expect(execute(sim, 2, { t: 'servicePlan', routeId: rid }).ok).toBe(false);
  });

  it('halves the running cost for the time in the depot', () => {
    const { sim, r, rid } = setup(60);
    const co = sim.playerCompany(1);
    const price = vehiclePrice(modelOf(r.modelId), 1);
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 720, first: 0, last: 0 });
    expect(r.rest).toHaveLength(1);
    r.rest![0].rested = DAY_TICKS;
    const pay: number[] = [];
    const real = co.pay.bind(co);
    co.pay = (cat, n) => {
      if (cat === 'running') pay.push(n);
      real(cat, n);
    };
    co.endOfDay(1, sim.map, sim.transit, 50, [], 1);
    expect(pay[0]).toBe(Math.round(price * RUNNING_RATE * 0.5 * co.costMul * co.govRunMul));
  });

  it('survives a save and a load', () => {
    const { sim, rid, r } = setup(60);
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 20, first: 300, last: 1200 });
    run(sim, rid, 0.3);
    const n = sim.transit.service.count(r);
    const saved = JSON.parse(JSON.stringify(sim.transit.save()));
    sim.transit.restore(saved);
    const back = sim.transit.routes.get(rid)!;
    expect(sim.transit.service.count(back)).toBe(n);
    const deps = run(sim, rid, 2).filter((d) => d.min > 1440);
    expect(deps).toHaveLength(tripMinutes(back.svc!).length);
  });
});

describe('detailed timetable: running it', () => {
  it('runs every departure of the list at its time, and stays longer where it is told to', () => {
    const { sim, rid, r } = setup(60);
    const trips = [{ dep: 300 }, { dep: 420, hold: { 1: 12 } }, { dep: 430 }, { dep: 445 }, { dep: 1000 }];
    const res = execute(sim, 1, { t: 'routeTrips', routeId: rid, trips, bands: [[300, 1001, 60]] });
    expect(res.ok, res.msg).toBe(true);
    expect(r.svc).toMatchObject({ first: 300, last: 1000, trips, bands: [[300, 1001, 60]] });
    run(sim, rid, 1);
    const stays: number[] = [];
    const t = sim.transit;
    const was = new Map<number, number>();
    const from = sim.tick;
    const deps: number[] = [];
    for (let k = 1; k <= DAY_TICKS; k++) {
      sim.tick = from + k;
      t.step(sim.tick);
      for (const v of t.vehicles) {
        const here = v.state === 'load' ? v.order : -1;
        const since = was.get(v.id);
        if (here === 1 && since === undefined) was.set(v.id, k);
        if (here !== 1 && since !== undefined) {
          stays.push((k - since) / MIN_TICKS);
          was.delete(v.id);
        }
        if (v.trip !== undefined && !deps.includes(v.trip)) deps.push(v.trip);
      }
    }
    expect(deps.map((d) => Math.round(todOf(d) / MIN_TICKS)).sort((a, b) => a - b)).toEqual([300, 420, 430, 445, 1000]);
    // Two of the stops are the far end of the lap: only one departure stays 12 minutes longer
    const usual = Math.min(...stays);
    expect(stays).toHaveLength(5);
    expect(stays.filter((x) => x > usual + 10)).toHaveLength(1);
    expect(r.late).toBeLessThan(2 * MIN_TICKS);
  });

  it('shows the later time of a longer stay on the departure board', () => {
    const { sim, rid, r } = setup(60);
    execute(sim, 1, { t: 'routeTrips', routeId: rid, trips: [{ dep: 600, hold: { 1: 15 } }, { dep: 605 }] });
    const at = Math.round((600 * MIN_TICKS - DAY_TICKS / 4 + DAY_TICKS) % DAY_TICKS);
    const etas = sim.transit.schedule.timetable(r.orders[1].stopId, at, 2)[0].etas;
    expect(etas[0]).toBeCloseTo(5 * MIN_TICKS + r.svc!.at[1], -1);
    expect(etas[1]).toBeCloseTo(15 * MIN_TICKS + r.svc!.at[1], -1);
  });

  it('never spends more than the player was shown', () => {
    const { sim, rid, r } = setup(60);
    const co = sim.playerCompany(1);
    const p = execute(sim, 1, { t: 'servicePlan', routeId: rid }).data as ServicePlan;
    const trips = [{ dep: 300 }, { dep: 305 }];
    const need = vehiclesNeeded({ trips, interval: 5, first: 300, last: 305 }, p.lap);
    const cash = co.cash;
    for (const cost of [(need - 1) * p.price, NaN]) {
      expect(execute(sim, 1, { t: 'routeTrips', routeId: rid, trips, cost }).ok).toBe(false);
      expect(execute(sim, 1, { t: 'routeService', routeId: rid, interval: 5, first: 300, last: 305, cost }).ok).toBe(false);
    }
    expect([co.cash, r.svc, sim.transit.service.count(r)]).toEqual([cash, undefined, 0]);
    expect(execute(sim, 1, { t: 'routeTrips', routeId: rid, trips, cost: need * p.price }).ok).toBe(true);
    expect(co.cash).toBe(cash - need * p.price);
  });

  it('leaves the time a train waits for a free track out of the travel time', () => {
    const { sim, rid, r } = setup(60, 'rail');
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 240, first: 0, last: null });
    run(sim, rid, 1);
    const [was, need] = [[...r.legMeasured!], r.svc!.need];
    // Something stands on the track for an hour
    const t = sim.transit;
    while (t.vehicles[0]?.state !== 'load') t.step(++sim.tick);
    const v = t.vehicles[0];
    const node = t.map.idx(90, 300);
    t.reserved.set(node, 999999);
    const from = sim.tick;
    while (sim.tick < Math.max(from, v.until) + 60 * MIN_TICKS) t.step(++sim.tick);
    expect(v.state).toBe('noroute');
    t.reserved.delete(node);
    run(sim, rid, 1);
    r.legMeasured!.forEach((l, i) => expect(Math.abs(l - was[i])).toBeLessThan(2 * MIN_TICKS));
    expect(r.svc!.need).toBe(need);
  });

  it('counts the trains of other routes on the same line, and those that run through stations twice', () => {
    const { sim, rid, r } = setup(60, 'rail');
    const cmd = (c: Parameters<typeof execute>[2]) => {
      const res = execute(sim, 1, c);
      expect(res.ok, res.msg).toBe(true);
      return res.id!;
    };
    const o = { axis: 1 as const, len: 3, tracks: 2, design: 0 };
    const [A, B, C, D] = [108, 122, 138, 154].map((x) => cmd({ t: 'place', tool: 'station', opts: o, x, y: 400 }));
    const rail = (x0: number, y0: number, x1: number, y1: number) => cmd({ t: 'build', tool: 'rail', a: { x: x0, y: y0 }, b: { x: x1, y: y1 } });
    for (const [u, v, y] of [
      [100, 120, 400],
      [120, 140, 400],
      [140, 158, 400],
      [108, 128, 401],
      [128, 148, 401],
      [148, 158, 401],
    ])
      rail(u, y, v, y);
    for (const x of [114, 130, 146]) {
      rail(x, 400, x + 1, 401);
      rail(x + 4, 400, x + 3, 401);
    }
    cmd({ t: 'place', tool: 'depot', kind: 'rail', x: 103, y: 400 });
    const local = cmd({ t: 'routeCreate', stops: [A, B, C, D, C, B] });
    const fast = cmd({ t: 'routeCreate', stops: [A, D] });
    const most = (id: number) => (execute(sim, 1, { t: 'servicePlan', routeId: id }).data as ServicePlan).line!.most;
    expect(most(local)).toBe(4);
    cmd({ t: 'routeService', routeId: fast, interval: 90, first: 425, last: 1320 });
    expect([most(local), most(fast)]).toEqual([2, 2]);
    cmd({ t: 'routeService', routeId: local, interval: 40, first: 300, last: 1440 });
    const t = sim.transit;
    expect([t.routes.get(local)!.svc!.need, most(fast)]).toEqual([2, 1]);
    // As many as it allows: they run all day without standing still for long
    let worst = 0;
    for (let k = 0; k < DAY_TICKS; k++) {
      t.step(++sim.tick);
      for (const v of t.vehicles) worst = Math.max(worst, v.stuck);
    }
    expect(worst).toBeLessThan(30 * MIN_TICKS);
    cmd({ t: 'routeService', routeId: local, interval: 20, first: 300, last: 1440 });
    expect(most(fast)).toBe(0);
    // A route somewhere else does not matter
    expect(r.id).toBe(rid);
  });

  it('refuses broken lists, keeps only known fields, and goes back to the simple timetable', () => {
    const { sim, rid, r } = setup(60);
    for (const trips of [[], [{ dep: -1 }], [{ dep: 5 }, { dep: 5 }], [{ dep: 5, hold: { 9: 1 } }], [null], 'x', [{ dep: 1, hold: null }]])
      expect(execute(sim, 1, { t: 'routeTrips', routeId: rid, trips: trips as never }).ok).toBe(false);
    expect(r.svc).toBeUndefined();
    expect(execute(sim, 1, { t: 'routeTrips', routeId: rid, trips: [{ dep: 300, junk: 'x' } as never], bands: 'x' as never }).ok).toBe(true);
    expect(r.svc!.trips).toEqual([{ dep: 300 }]);
    expect(r.svc!.bands).toBeUndefined();
    execute(sim, 1, { t: 'routeService', routeId: rid, interval: 30, first: 0, last: null });
    expect(r.svc!.trips).toBeUndefined();
  });

  it('a copy shifted in time leaves later, and a reversed one drops the longer stays', () => {
    const { sim, rid } = setup(60);
    execute(sim, 1, { t: 'routeTrips', routeId: rid, trips: [{ dep: 300, hold: { 1: 5 } }, { dep: 400 }] });
    const a = sim.transit.cloneRoute(rid, false, 30 * MIN_TICKS)!;
    expect(a.svc).toMatchObject({ first: 330, last: 430, trips: [{ dep: 330, hold: { 1: 5 } }, { dep: 430 }] });
    expect(sim.transit.cloneRoute(rid, true, 0)!.svc!.trips).toEqual([{ dep: 300 }, { dep: 400 }]);
  });
});
