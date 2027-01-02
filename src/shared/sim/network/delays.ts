import type { CompanyEvent, DelayReason } from '../../protocol/events';
import type { RouteDelayData } from '../../protocol/delay';
import { MIN_TICKS } from './service';
import type { Route, Vehicle } from './types';

/**
 * How late the vehicle is now, in whole game minutes, for the map's delay display (I-crossing-passengers.md 5.5):
 * how far behind the timetable it was at its last stop, plus what it has waited since (v.wr). Without a timetable, only the waits
 */
export function vehicleLateMin(v: Vehicle): number {
  let t = v.lateBy ?? 0;
  for (const w of v.wr ?? []) t += w;
  return Math.floor(t / MIN_TICKS);
}

/** The reasons in the order of the records (`DelayReason`). A vehicle's `v.wr` holds the first four */
export const DELAY_REASONS: readonly DelayReason[] = ['crossing', 'jam', 'signal', 'accident', 'breakdown'];
/** Index of each reason in `v.wr` and in the records */
export const WR = { crossing: 0, jam: 1, signal: 2, accident: 3, breakdown: 4 } as const;

/** A route's delay above this (game minutes) at a stop is told to the company, once until the stop's figure (mixed like route.late) falls below BIG_DELAY_CLEAR_MIN (I-crossing-passengers.md 5.6, 仮) */
export const BIG_DELAY_MIN = 30;
export const BIG_DELAY_CLEAR_MIN = 15;
/** After a crossing accident on a route, no big delay is told for this long (game 2 hours): the accident was told already */
export const BIG_DELAY_QUIET_TICKS = 120 * MIN_TICKS;
/** How much of the records is kept at each day close: older days weigh less, about the last 7 days count (I-crossing-passengers.md 5.5) */
export const DAY_KEEP = 6 / 7;

/** Waits of one stop, or of one stop of a route: ticks per reason (DELAY_REASONS), and how many arrivals they came with */
interface DelayRec {
  w: number[];
  n: number;
  /** Timetable routes only: how late the vehicles were here, in ticks (mixed like route.late) */
  late?: number;
}

/** What the save keeps: [stopId, waits, arrivals] and [routeId, order, waits, arrivals, late] */
export interface DelaysSave {
  stops: [number, number[], number][];
  legs: [number, number, number[], number, number | null][];
}

const newRec = (): DelayRec => ({ w: [0, 0, 0, 0, 0], n: 0 });

/**
 * The delay records (R-40, I-crossing-passengers.md 5.5, 5.6). Kept apart from Route and Stop, so what goes to everyone does not grow.
 * Vehicles add up their waits in `v.wr` and hand them over when they arrive at a stop; other parts add waits with `addWait`
 */
export class Delays {
  private stops = new Map<number, DelayRec>();
  /** Per route, per order index */
  private legs = new Map<number, Map<number, DelayRec>>();
  /** Routes told of a big delay (until it falls again), and routes that had an accident (until when no big delay is told) */
  private told = new Set<number>();
  private quiet = new Map<number, number>();
  /** Where the big delays go (the simulation puts them in `sim.companyEvents`) */
  onBigDelay?: (companyId: number, ev: Extract<CompanyEvent, { kind: 'bigDelay' }>) => void;

  constructor(private readonly route: (id: number) => Route | undefined) {}

  private stopRec(stopId: number): DelayRec {
    let r = this.stops.get(stopId);
    if (!r) this.stops.set(stopId, (r = newRec()));
    return r;
  }

  private legRec(routeId: number, order: number): DelayRec {
    let m = this.legs.get(routeId);
    if (!m) this.legs.set(routeId, (m = new Map()));
    let r = m.get(order);
    if (!r) m.set(order, (r = newRec()));
    return r;
  }

  /** A vehicle waited one tick for `reason` (not breakdowns: those go through addWait) */
  static wait(v: Vehicle, reason: Exclude<DelayReason, 'breakdown'>): void {
    (v.wr ??= [0, 0, 0, 0])[WR[reason]]++;
  }

  /**
   * Adds a wait straight to a stop's record, without the vehicle's `v.wr` (bundle E's breakdowns at departure).
   * With `routeId`, also to that route's record of the stop (its first order at that stop)
   */
  addWait(stopId: number, reason: DelayReason, ticks: number, routeId?: number): void {
    if (!(ticks > 0)) return;
    this.stopRec(stopId).w[WR[reason]] += ticks;
    if (routeId === undefined) return;
    const order = this.route(routeId)?.orders.findIndex((o) => o.stopId === stopId) ?? -1;
    if (order >= 0) this.legRec(routeId, order).w[WR[reason]] += ticks;
  }

  /**
   * The vehicle arrived at order `order` (stop `stopId`) of its route: its waits since the last stop go to the records of the stop and of
   * the route's stop, and start again from 0. The only place `v.wr` goes back to 0. Returns the longest reason (null when it did not wait)
   */
  arrive(v: Vehicle, routeId: number, order: number, stopId: number): DelayReason | null {
    const s = this.stopRec(stopId);
    const l = this.legRec(routeId, order);
    s.n++;
    l.n++;
    // How late it was at the previous stop no longer counts: a timetable route sets it again for this stop (noteLate)
    v.lateBy = undefined;
    const wr = v.wr;
    if (!wr) return null;
    let main: DelayReason | null = null;
    let most = 0;
    for (let k = 0; k < wr.length; k++) {
      if (!wr[k]) continue;
      s.w[k] += wr[k];
      l.w[k] += wr[k];
      if (wr[k] > most) [most, main] = [wr[k], DELAY_REASONS[k]];
      wr[k] = 0;
    }
    return main;
  }

  /**
   * A timetable route's vehicle was `late` ticks behind the timetable at order `order` (noteLate, a timed stop).
   * Mixed into that stop's figure like route.late, and told to the company when it passes BIG_DELAY_MIN
   */
  late(r: Route, order: number, late: number, tick: number, main: DelayReason | null): void {
    const rec = this.legRec(r.id, order);
    const l = Math.max(0, late);
    rec.late = rec.late === undefined ? l : rec.late * 0.8 + l * 0.2;
    const min = l / MIN_TICKS;
    if (this.told.has(r.id)) {
      // Told already: again only once this stop's figure (not one vehicle on time among late ones) has fallen below the clear line
      if (rec.late / MIN_TICKS < BIG_DELAY_CLEAR_MIN) this.told.delete(r.id);
      return;
    }
    if (min <= BIG_DELAY_MIN || (this.quiet.get(r.id) ?? -Infinity) > tick) return;
    this.told.add(r.id);
    const stopId = r.orders[order]?.stopId;
    if (r.owner && stopId !== undefined) this.onBigDelay?.(r.owner, { kind: 'bigDelay', tick, routeId: r.id, stopId, lateMin: Math.round(min), mainReason: main });
  }

  /** A crossing accident on these routes (sim.bus crossingAccident): no big delay is told for them for a while */
  accident(routeIds: number[], tick: number): void {
    for (const id of routeIds) this.quiet.set(id, tick + BIG_DELAY_QUIET_TICKS);
  }

  /** The day close (00-interfaces.md 6, step 8): older days weigh less, and records of routes and stops that are gone are dropped */
  dayClose(hasStop: (id: number) => boolean, tick: number): void {
    const fade = (m: Map<number, DelayRec>, keep: (id: number) => boolean) => {
      for (const [id, r] of m) {
        r.n *= DAY_KEEP;
        let left = r.n;
        for (let k = 0; k < r.w.length; k++) left += r.w[k] *= DAY_KEEP;
        if (!keep(id) || (left < 0.01 && r.late === undefined)) m.delete(id);
      }
    };
    fade(this.stops, hasStop);
    for (const [id, m] of this.legs) {
      const r = this.route(id);
      if (!r) {
        this.legs.delete(id);
        continue;
      }
      fade(m, (o) => o < r.orders.length);
    }
    for (const [id, until] of this.quiet) if (until <= tick || !this.route(id)) this.quiet.delete(id);
    for (const id of this.told) if (!this.route(id)) this.told.delete(id);
  }

  /** What the route window shows (the routeDelay question): per order, the delay and the waits per arrival, in game minutes */
  ofRoute(r: Route): RouteDelayData {
    const m = this.legs.get(r.id);
    const min = (ticks: number) => Math.round((ticks / MIN_TICKS) * 10) / 10;
    return {
      routeId: r.id,
      rows: r.orders.map((o, order) => {
        const rec = m?.get(order);
        return {
          order,
          stopId: o.stopId,
          lateMin: rec?.late === undefined ? null : min(rec.late),
          waitMin: rec ? rec.w.map((w) => min(w / Math.max(1, rec.n))) : [0, 0, 0, 0, 0],
        };
      }),
    };
  }

  /** Recorded waits of a stop, in ticks per reason (tests and the stop window) */
  stopWaits(stopId: number): readonly number[] {
    return this.stops.get(stopId)?.w ?? [0, 0, 0, 0, 0];
  }

  save(): DelaysSave {
    const legs: DelaysSave['legs'] = [];
    for (const [id, m] of this.legs) for (const [o, r] of m) legs.push([id, o, r.w, r.n, r.late ?? null]);
    return { stops: [...this.stops].map(([id, r]) => [id, r.w, r.n]), legs };
  }

  /** Older saves have none: the records start from nothing */
  restore(d: DelaysSave | undefined): void {
    this.stops.clear();
    this.legs.clear();
    this.told.clear();
    this.quiet.clear();
    if (!d) return;
    const fix = (w: number[]) => DELAY_REASONS.map((_, k) => Number(w[k]) || 0);
    for (const [id, w, n] of d.stops) this.stops.set(id, { w: fix(w), n });
    for (const [id, o, w, n, late] of d.legs) {
      const rec = this.legRec(id, o);
      rec.w = fix(w);
      rec.n = n;
      if (late !== null) rec.late = late;
    }
  }
}
