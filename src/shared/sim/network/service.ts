import type { Order } from './types';
import { DAY_TICKS, START_TOD } from './types';

/**
 * The simple timetable of a route: a train leaves the first stop every `interval` minutes from `first` to `last`.
 * Everything else (the departures of the day, the time at each stop, how many vehicles it takes) follows from it.
 * Pure functions shared by the server (running the trains) and the screen (previewing a setting before it is applied).
 */
export interface Service {
  /** Minutes between departures from the first stop */
  interval: number;
  /** First departure (minutes after midnight, 0-1439) */
  first: number;
  /** Last departure (minutes after midnight of the same service day, so 24:30 is 1470). null = runs around the clock */
  last: number | null;
  /** Planned departure at each order, in ticks after leaving the first stop (0 for orders that do not stop) */
  at: number[];
  /** One lap in ticks, including the stop at the first station */
  lap: number;
  /** Vehicles it takes to run every departure */
  need: number;
  /** The orders `at` was worked out for (see orderKey) */
  key: string;
  /** Absolute tick of the last departure a vehicle took */
  claimed: number;
  /** Absolute tick of the last departure a resting vehicle was sent out for */
  woken: number;
}

export const MIN_TICKS = DAY_TICKS / 1440;
/** Most vehicles one simple timetable may ask for */
export const MAX_SERVICE_VEHICLES = 100;
export const MAX_INTERVAL = 720;
/** Travel times are planned a little longer, so that trains can make up for small delays: more for an estimate than for a measured time */
export const MARGIN = { estimated: 1.15, measured: 1.05 };

/** What the timetable depends on in the orders: when it changes, the times have to be worked out again */
export const orderKey = (orders: Order[]): string => orders.map((o) => `${o.stopId}${o.pass ? 'p' : ''}:${o.dwell}`).join(',');

/** Departures per service day */
export function tripCount(s: Pick<Service, 'interval' | 'first' | 'last'>): number {
  return s.last === null ? Math.ceil(1440 / s.interval) : Math.floor((s.last - s.first) / s.interval) + 1;
}

/** Departures from the first stop, in minutes after midnight of the service day (they can go past 1440) */
export function tripMinutes(s: Pick<Service, 'interval' | 'first' | 'last'>): number[] {
  return Array.from({ length: tripCount(s) }, (_, i) => s.first + i * s.interval);
}

/** The first departure (absolute tick) later than `after` */
export function nextTrip(s: Pick<Service, 'interval' | 'first' | 'last'>, after: number): number {
  const n = tripCount(s);
  const today = Math.floor((after + START_TOD) / DAY_TICKS);
  // The service day of yesterday can still be running after midnight
  for (let day = today - 1; ; day++) {
    const start = day * DAY_TICKS - START_TOD;
    const min = (after - start) / MIN_TICKS;
    for (let i = Math.max(0, Math.floor((min - s.first) / s.interval)); i < n; i++) {
      const at = Math.round(start + (s.first + i * s.interval) * MIN_TICKS);
      if (at > after) return at;
    }
  }
}

/** The times of one lap, from the travel time of each leg (ticks, margin included) */
export function planLap(orders: Pick<Order, 'dwell'>[], legs: number[], isWay: (i: number) => boolean): { at: number[]; lap: number } {
  const at: number[] = [];
  let t = 0;
  let started = false;
  for (let i = 0; i < orders.length; i++) {
    if (isWay(i)) {
      at.push(0);
      continue;
    }
    if (started) t += orders[i].dwell;
    started = true;
    at.push(Math.round(t));
    t += legs[i] + MIN_TICKS;
  }
  const first = orders.findIndex((_, i) => !isWay(i));
  return { at, lap: Math.round(t + (orders[first]?.dwell ?? 0)) };
}

/** How many vehicles are out at the same time: the most departures that fall within one lap */
export function vehiclesNeeded(s: Pick<Service, 'interval' | 'first' | 'last'>, lap: number): number {
  const mins = tripMinutes(s);
  const days = Math.ceil(lap / DAY_TICKS) + 1;
  const all: number[] = [];
  for (let d = 0; d <= days; d++) for (const m of mins) all.push(d * 1440 + m);
  const len = lap / MIN_TICKS;
  let most = 0;
  for (let i = 0, j = 0; i < all.length; i++) {
    while (all[i] - all[j] >= len) j++;
    most = Math.max(most, i - j + 1);
  }
  return most;
}

/**
 * Whether the vehicles a route already has can run a setting by driving with less of a margin (`lapMin`),
 * where the usual margin would ask for more of them. Then nothing has to be bought.
 */
export const runsTight = (s: Pick<Service, 'interval' | 'first' | 'last'>, lap: number, lapMin: number, have: number): boolean =>
  vehiclesNeeded(s, lap) > have && vehiclesNeeded(s, lapMin) <= have;
