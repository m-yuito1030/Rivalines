import type { Order } from './types';
import { DAY_TICKS, START_TOD } from './types';

/** One departure of a detailed timetable */
export interface Trip {
  /** Departure from the first stop (minutes after midnight of the service day; past 1440 for after midnight) */
  dep: number;
  /** Extra minutes it stays at a stop, by order (to let another train pass, or to leave at a given time) */
  hold?: Record<number, number>;
}
/** A part of the day with its own interval: from, to (minutes after midnight, `to` not included), interval in minutes (0 = no departures) */
export type Band = [from: number, to: number, interval: number];
/** What decides the departures of a day */
export type Setting = Pick<Service, 'interval' | 'first' | 'last' | 'trips'>;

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
  /** The detailed timetable: every departure of the day, in order. `interval` is then the average, and `first` and `last` are its ends */
  trips?: Trip[];
  /** The parts of the day the trips were made from, for the screen */
  bands?: Band[];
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
/** Most departures a day of a detailed timetable, and the longest extra stay at a stop (minutes) */
export const MAX_TRIPS = 480;
export const MAX_HOLD = 240;
export const MAX_BANDS = 12;
/** Travel times are planned a little longer, so that trains can make up for small delays: more for an estimate than for a measured time */
export const MARGIN = { estimated: 1.15, measured: 1.05 };

/** What the timetable depends on in the orders: when it changes, the times have to be worked out again */
export const orderKey = (orders: Order[]): string => orders.map((o) => `${o.stopId}${o.pass ? 'p' : ''}:${o.dwell}`).join(',');

/**
 * Departures per service day. Around the clock, an interval that does not divide the day leaves a longer gap at the end of it:
 * a shorter one would take an extra vehicle just for that
 */
export function tripCount(s: Setting): number {
  if (s.trips) return s.trips.length;
  return s.last === null ? Math.floor(1440 / s.interval) : Math.floor((s.last - s.first) / s.interval) + 1;
}

/** Departures from the first stop, in minutes after midnight of the service day (they can go past 1440) */
export function tripMinutes(s: Setting): number[] {
  return s.trips ? s.trips.map((t) => t.dep) : Array.from({ length: tripCount(s) }, (_, i) => s.first + i * s.interval);
}

/** The first departure (absolute tick) later than `after` */
export function nextTrip(s: Setting, after: number): number {
  const n = tripCount(s);
  const today = Math.floor((after + START_TOD) / DAY_TICKS);
  // The service day of yesterday can still be running after midnight
  for (let day = today - 1; ; day++) {
    const start = day * DAY_TICKS - START_TOD;
    const min = (after - start) / MIN_TICKS;
    for (let i = s.trips ? 0 : Math.max(0, Math.floor((min - s.first) / s.interval)); i < n; i++) {
      const at = Math.round(start + (s.trips ? s.trips[i].dep : s.first + i * s.interval) * MIN_TICKS);
      if (at > after) return at;
    }
  }
}

/** The entry of a detailed timetable that leaves at an absolute tick */
export function tripAt(s: Setting, at: number): Trip | undefined {
  if (!s.trips) return undefined;
  const min = Math.round((at + START_TOD) / MIN_TICKS);
  return s.trips.find((t) => (min - t.dep) % 1440 === 0);
}

/** How much later than usual (ticks) a trip leaves an order, because of the extra stays up to there. Without an order: over the whole lap */
export function holdUntil(t: Trip | undefined, order = Infinity): number {
  let sum = 0;
  if (t?.hold) for (const [i, m] of Object.entries(t.hold)) if (Number(i) <= order) sum += m;
  return sum * MIN_TICKS;
}

/** The setting that a list of departures makes */
export function settingOf(trips: Trip[]): Setting {
  const first = trips[0].dep;
  const last = trips[trips.length - 1].dep;
  return { trips, first, last, interval: trips.length < 2 ? MAX_INTERVAL : Math.max(1, Math.min(MAX_INTERVAL, Math.round((last - first) / (trips.length - 1)))) };
}

/** Whether a list of departures can be used: in order, within one day, with extra stays only at stops of the lap */
export function tripsOk(trips: Trip[], orders: number): boolean {
  if (!trips.length || trips.length > MAX_TRIPS) return false;
  const int = (n: unknown, lo: number, hi: number) => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  const first = trips[0].dep;
  return trips.every(
    (t, i) =>
      int(t.dep, i ? trips[i - 1].dep + 1 : 0, i ? first + 1439 : 1439) &&
      (t.hold === undefined || (typeof t.hold === 'object' && t.hold !== null && Object.entries(t.hold).every(([k, m]) => int(Number(k), 1, orders - 1) && int(m, 1, MAX_HOLD)))),
  );
}

/** Keep the extra stays with their stops when the orders change: the n-th visit to a stop stays the n-th visit */
export function moveHolds(trips: Trip[], from: number[], to: number[]): Trip[] {
  const nth = (l: number[], i: number) => l.slice(0, i).filter((x) => x === l[i]).length;
  const map = new Map<number, number>();
  from.forEach((id, i) => {
    const n = nth(from, i);
    const j = to.findIndex((x, k) => x === id && nth(to, k) === n);
    if (j > 0) map.set(i, j);
  });
  return trips.map((t) => {
    if (!t.hold) return t;
    const hold = Object.fromEntries(Object.entries(t.hold).flatMap(([i, m]) => (map.has(Number(i)) ? [[map.get(Number(i))!, m]] : [])));
    return Object.keys(hold).length ? { dep: t.dep, hold } : { dep: t.dep };
  });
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
export function vehiclesNeeded(s: Setting, lap: number): number {
  if (s.trips?.some((t) => t.hold)) {
    // Laps of different lengths: count the ones under way at each departure
    const own = s.trips.map((t) => [t.dep, t.dep + (lap + holdUntil(t)) / MIN_TICKS]);
    const days = Math.ceil(Math.max(...own.map(([a, b]) => b - a)) / 1440);
    let most = 0;
    for (const [at] of own) {
      let n = 0;
      for (const [a, b] of own) for (let d = -1; d <= days; d++) if (a - d * 1440 <= at && at < b - d * 1440) n++;
      most = Math.max(most, n);
    }
    return most;
  }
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
   * in each other's way when more than half of the platforms are taken. The most trains that run well,
   * after the ones of other routes on the same line (0: those alone are too many)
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
export const runsTight = (s: Setting, lap: number, lapMin: number, have: number): boolean => vehiclesNeeded(s, lap) > have && vehiclesNeeded(s, lapMin) <= have;
