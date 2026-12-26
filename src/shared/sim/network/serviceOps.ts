import { type VehicleModel, clampCars, modelOf } from '../../data/models';
import { type Service, MARGIN, MIN_TICKS, nextTrip, orderKey, planLap, runsTight, vehiclesNeeded } from './service';
import type { Depot, RestVehicle, Route, StockVehicle, Stop, Vehicle } from './types';
import type { Transit } from './transit';

/** A vehicle that would wait longer than this at the first stop goes to the depot instead, so it does not block the stop */
const REST_AFTER = 60 * MIN_TICKS;
/** How often resting vehicles are looked at (ticks) */
export const REST_EVERY = 10;

/** Runs the simple timetables: gives each vehicle its departure, keeps the ones without work in the depot, and sends them out in time */
export class ServiceOps {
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

  /** The times and the number of vehicles for a setting, given the vehicles the route has */
  planFor(r: Route, s: Pick<Service, 'interval' | 'first' | 'last'>, have = this.count(r)): { at: number[]; lap: number; need: number } | null {
    const m = this.measure(r);
    const tight = m && this.measure(r, false);
    if (!tight) return null;
    const use = runsTight(s, m.lap, tight.lap, have) ? tight : m;
    return { ...use, need: vehiclesNeeded(s, use.lap) };
  }

  /** Put a route on a simple timetable. The vehicles in service go on running and take the next departures */
  set(r: Route, s: Pick<Service, 'interval' | 'first' | 'last'>, tick: number): boolean {
    const m = this.planFor(r, s);
    if (!m) return false;
    for (const o of r.orders) if (o.kind === 'timed') o.kind = 'dwell';
    r.svc = { interval: s.interval, first: s.first, last: s.last, ...m, key: orderKey(r.orders), claimed: tick, woken: tick };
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
   * Returns true if it went to the depot (the vehicle is no longer on the line).
   */
  arrive(v: Vehicle, r: Route, tick: number, skipped: boolean): boolean {
    const s = r.svc!;
    if (s.key !== orderKey(r.orders)) this.refresh(r);
    const order = r.orders[v.order];
    const ready = tick + order.dwell;
    if (v.order === this.firstOrder(r)) {
      // Take the next departure nobody has. One that is long past is given up, so a delay does not carry over to the next lap
      const trip = nextTrip(s, Math.max(s.claimed, ready - (s.interval * MIN_TICKS) / 2));
      const spare = this.t.vehicles.reduce((n, x) => n + (x.routeId === r.id ? 1 : 0), 0) > s.need;
      if ((spare || trip - tick > REST_AFTER) && this.rest(v, r)) return true;
      s.claimed = trip;
      v.trip = trip;
      v.until = Math.max(ready, trip);
      this.noteLate(r, ready - trip);
      return false;
    }
    // A conditional jump left the plan: just stop for the usual time until the next lap
    if (skipped) v.trip = undefined;
    v.until = ready;
    if (v.trip !== undefined) {
      const planned = v.trip + (s.at[v.order] ?? 0);
      v.until = Math.max(ready, planned);
      this.noteLate(r, ready - planned);
    }
    return false;
  }

  private noteLate(r: Route, late: number): void {
    r.late = r.late * 0.8 + Math.max(0, Math.min(late, r.svc!.interval * MIN_TICKS)) * 0.2;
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

  /** Take a vehicle that stands at the first stop off the line. Passengers who want to go on wait at the stop */
  private rest(v: Vehicle, r: Route): boolean {
    const d = this.depotFor(r);
    const stop = this.t.stops.get(r.orders[v.order].stopId);
    if (!d || !stop || r.freight) return false;
    const tbl = this.t.router.table(stop.id, this.t.version);
    for (const [to, n] of v.cargo) if (tbl.next.has(to)) this.t.flow.addWaiting(stop, to, n);
    (r.rest ??= []).push({ id: v.id, modelId: v.modelId, cars: v.cars, depot: d.id, rested: v.rested });
    this.t.dropVehicles((x) => x === v);
    return true;
  }

  /** Whether a model can work on a route from a depot (undefined: it can). The same conditions as buying a vehicle onto the route */
  private misfit(r: Route, d: Depot, m: VehicleModel): string | undefined {
    if (m.mode !== r.mode || d.kind !== r.mode) return '車両基地・路線・車種の種類が一致しません';
    if (!!m.freight !== !!r.freight) return r.freight ? '貨物の路線には、貨物バスだけを走らせられます' : '貨物バスは、貨物の路線にだけ走らせられます';
    if (m.linear) return this.t.linearFits(r) ?? this.t.linearDepotFits(d);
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
    if (!d) return '車両基地から最初の停留所へ到達できません(線路・道路をつないでください)';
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
    for (const r of this.t.routes.values()) {
      if (!r.rest?.length || (r.owner && this.t.frozen.has(r.owner))) continue;
      for (const x of r.rest) x.rested = (x.rested ?? 0) + REST_EVERY;
      if (!busy.size) for (const v of this.t.vehicles) busy.set(v.routeId, (busy.get(v.routeId) ?? 0) + 1);
      this.wake(r, r.rest[0], tick, busy.get(r.id) ?? 0);
    }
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
