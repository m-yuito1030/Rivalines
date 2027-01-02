import type { DelayReason } from '../../protocol/events';
import { type VehicleModel, clampCars, freightMismatch, modelOf } from '../../data/models';
import { type Band, type LineLimits, type Setting, MARGIN, MIN_TICKS, holdUntil, moveHolds, nextTrip, orderKey, planLap, runsTight, tripAt, vehiclesNeeded } from './service';
import { DAY_TICKS } from './types';
import type { Depot, RestVehicle, Route, StockVehicle, Stop, Vehicle } from './types';
import type { Transit } from './transit';

/** A vehicle that would wait longer than this at the first stop goes to the depot instead, so it does not block the stop */
const REST_AFTER = 60 * MIN_TICKS;
/** A train that finds no free track for this long, on a route that has more vehicles than it needs, is taken to the depot */
const STRANDED_AFTER = 5 * MIN_TICKS;
/** A train that finds the way to the depot taken waits this long at the platform, and is then put in the depot at once */
const BACK_WAIT = 5 * MIN_TICKS;
/** How often resting vehicles are looked at (ticks) */
export const REST_EVERY = 10;

/** Runs the simple timetables: gives each vehicle its departure, keeps the ones without work in the depot, and sends them out in time */
export class ServiceOps {
  /** Routes with a stranded train at the last look */
  private standing = new Set<number>();

  constructor(private readonly t: Transit) {}

  firstOrder(r: Route): number {
    return this.t.isWay(r, 0) ? this.t.realAfter(r, 0) : 0;
  }

  /** One lap of a route as it is now. null if a leg has no path */
  measure(r: Route, margin = true): { at: number[]; lap: number } | null {
    const legs: number[] = [];
    for (let i = 0; i < r.orders.length; i++) {
      if (this.t.isWay(r, i)) {
        legs.push(0);
        continue;
      }
      const known = r.legMeasured?.[i];
      const l = known ?? this.t.schedule.legTicks(r, i);
      if (l === null) return null;
      legs.push(margin ? l * (known === undefined ? MARGIN.estimated : MARGIN.measured) : l);
    }
    return planLap(r.orders, legs, (i) => this.t.isWay(r, i));
  }

  /** Where trains of the route cannot pass each other. undefined if they always can */
  limits(r: Route): LineLimits | undefined {
    if (r.mode !== 'rail') return undefined;
    const real = r.orders.map((_, i) => i).filter((i) => !this.t.isWay(r, i));
    const n = r.orders.length;
    const stops = real.map((i) => this.t.stops.get(r.orders[i].stopId));
    if (stops.some((s) => !s)) return undefined;
    const vias = real.map((i, k) => {
      const out: number[] = [];
      for (let g = (i + 1) % n; g !== real[(k + 1) % real.length]; g = (g + 1) % n) out.push(this.t.nodeOf(this.t.stops.get(r.orders[g].stopId)!));
      return out;
    });
    // The platforms trains get to, starting from the depot: a track that is joined on only by a square corner is of no use to them
    const docks = stops.map((s) => [...new Set(this.t.docks(s!).map((d) => d.a))]);
    const reach = docks.map(() => new Set<number>());
    const d = this.depotFor(r);
    const exit = d && this.t.exitOf(d);
    for (const a of docks[0]) if (!exit || this.t.planner.railOnward(exit.via ?? -1, exit.tile, a)) reach[0].add(a);
    for (let turn = 0; turn < 2; turn++)
      for (let k = 0; k < real.length; k++) {
        const to = (k + 1) % real.length;
        for (const b of docks[to]) if (!reach[to].has(b) && this.t.planner.railLegChoices([...reach[k]], vias[k], [b]).length) reach[to].add(b);
      }
    const cut = stops.find((_, k) => reach[k].size < docks[k].length);
    // For each leg and each choice of platforms (two at each end are enough to tell): the steps from tile to tile
    const some = reach.map((x) => [...x].slice(0, 2));
    const steps = real.map((_, k) => this.t.planner.railLegChoices(some[k], vias[k], some[(k + 1) % real.length]));
    const forward = steps.map((c) => c.map((p) => new Set(p.slice(1).map((x, q) => `${p[q]}>${x}`))));
    const against = (p: number[], other: Set<string>) => p.some((x, q) => q > 0 && other.has(`${x}>${p[q - 1]}`));
    // Two trains that stand at platforms and each need the track the other one stands on: neither can ever leave
    const ways = real.map((_, k) => new Map([...reach[k]].slice(0, 4).map((a) => [a, this.t.planner.railLegChoices([a], vias[k], [...reach[(k + 1) % real.length]].slice(0, 4))])));
    const shut = (paths: number[][], at: number) => paths.length > 0 && paths.every((p) => p.includes(at));
    const jam = (i: number, j: number) => [...ways[i]].some(([a, pa]) => [...ways[j]].some(([b, pb]) => a !== b && shut(pa, b) && shut(pb, a)));
    const opposed: [number, number][] = [];
    for (let i = 0; i < real.length; i++)
      for (let j = i + 1; j < real.length; j++)
        if ((steps[i].length && steps[j].length && steps[j].every((p) => forward[i].every((f) => against(p, f)))) || jam(i, j)) opposed.push([i, j]);
    const signals = steps.some((c) => c.some((p) => p.some((x) => this.t.signalMask(x))));
    const most = signals ? undefined : this.room(r, new Set(reach.flatMap((x) => [...x])));
    const one = real.map((_, k) => k).filter((k) => reach[(k + 1) % real.length].size < 2);
    return { opposed, one, ...(most === undefined ? {} : { most }), ...(cut ? { cut: cut.id } : {}) };
  }

  /**
   * How many trains of a route run well without signals: half of the platforms, less the trains of other routes on the same line.
   * A train that runs through stations has to wait until everything up to its next stop is free, so it takes the room of two.
   */
  private room(r: Route, docks: Set<number>): number {
    const real = (x: Route) => x.orders.filter((_, i) => !this.t.isWay(x, i)).map((o) => o.stopId);
    const own = real(r);
    const through = (a: number[], b: number[]) => {
      const next = new Set(b.flatMap((x, i) => [`${x},${b[(i + 1) % b.length]}`, `${b[(i + 1) % b.length]},${x}`]));
      return a.some((x, i) => b.includes(x) && b.includes(a[(i + 1) % a.length]) && !next.has(`${x},${a[(i + 1) % a.length]}`));
    };
    const all = new Set(docks);
    let taken = 0;
    let size = 1;
    for (const x of this.t.routes.values()) {
      if (x === r || x.mode !== 'rail') continue;
      const ids = real(x);
      if (new Set(ids.filter((id) => own.includes(id))).size < 2) continue;
      const n = x.svc?.need ?? this.count(x);
      if (!n) continue;
      for (const id of ids) {
        const s = this.t.stops.get(id);
        if (s && !own.includes(id)) for (const d of this.t.docks(s)) all.add(d.a);
      }
      taken += n * (through(ids, own) ? 2 : 1);
      if (through(own, ids)) size = 2;
    }
    return Math.max(0, Math.floor((Math.ceil(all.size / 2) - taken) / size));
  }

  /** The times and the number of vehicles for a setting, given the vehicles the route has */
  planFor(r: Route, s: Setting, have = this.count(r)): { at: number[]; lap: number; need: number } | null {
    const m = this.measure(r);
    const tight = m && this.measure(r, false);
    if (!tight) return null;
    const use = runsTight(s, m.lap, tight.lap, have) ? tight : m;
    return { ...use, need: vehiclesNeeded(s, use.lap) };
  }

  /** Put a route on a simple timetable. The vehicles in service go on running and take the next departures */
  set(r: Route, s: Setting & { bands?: Band[] }, tick: number): boolean {
    const m = this.planFor(r, s);
    if (!m) return false;
    for (const o of r.orders) if (o.kind === 'timed') o.kind = 'dwell';
    r.svc = {
      interval: s.interval,
      first: s.first,
      last: s.last,
      ...(s.trips ? { trips: s.trips, bands: s.bands } : {}),
      ...m,
      key: orderKey(r.orders),
      claimed: tick,
      woken: tick,
    };
    r.late = 0;
    for (const v of this.t.vehicles) {
      if (v.routeId !== r.id) continue;
      v.trip = undefined;
      v.offset = 0;
    }
    this.t.version++;
    return true;
  }

  /** Work the times out again (the orders changed, or a day has passed and the measured travel times are better known) */
  refresh(r: Route): void {
    const s = r.svc;
    if (!s) return;
    if (s.trips && s.key && s.key !== orderKey(r.orders))
      s.trips = moveHolds(
        s.trips,
        s.key.split(',').map((x) => parseInt(x)),
        r.orders.map((o) => o.stopId),
      );
    const m = this.planFor(r, s);
    s.key = orderKey(r.orders);
    if (!m) {
      if (s.at.length !== r.orders.length) s.at = r.orders.map(() => 0);
      return;
    }
    Object.assign(s, m);
  }

  /**
   * A vehicle on a simple timetable arrived at order v.order. Sets how long it stays.
   * Returns true if it went to the depot, or set off for it (the vehicle is no longer in service).
   */
  arrive(v: Vehicle, r: Route, tick: number, skipped: boolean, main: DelayReason | null = null): boolean {
    const s = r.svc!;
    if (s.key !== orderKey(r.orders)) this.refresh(r);
    const order = r.orders[v.order];
    const ready = tick + order.dwell;
    if (v.order === this.firstOrder(r)) {
      // Take the next departure nobody has. One that is long past is given up, so a delay does not carry over to the next lap
      let trip = nextTrip(s, Math.max(s.claimed, ready - DAY_TICKS / 2));
      for (let next = nextTrip(s, trip); trip <= ready - (next - trip) / 2; next = nextTrip(s, trip)) trip = next;
      const spare = this.working(r) > s.need;
      if ((spare || trip - tick > REST_AFTER) && this.goBack(v, r, tick, spare ? Infinity : trip - tick)) return true;
      s.claimed = trip;
      v.trip = trip;
      v.until = Math.max(ready, trip);
      this.noteLate(v, r, ready - trip, tick, main);
      return false;
    }
    // A conditional jump left the plan: just stop for the usual time until the next lap
    if (skipped) v.trip = undefined;
    v.until = ready;
    if (v.trip !== undefined) {
      const planned = v.trip + (s.at[v.order] ?? 0) + holdUntil(tripAt(s, v.trip), v.order);
      v.until = Math.max(ready, planned);
      this.noteLate(v, r, ready - planned, tick, main);
    }
    return false;
  }

  /** How late the vehicle is at its stop: the route's figure, and the stop's delay record (which tells the company of a big delay) */
  private noteLate(v: Vehicle, r: Route, late: number, tick: number, main: DelayReason | null): void {
    const l = Math.max(0, Math.min(late, r.svc!.interval * MIN_TICKS));
    r.late = r.late * 0.8 + l * 0.2;
    v.lateBy = late > 0 ? late : undefined;
    this.t.delays.late(r, v.order, late, tick, main);
  }

  /** The depot a route's vehicles rest in: the nearest of the company's that they can leave for the first stop from */
  depotFor(r: Route, prefer?: number): Depot | undefined {
    const stop = this.t.stops.get(r.orders[this.firstOrder(r)]?.stopId);
    if (!stop) return undefined;
    const ok = (d: Depot) => d.kind === r.mode && (!d.owner || !r.owner || d.owner === r.owner) && this.t.canLeave(d, stop);
    const kept = prefer === undefined ? undefined : this.t.depots.get(prefer);
    if (kept && ok(kept)) return kept;
    return [...this.t.depots.values()]
      .filter((d) => d.kind === r.mode)
      .sort((a, b) => Math.hypot(a.x - stop.x, a.y - stop.y) - Math.hypot(b.x - stop.x, b.y - stop.y))
      .find(ok);
  }

  /** Vehicles of a route in service: on the line, and not on their way back to the depot */
  private working(r: Route): number {
    return this.t.vehicles.reduce((n, v) => n + (v.routeId === r.id && v.back === undefined ? 1 : 0), 0);
  }

  /**
   * Send a vehicle at the first stop back to the depot, empty. `left` is how long until its next departure (ticks).
   * It is put there at once when it cannot drive: aircraft, no way for it to get there, or no time to come out again.
   */
  private goBack(v: Vehicle, r: Route, tick: number, left: number): boolean {
    const d = this.depotFor(r);
    const stop = this.t.stops.get(r.orders[v.order].stopId);
    if (!d || !stop || r.freight) return false;
    const path = v.mode === 'air' ? null : this.t.dispatch.pathBack(v, this.t.nodeOf(d));
    if (!path || left < BACK_WAIT + this.backTime(v, path) + this.lead(d, stop, modelOf(v.modelId))) return this.rest(v, r);
    this.letOff(v, stop);
    v.trip = undefined;
    v.back = d.id;
    v.backBy = tick + BACK_WAIT;
    v.state = 'noroute';
    this.t.dispatch.depart(v, r, tick, false);
    return true;
  }

  /** The longest a vehicle may take to drive back along a path: after that it is put in the depot, so that it can come out in time */
  backTime(v: Vehicle, path: Float64Array): number {
    return (path.length / v.speed) * 1.5 + 5 * MIN_TICKS;
  }

  /** A vehicle that was driving back is in the depot now (or could not get any further). If the depots are gone, it goes back into service */
  park(v: Vehicle, r: Route, tick: number): void {
    const depot = v.back;
    v.back = undefined;
    v.backBy = undefined;
    if (this.rest(v, r, undefined, depot)) return;
    this.t.dispatch.depart(v, r, tick, false);
  }

  /** Everyone gets off. Those who want to go on wait at the stop */
  private letOff(v: Vehicle, stop: Stop): void {
    const tbl = this.t.router.table(stop.id, this.t.version);
    for (const [to, n] of v.cargo) if (tbl.next.has(to)) this.t.flow.addWaiting(stop, to, n);
    v.cargo.clear();
    v.load = 0;
  }

  /** Take a vehicle that stands at a stop (the first one, unless given) off the line. Passengers who want to go on wait at the stop */
  private rest(v: Vehicle, r: Route, at = r.orders[v.order].stopId, depot?: number): boolean {
    const d = this.depotFor(r, depot);
    const stop = this.t.stops.get(at);
    if (!d || !stop || r.freight) return false;
    this.letOff(v, stop);
    (r.rest ??= []).push({ id: v.id, modelId: v.modelId, cars: v.cars, depot: d.id, rested: v.rested });
    this.t.dropVehicles((x) => x === v);
    return true;
  }

  /** Whether a model can work on a route from a depot (undefined: it can). The same conditions as buying a vehicle onto the route */
  private misfit(r: Route, d: Depot, m: VehicleModel): string | undefined {
    if (m.mode !== r.mode || d.kind !== r.mode) return '車両基地・路線・車種の種類が一致しません';
    const mixed = freightMismatch(m, r.freight);
    if (mixed) return mixed;
    if (m.mode === 'rail') return this.t.trackFits(m, r, d);
    if (m.mode === 'air')
      return this.t.aircraftFits(
        m,
        r.orders.map((o) => o.stopId),
      );
    return undefined;
  }

  /** The vehicle a new one on this route would be */
  newVehicle(r: Route): { model: VehicleModel; cars: number } {
    const model = modelOf(r.modelId);
    return { model, cars: model.mode === 'rail' ? clampCars(model, r.cars ?? model.defaultCars) : 1 };
  }

  /** Why no vehicle can be added to the route from a depot (undefined: it can) */
  cannotAdd(r: Route): string | undefined {
    const d = this.depotFor(r);
    if (!d) return '車両基地・車両センターから最初の停留所へ到達できません(出入口と停留所を、線路や道路でつないでください)';
    return this.misfit(r, d, this.newVehicle(r).model);
  }

  /** The company's parked vehicles that could work on this route (the route's own model first) */
  usableStock(r: Route): { d: Depot; sv: StockVehicle }[] {
    const stop = this.t.stops.get(r.orders[this.firstOrder(r)]?.stopId);
    if (!stop) return [];
    return [...this.t.depots.values()]
      .filter((d) => d.stock?.length && d.kind === r.mode && d.owner === r.owner && this.t.canLeave(d, stop))
      .flatMap((d) => d.stock!.filter((sv) => !this.misfit(r, d, modelOf(sv.modelId))).map((sv) => ({ d, sv })))
      .sort((a, b) => Number(b.sv.modelId === r.modelId) - Number(a.sv.modelId === r.modelId));
  }

  /** Vehicles of the route, on the line and in the depot */
  count(r: Route): number {
    return this.t.vehicles.reduce((n, v) => n + (v.routeId === r.id ? 1 : 0), 0) + (r.rest?.length ?? 0);
  }

  /** Give the route parked vehicles (up to n). They wait in their depot until a departure needs them */
  takeStock(r: Route, n: number): number {
    const picked = this.usableStock(r).slice(0, Math.max(0, n));
    for (const { d, sv } of picked) {
      d.stock = d.stock!.filter((x) => x !== sv);
      (r.rest ??= []).push({ id: sv.id, modelId: sv.modelId, cars: sv.cars, depot: d.id });
    }
    return picked.length;
  }

  /** Add a new vehicle to the route. The caller charges the price */
  addNew(r: Route): void {
    const { model, cars } = this.newVehicle(r);
    (r.rest ??= []).push({ id: this.t.takeId(), modelId: model.id, cars, depot: this.depotFor(r)?.id ?? 0 });
  }

  /** Ticks from the depot to the first stop, on the generous side */
  private lead(d: Depot, stop: Stop, model: VehicleModel): number {
    if (model.mode === 'air') return Math.hypot(d.x - stop.x, d.y - stop.y) / model.speed + 10 * MIN_TICKS;
    const p = this.t.planner.route(this.t.nodeOf(d), this.t.nodeOf(stop), model.mode === 'rail');
    const go = (p ? p.length : Math.hypot(d.x - stop.x, d.y - stop.y)) / model.speed;
    return go + Math.min(go * 0.2, 20 * MIN_TICKS) + 5 * MIN_TICKS;
  }

  /** Every REST_EVERY ticks: send resting vehicles out for the departures that have nobody yet */
  step(tick: number): void {
    const busy = new Map<number, number>();
    this.stranded();
    for (const v of this.t.vehicles.filter((v) => v.back !== undefined && tick >= (v.backBy ?? 0))) {
      const r = this.t.routes.get(v.routeId);
      if (r && !(r.owner && this.t.frozen.has(r.owner))) this.park(v, r, tick);
    }
    for (const r of this.t.routes.values()) {
      if (!r.rest?.length || (r.owner && this.t.frozen.has(r.owner))) continue;
      for (const x of r.rest) x.rested = (x.rested ?? 0) + REST_EVERY;
      if (!busy.size) for (const v of this.t.vehicles) if (v.back === undefined) busy.set(v.routeId, (busy.get(v.routeId) ?? 0) + 1);
      this.wake(r, r.rest[0], tick, busy.get(r.id) ?? 0);
    }
  }

  /**
   * Trains that cannot leave a platform because the track ahead is taken. The delay shows on the route, and spare ones go to the depot:
   * two trains facing each other on a single track would otherwise stand there for good, even after the interval was made longer.
   */
  private stranded(): void {
    const now = new Set<number>();
    for (const v of this.t.vehicles.filter((v) => v.state === 'noroute' && v.mode === 'rail' && !v.hold && v.back === undefined && v.stuck >= STRANDED_AFTER)) {
      const r = this.t.routes.get(v.routeId);
      if (!r || !(r.svc || r.orders.some((o) => o.kind === 'timed')) || (r.owner && this.t.frozen.has(r.owner))) continue;
      // One that has only just come out of the depot has nobody aboard and no last stop
      if (r.svc && this.working(r) > r.svc.need && this.rest(v, r, v.lastStop ?? r.orders[this.firstOrder(r)].stopId)) continue;
      r.late = Math.max(r.late, Math.min(v.stuck, DAY_TICKS / 2));
      now.add(r.id);
    }
    // It is moving again: the time it stood there is not a delay of the next trains
    for (const id of this.standing) if (!now.has(id)) (this.t.routes.get(id) ?? { late: 0 }).late = 0;
    this.standing = now;
  }

  private wake(r: Route, x: RestVehicle, tick: number, out: number): void {
    const stop = this.t.stops.get(r.orders[this.firstOrder(r)]?.stopId);
    if (!stop) return;
    const s = r.svc;
    let trip = 0;
    if (s) {
      if (out >= s.need) return;
      trip = nextTrip(s, Math.max(s.claimed, s.woken, tick - 1));
      if (x.trip === trip && tick < (x.wakeAt ?? 0)) return;
    }
    const d = this.depotFor(r, x.depot);
    if (s) {
      // With no depot any more, it appears at the first stop
      x.trip = trip;
      x.wakeAt = trip - (d ? this.lead(d, stop, modelOf(x.modelId)) : 5 * MIN_TICKS);
      if (tick < x.wakeAt) return;
    }
    const v = this.t.addVehicle(r.id, tick, s ? 0 : this.t.freeOffset(r), { modelId: x.modelId, cars: x.cars, id: x.id, ...(d ? this.t.exitOf(d) : {}) });
    if (!v) return; // the way out is blocked: try again later
    v.rested = x.rested;
    if (s) s.woken = trip;
    r.rest!.shift();
  }
}
