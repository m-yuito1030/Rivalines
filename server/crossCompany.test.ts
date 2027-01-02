import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { execute } from './commands/index';
import { TX_METHODS, type Cmd } from '../src/shared/protocol';

/**
 * Cross-company audit: company A builds one of everything; company B then tries every command against A's things (ids and tiles).
 * Nothing of A's may change. (B may of course act on empty land; every attack here points at A's own tiles or ids.)
 */
const world = () => {
  const map = new GameMap(256, 1, new Uint8Array(256 * 256).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true });
  for (let i = 0; i < map.size * map.size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  sim.setOnline([1, 2]);
  sim.playerCompany(1).cash = 10_000_000_000;
  sim.playerCompany(2).cash = 10_000_000_000;
  return sim;
};

const A = 1;
const B = 2;

/** The tiles that belong to A (A's roads and rails, the airport, the facility, stops and depots): taken once, before any attack */
function ownTiles(sim: Simulation): number[] {
  const m = sim.map;
  const t = sim.transit;
  const set = new Set<number>();
  for (let i = 0; i < m.size * m.size; i++) if (m.infraOwner.get(i) === A || m.air.get(i)) set.add(i);
  for (const f of m.facilities) if (f.playerId === A) for (let y = f.y0; y < f.y0 + f.h; y++) for (let x = f.x0; x < f.x0 + f.w; x++) set.add(m.idx(x, y));
  for (const s of t.stops.values()) if (s.owner === A) set.add(m.idx(s.x, s.y));
  for (const d of t.depots.values()) if (d.owner === A) set.add(m.idx(d.x, d.y));
  return [...set];
}

/** Everything of A's that B must not be able to touch, as one string */
function fingerprint(sim: Simulation, tiles: number[]): string {
  const m = sim.map;
  const t = sim.transit;
  const mine = {
    // The layers other than road/rail, only on A's own tiles (B may change empty land around them). The subway is a separate underground layer: anyone may dig under a street
    tiles: tiles.map((i) => [m.air.get(i), m.span.get(i), m.building.get(i), m.height[i], m.infraOwner.get(i)].join(',')),
    stops: [...t.stops.values()].filter((s) => s.owner === A).map((s) => ({ id: s.id, x: s.x, y: s.y, name: s.name, kind: s.kind, allow: [...(s.allow ?? [])] })),
    depots: [...t.depots.values()].filter((d) => d.owner === A).map((d) => ({ id: d.id, x: d.x, y: d.y, name: d.name })),
    routes: [...t.routes.values()].filter((r) => r.owner === A).map((r) => ({ id: r.id, name: r.name, orders: r.orders, modelId: r.modelId, fareMul: r.fareMul })),
    vehicles: t.vehicles.filter((v) => t.routes.get(v.routeId)?.owner === A).map((v) => ({ id: v.id, route: v.routeId, order: v.order })),
    facilities: m.facilities.filter((f) => f.playerId === A).map((f) => ({ ...f })),
    company: JSON.stringify(sim.playerCompany(A).toJSON()),
  };
  return JSON.stringify(mine);
}

interface Mine {
  stopA: number;
  stopB: number;
  rail: number[];
  route: number;
  depot: number;
  vehicle: number;
  facility: number;
  airportStop: number;
  railStop?: number;
  tiles: { x: number; y: number }[];
}

function buildA(sim: Simulation): Mine {
  const ok = (r: { ok: boolean; id?: number; msg?: string }, what: string) => {
    expect(r.ok, `${what}: ${r.msg}`).toBe(true);
    return r;
  };
  ok(execute(sim, A, { t: 'build', tool: 'road', a: { x: 90, y: 100 }, b: { x: 120, y: 100 } }), 'road');
  const a = ok(execute(sim, A, { t: 'ensureStop', x: 92, y: 100, kind: 'road' }), 'stopA');
  const b = ok(execute(sim, A, { t: 'ensureStop', x: 118, y: 100, kind: 'road' }), 'stopB');
  const rt = ok(execute(sim, A, { t: 'routeCreate', stops: [a.id!, b.id!] }), 'route');
  const dp = ok(execute(sim, A, { t: 'place', tool: 'depot', x: 95, y: 100 }), 'depot');
  ok(execute(sim, A, { t: 'buyVehicle', depotId: dp.id!, routeId: rt.id!, modelId: sim.transit.routes.get(rt.id!)!.modelId, cars: 1 }), 'vehicle');
  const vehicle = sim.transit.vehicles[0].id;
  // Rail with signals and a waypoint
  ok(execute(sim, A, { t: 'build', tool: 'rail', a: { x: 90, y: 130 }, b: { x: 130, y: 130 } }), 'rail');
  execute(sim, A, { t: 'place', tool: 'signal', x: 100, y: 130 });
  execute(sim, A, { t: 'place', tool: 'waypoint', x: 110, y: 130 });
  const st = execute(sim, A, { t: 'place', tool: 'station', x: 120, y: 130, opts: { tracks: 1, len: 4, design: 0, axis: 1 } as never });
  // An airport and a facility
  const ap = ok(execute(sim, A, { t: 'place', tool: 'airport', x: 30, y: 30, air: { size: 'S', axis: 'x', design: 0 } }), 'airport');
  const fac = ok(execute(sim, A, { t: 'place', tool: 'hotel', x: 60, y: 60 }), 'facility');
  void fac;
  const facility = sim.map.facilities.find((f) => f.playerId === A)!;
  expect(facility, 'A has a facility').toBeDefined();
  const tiles = [
    { x: 100, y: 100 },
    { x: 92, y: 100 },
    { x: 95, y: 100 },
    { x: 100, y: 130 },
    { x: 110, y: 130 },
    { x: 122, y: 130 },
    { x: 30, y: 30 },
    { x: 34, y: 31 },
    { x: 60, y: 60 },
    { x: facility.x0, y: facility.y0 },
  ];
  return { stopA: a.id!, stopB: b.id!, rail: [], route: rt.id!, depot: dp.id!, vehicle, facility: facility.id, airportStop: ap.id!, railStop: st.ok ? st.id : undefined, tiles };
}

/** A's road and rail connections (bits). Another company may add a crossing or a junction onto them (shared infrastructure with tolls), but never remove any */
function links(sim: Simulation, tiles: number[]): number[][] {
  return tiles.map((i) => [sim.map.road.get(i), sim.map.rail.get(i)]);
}
const onlyAdded = (before: number[][], after: number[][]): boolean => before.every((b, k) => (after[k][0] & b[0]) === b[0] && (after[k][1] & b[1]) === b[1]);

/** Every attack: a command by B that points at A's ids or tiles */
function attacks(my: Mine): Cmd[] {
  const out: Cmd[] = [];
  const rect = (x: number, y: number, r = 3) => ({ a: { x: x - r, y: y - r }, b: { x: x + r, y: y + r } });
  for (const p of my.tiles) {
    const { a, b } = rect(p.x, p.y);
    for (const tool of ['bulldoze', 'raise', 'lower', 'level', 'road', 'oneway', 'twoway', 'rail', 'railauto', 'roadspan', 'railspan', 'subwaydel', 'portal'] as const)
      out.push({ t: 'build', tool, a, b });
    out.push({
      t: 'bulldoze',
      ...rect(p.x, p.y),
      kinds: { road: true, rail: true, signal: true, stop: true, depot: true, waypoint: true, span: true, building: true, airport: true, subway: true } as never,
    });
    out.push({ t: 'bulldoze', ...rect(p.x, p.y), kinds: { stop: true, depot: true, subway: true } as never, under: true });
    for (const tool of ['depot', 'waypoint', 'signal', 'station', 'stop', 'airport', 'hotel', 'stadium', 'park'] as const)
      out.push({ t: 'place', tool, x: p.x, y: p.y, opts: { tracks: 2, len: 4, design: 0, axis: 1 } as never, air: { size: 'M', axis: 'x' }, fac: { design: 0, size: 'S' } });
    out.push({ t: 'signalLine', a, b, interval: 3 });
    for (const kind of ['road', 'rail', 'air'] as const) out.push({ t: 'ensureStop', x: p.x, y: p.y, kind });
  }
  const ids = [my.stopA, my.stopB, my.depot, my.vehicle, my.route, my.facility, my.airportStop, my.railStop ?? 0];
  out.push({ t: 'routeCreate', stops: [my.stopA, my.stopB] }, { t: 'routeCreate', stops: [my.stopA, my.airportStop] });
  for (const id of ids)
    for (const m of TX_METHODS)
      for (const a of [[id], [id, 0], [id, 0, 1], [id, 0, -1], [id, id], [my.route, id], [my.route, 0, id], [my.route, id, 0]]) out.push({ t: 'tx', m, a } as Cmd);
  for (const route of [my.route]) {
    out.push({ t: 'routeSet', routeId: route, patch: { name: 'x', fareMul: 3, cars: 2, period: 5, modelId: 'bus-s' } });
    out.push({ t: 'orderSet', routeId: route, index: 0, patch: { dwell: 99 } } as never);
    out.push({ t: 'routeClone', routeId: route, reverse: true, shiftMin: 5 });
    out.push({ t: 'routeRank', routeId: route, rank: 2, copy: false });
    out.push({ t: 'routeRank', routeId: route, rank: 2, copy: true });
    out.push({ t: 'orderShift', routeId: route, from: 0, delta: 5 });
    out.push({ t: 'routeService', routeId: route, interval: 10, first: 0, last: null });
    out.push({ t: 'routeTrips', routeId: route, trips: [{ dep: 300 }] });
    out.push({ t: 'routeReplace', routeId: route });
  }
  for (const kind of ['stop', 'depot', 'facility'] as const) for (const id of ids) out.push({ t: 'rename', kind, id, name: 'owned' });
  for (const depotId of [my.depot, undefined, 0]) out.push({ t: 'buyVehicle', depotId, routeId: my.route, modelId: 'bus-s', cars: 1 });
  out.push({ t: 'vehOffset', id: my.vehicle, offset: 500 });
  for (const who of [A, B, 0]) {
    out.push({ t: 'stopAllow', stopId: my.stopA, who, allow: true }, { t: 'stopAllow', stopId: my.stopA, who, allow: false });
    out.push({ t: 'companyAllow', who, allow: true });
  }
  for (const kind of ['news', 'sns', 'tv'] as const) out.push({ t: 'ad', facilityId: my.facility, kind });
  out.push(
    { t: 'facPrice', facilityId: my.facility, level: 0 },
    { t: 'facUpgrade', facilityId: my.facility },
    { t: 'facRenovate', facilityId: my.facility },
    { t: 'facRedesign', facilityId: my.facility, design: 3 },
  );
  out.push({ t: 'develop', stopId: my.stopA });
  for (const op of ['acquire', 'sell'] as const) out.push({ t: 'fin', op, id: my.facility });
  // Removed in v3, but an old screen may still send them
  for (const id of [1, 2, 3]) out.push({ t: 'fin', op: 'rival-sell' as never, id }, { t: 'fin', op: 'rival-buy' as never, id });
  return out;
}

describe('他社を操作できないことの総当たり', () => {
  it('B が、A の物(ID・タイル)に向けてあらゆる命令を送っても、A の持ち物は何も変わらない(命令ごとに、新しい世界でやり直して判定する)', () => {
    const changed: string[] = [];
    const first = world();
    const count = attacks(buildA(first)).length;
    for (let k = 0; k < count; k++) {
      const sim = world();
      const my = buildA(sim);
      const own = ownTiles(sim);
      const before = fingerprint(sim, own);
      const linksBefore = links(sim, own);
      const cmd = attacks(my)[k];
      let res;
      try {
        res = execute(sim, B, cmd);
      } catch (e) {
        changed.push(`EXCEPTION ${JSON.stringify(cmd).slice(0, 160)} ${(e as Error).message}`);
        continue;
      }
      if (fingerprint(sim, own) !== before || !onlyAdded(linksBefore, links(sim, own)))
        changed.push(`${res.ok ? 'OK ' : 'NG '}${JSON.stringify(cmd).slice(0, 170)} -> ${res.msg ?? ''}`);
    }
    console.log('attacks', count, 'changed', changed.length);
    for (const c of changed.slice(0, 60)) console.log('CHANGED', c);
    expect(changed).toEqual([]);
  }, 300_000);
});
