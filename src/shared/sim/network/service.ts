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

/**
 * Departures per service day. Around the clock, an interval that does not divide the day leaves a longer gap at the end of it:
 * a shorter one would take an extra vehicle just for that
 */
export function tripCount(s: Pick<Service, 'interval' | 'first' | 'last'>): number {
  return s.last === null ? Math.floor(1440 / s.interval) : Math.floor((s.last - s.first) / s.interval) + 1;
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

/** What a rail route's tracks allow: found by the server, used for the preview */
export interface LineLimits {
  /** Pairs of legs (counted over the stops, without the ones passed) that run over the same track in opposite directions whichever platforms are used, or whose trains can end up facing each other with no way round */
  opposed: [number, number][];
  /** Legs that end at a stop where trains can use a single platform track */
  one: number[];
  /**
   * Without signals a train on its way holds the platform it goes to, so with a train for every platform none could move, and they already get
   * in each other's way when more than half of the platforms are taken. The most trains that run well
   */
  most?: number;
  /** A stop with a platform track that trains cannot get to */
  cut?: number;
}

/**
 * Whether trains of the same route get in each other's way: two of them on a single-track stretch in opposite directions at the same time,
 * or one that waits at the only platform while the next one has to come in over the track the first has to leave by.
 */
export function trainsMeet(
  s: Pick<Service, 'interval'>,
  plan: Pick<Service, 'at' | 'lap'>,
  need: number,
  orders: Pick<Order, 'dwell'>[],
  isWay: (i: number) => boolean,
  line: LineLimits | undefined,
): boolean {
  if (!line || need < 2) return false;
  if (need > (line.most ?? Infinity)) return true;
  const real = orders.map((_, i) => i).filter((i) => !isWay(i));
  const step = s.interval * MIN_TICKS;
  const legs = real.map((i, k): [number, number] => [plan.at[i], k + 1 < real.length ? plan.at[real[k + 1]] - orders[real[k + 1]].dwell : plan.lap - orders[real[0]].dwell]);
  const hit = (a: [number, number], b: [number, number]) => {
    for (let m = 1 - need; m < need; m++) if (m && a[0] < b[1] + m * step && b[0] + m * step < a[1]) return true;
    return false;
  };
  if (line.opposed.some(([i, j]) => hit(legs[i], legs[j]))) return true;
  return line.one.some((k) => {
    const next = (k + 1) % real.length;
    if (!line.opposed.some(([i, j]) => (i === k && j === next) || (i === next && j === k))) return false;
    // At the first stop a train stays until its next departure
    return hit([legs[k][1], next ? legs[next][0] : need * step], legs[k]);
  });
}

/** The shortest interval from this one up at which trains no longer get in each other's way */
export function clearInterval(
  s: Pick<Service, 'interval' | 'first' | 'last'>,
  plan: Pick<Service, 'at' | 'lap'>,
  orders: Pick<Order, 'dwell'>[],
  isWay: (i: number) => boolean,
  line: LineLimits | undefined,
): number | null {
  for (let interval = s.interval + 1; interval <= MAX_INTERVAL; interval++) {
    const t = { ...s, interval };
    if (!trainsMeet(t, plan, vehiclesNeeded(t, plan.lap), orders, isWay, line)) return interval;
  }
  return null;
}

/**
 * Whether the vehicles a route already has can run a setting by driving with less of a margin (`lapMin`),
 * where the usual margin would ask for more of them. Then nothing has to be bought.
 */
export const runsTight = (s: Pick<Service, 'interval' | 'first' | 'last'>, lap: number, lapMin: number, have: number): boolean =>
  vehiclesNeeded(s, lap) > have && vehiclesNeeded(s, lapMin) <= have;
