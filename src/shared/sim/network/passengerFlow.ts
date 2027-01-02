import { POP_PER_LEVEL, popMul, townRadius, townTier } from '../../world/town';
import { isOffice, popFactorOf } from '../../world/buildings';
import { FACILITY_SPECS, facilitiesNear, facilityAttract, hourFactor } from '../../world/facilities';
import { FARE, fareDemand, fareMulOf } from './fares';
import { facilityDayMul } from '../world/events';
import { DEV } from '../economy/development';
import { CATCH, DAY_TICKS, GEN_EVERY, OrderCond, PAX_RATE, Route, START_TOD, Stop, Vehicle, WAIT_CAP, bandOf, dayOf, hourOf, todOf } from './types';
import type { Transit } from './transit';
import type { Facility } from '../../world/facilities';
import { stationTile } from '../../world/stations';

/** A stop counts as being in a town's centre within this share of the town's radius (cities and larger only) */
const CENTRE_SHARE = 1 / 3;
/** Town tier from which a centre draws more commuters in the morning (2 = city) */
const CENTRE_TIER = 2;

export function stopCentres(s: Stop): [number, number][] {
  return [[s.x, s.y], ...(s.parts ?? []).map((p) => stationTile(p, p.tracks >> 1, p.len >> 1))];
}

/** Passenger generation, waiting counts, boarding/alighting, catchment areas, and facility demand */
export class PassengerFlow {
  constructor(private readonly t: Transit) {}

  /** Recount the catchment population and the town it belongs to */
  refreshCatchment(s: Stop): void {
    const m = this.t.map;
    const R = CATCH[s.kind];
    let pop = 0;
    let opop = 0;
    let best = 0;
    let bestPop = 0;
    const byTown = new Map<number, number>();
    // A station with several platform groups draws from around each group's middle (a tile near two of them counts once)
    const centres = stopCentres(s);
    const seen = new Set<number>();
    const facs = new Map<number, Facility>();
    for (const [cx, cy] of centres) {
      for (let y = cy - R; y <= cy + R; y++) {
        for (let x = cx - R; x <= cx + R; x++) {
          if (!m.inBounds(x, y)) continue;
          const i = m.idx(x, y);
          if (seen.has(i)) continue;
          seen.add(i);
          const b = m.building.get(i);
          if (!b || m.construction.get(i)) continue; // a building under construction is not used by anyone yet
          const tid = m.owner.get(i);
          const p = POP_PER_LEVEL[b & 3] * popFactorOf(b) * popMul(m.towns[tid - 1]);
          pop += p;
          if (isOffice(b)) opop += p;
          const sum = (byTown.get(tid) ?? 0) + p;
          byTown.set(tid, sum);
          if (sum > bestPop) {
            bestPop = sum;
            best = tid;
          }
        }
      }
      // Demand of large facilities (stadiums, amusement parks, etc.)
      for (const f of facilitiesNear(m, cx, cy, R)) facs.set(f.id, f);
    }
    s.pop = pop;
    if (best) s.townId = best;
    const town = m.towns[s.townId - 1];
    const centre = !!town && townTier(town) >= CENTRE_TIER && Math.hypot(s.x - town.x, s.y - town.y) <= townRadius(town) * CENTRE_SHARE;
    this.t.stats.setMix(s.id, pop, opop, centre);
    this.refreshIndustryCatchment(s, centres);
    const near = [...facs.values()];
    s.facs = near.map((f) => f.id);
    s.fpop = near.reduce((a, f) => a + facilityAttract(f), 0);
  }

  /** Refresh the industries served by a stop, without recounting passengers. */
  refreshIndustryCatchment(s: Stop, centres = stopCentres(s)): void {
    if (!this.t.industriesNear) return;
    const radius = CATCH[s.kind];
    const ids = new Set<number>();
    for (const [cx, cy] of centres) {
      for (const id of this.t.industriesNear(cx - radius, cy - radius, cx + radius, cy + radius)) ids.add(id);
    }
    if (ids.size) s.inds = [...ids].sort((a, b) => a - b);
    else delete s.inds;
  }

  facilityDemand(s: Stop, tick: number): number {
    if (!s.facs || !s.facs.length) return 0;
    const hour = (todOf(tick) / DAY_TICKS) * 24;
    const day = Math.floor((tick + START_TOD) / DAY_TICKS);
    if (this.t.dayMulDay !== day) {
      this.t.dayMulDay = day;
      this.t.dayMul.clear();
    }
    let d = 0;
    for (const id of s.facs) {
      const f = this.t.map.facilities.find((x) => x.id === id);
      if (f) {
        let mul = this.t.dayMul.get(id);
        if (mul === undefined) this.t.dayMul.set(id, (mul = facilityDayMul(this.t.map.seed, f, day)));
        d += facilityAttract(f) * hourFactor(FACILITY_SPECS[f.type], hour) * mul;
      }
    }
    return d;
  }

  /** Riders boarded or set down at a stop: they count for its town, and `by` (the route's company) is among those that carried riders there today */
  credit(stop: Stop, n: number, by?: number): void {
    const t = this.t.map.towns[stop.townId - 1];
    if (!t) return;
    t.pax += n;
    t.dayPax = (t.dayPax ?? 0) + n;
    if (by && !t.dayBy?.includes(by)) (t.dayBy ??= []).push(by);
  }

  /** Demand multiplier derived from the fares of the routes that stop at a stop (the routes' average; rebuilt only when the structure changes) */
  stopFareDemand(stopId: number): number {
    if (this.t.fareDemandVer !== this.t.version) {
      const sum = new Map<number, { s: number; n: number }>();
      for (const r of this.t.routes.values()) {
        if (r.freight) continue; // freight fares do not change how many passengers come
        const d = fareDemand(fareMulOf(r));
        for (const id of new Set(r.orders.map((o) => o.stopId))) {
          const e = sum.get(id) ?? { s: 0, n: 0 };
          e.s += d;
          e.n++;
          sum.set(id, e);
        }
      }
      this.t.fareDemandBy.clear();
      for (const [id, e] of sum) this.t.fareDemandBy.set(id, e.s / e.n);
      this.t.fareDemandVer = this.t.version;
    }
    return this.t.fareDemandBy.get(stopId) ?? 1;
  }

  generate(s: Stop, tick: number): void {
    const tbl = this.t.router.table(s.id, this.t.version);
    if (tbl.next.size === 0) return;
    // Homes and offices follow their own hours, weekday or holiday, and the weather (R-38)
    const hour = hourOf(tick);
    const hm = this.t.stats.hourMul(this.t.map.seed, dayOf(tick), hour);
    const opop = Math.min(s.pop, this.t.stats.opop(s.id));
    const n =
      ((s.pop - opop) * hm.res + opop * hm.off + this.facilityDemand(s, tick)) *
        this.t.stats.extraMul(s.id, hour, hm.holiday, this.t.version) *
        PAX_RATE *
        GEN_EVERY *
        this.stopFareDemand(s.id) *
        (this.t.serviceMul?.(s.owner) ?? 1) *
        (1 + DEV.demandUp * (s.dev ?? 0)) +
      s.frac;
    const whole = Math.floor(n);
    s.frac = n - whole;
    const room = WAIT_CAP[s.kind] - s.waiting;
    if (whole < 1 || room < 1) return;
    const total = Math.min(whole, Math.floor(room));
    const { dests } = tbl;
    const cum = tbl.cumBy[bandOf(hour)];
    const sum = cum[cum.length - 1];
    const picks = Math.min(3, dests.length);
    for (let k = 0; k < picks; k++) {
      const r = this.t.rng() * sum;
      // Binary search over the cumulative weights
      let lo = 0;
      let hi = dests.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] > r) hi = mid;
        else lo = mid + 1;
      }
      const cnt = Math.floor(total / picks) + (k === 0 ? total % picks : 0);
      if (cnt > 0) this.addWaiting(s, dests[lo], cnt);
    }
  }

  addWaiting(s: Stop, dest: number, n: number): void {
    s.wait.set(dest, (s.wait.get(dest) ?? 0) + n);
    s.waiting += n;
  }

  /** Remove passengers whose destination became unreachable after a route change */
  purgeUnreachable(s: Stop): void {
    const tbl = this.t.router.table(s.id, this.t.version);
    for (const [d, n] of s.wait) {
      if (!tbl.next.has(d)) {
        s.wait.delete(d);
        s.waiting -= n;
      }
    }
  }

  stepLoad(v: Vehicle, route: Route, tick: number): void {
    if (v.hold) return; // a held train split off from another
    const order = route.orders[v.order];
    const stop = order && this.t.stops.get(order.stopId);
    if (!stop) return;
    // A freight vehicle loads cargo (never passengers)
    if (route.freight) this.t.cargoLoad?.(v, route, stop);
    // Board the passengers who should take this route
    else if (v.load < v.cap && stop.waiting >= 1) {
      const tbl = this.t.router.table(stop.id, this.t.version);
      let boarded = 0;
      for (const [d, n] of stop.wait) {
        if (tbl.next.get(d) !== route.id) continue;
        const take = Math.min(n, v.cap - v.load - boarded);
        if (take <= 0) break;
        v.cargo.set(d, (v.cargo.get(d) ?? 0) + take);
        if (take === n) stop.wait.delete(d);
        else stop.wait.set(d, n - take);
        boarded += take;
      }
      if (boarded > 0) {
        this.t.onFare?.(v.mode, boarded * FARE[v.mode].base * fareMulOf(route), v.routeId, v.id); // base fare at boarding
        v.on = (v.on ?? 0) + boarded;
        stop.traffic = (stop.traffic ?? 0) + boarded;
        v.load += boarded;
        stop.waiting -= boarded;
        this.credit(stop, boarded, route.owner);
      }
    }
    const minDone = tick >= v.arrived + order.dwell;
    let ready = tick >= v.until;
    if (order.kind === 'full' && !(route.svc && v.order === this.t.service.firstOrder(route))) ready = minDone && (v.load >= v.cap || tick >= v.arrived + order.maxWait);
    if (ready) this.t.dispatch.depart(v, route, tick, true);
  }

  /** Whether the condition of a conditional order holds */
  condHolds(v: Vehicle, route: Route, c: OrderCond, tick: number): boolean {
    let x: number;
    if (c.kind === 'load') x = v.cap > 0 ? (v.load / v.cap) * 100 : 0;
    else if (c.kind === 'wait') x = this.t.stops.get(route.orders[v.order].stopId)?.waiting ?? 0;
    else x = (todOf(tick) / DAY_TICKS) * 1440;
    return c.op === 'ge' ? x >= c.value : x < c.value;
  }
}
