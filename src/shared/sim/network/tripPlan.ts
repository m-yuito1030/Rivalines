import type { Order } from './types';
import { type Band, type LineLimits, type Service, type Setting, type Trip, MIN_TICKS, holdUntil, tripMinutes } from './service';

/**
 * The detailed timetable: the lap of every departure, where trains get in each other's way, and lists of departures made from intervals.
 * Pure functions for the timetable screen. Times are in minutes after midnight of the service day.
 */
export interface TripPoint {
  order: number;
  stopId: number;
  arr: number;
  dep: number;
}
/** One lap. The last point is the return to the first stop */
export interface TripLine {
  route: number;
  /** Which departure of the route's day, and by how many minutes the line is shifted (a trip of the day before or after) */
  trip: number;
  shift: number;
  points: TripPoint[];
}
type Plan = Pick<Service, 'at' | 'lap'>;
export interface LineRoute {
  id: number;
  orders: Pick<Order, 'stopId' | 'dwell'>[];
  isWay: (i: number) => boolean;
  plan: Plan;
}

export function tripLine(r: LineRoute, trip: Trip, index: number, shift = 0): TripLine {
  const points: TripPoint[] = [];
  const start = trip.dep + shift;
  let held = 0;
  r.orders.forEach((o, i) => {
    if (r.isWay(i)) return;
    const extra = points.length ? (trip.hold?.[i] ?? 0) : 0;
    held += extra;
    const dep = start + (points.length ? (r.plan.at[i] ?? 0) / MIN_TICKS + held : 0);
    points.push({ order: i, stopId: o.stopId, arr: dep - extra - o.dwell / MIN_TICKS, dep });
  });
  const f = points[0];
  if (f) {
    const back = start + r.plan.lap / MIN_TICKS + held - r.orders[f.order].dwell / MIN_TICKS;
    points.push({ order: f.order, stopId: f.stopId, arr: back, dep: back });
  }
  return { route: r.id, trip: index, shift, points };
}

export interface Problem {
  /** meet: two trains on a track where they cannot pass each other. catch: a faster one reaches a slower one between stops, or at a stop where it cannot pass */
  kind: 'meet' | 'catch';
  /** a is the one to change where possible (for `catch`, the slower one) */
  a: TripLine;
  b: TripLine;
  /** Between point k and k + 1 of a (at point k when `at` is set) */
  k: number;
  at?: boolean;
  time: number;
  /** What solves a `catch`: let a stay longer at an order */
  fix?: { order: number; minutes: number };
}

const over = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1;

/** Trains of one route facing each other on a single track */
export function meets(a: TripLine, b: TripLine, line: LineLimits | undefined): Problem | null {
  if (!line) return null;
  const leg = (l: TripLine, k: number): [number, number] => [l.points[k].dep, l.points[k + 1].arr];
  const n = a.points.length - 1;
  for (const [i, j] of line.opposed)
    for (const [p, q] of [
      [i, j],
      [j, i],
    ]) {
      if (p >= n || q >= n) continue;
      const u = leg(a, p);
      const v = leg(b, q);
      if (over(...u, ...v)) return { kind: 'meet', a, b, k: p, time: (Math.max(u[0], v[0]) + Math.min(u[1], v[1])) / 2 };
    }
  for (const k of line.one) {
    const next = (k + 1) % n;
    if (k >= n || next === 0 || !line.opposed.some(([i, j]) => (i === k && j === next) || (i === next && j === k))) continue;
    // One stands at the only platform while the other comes in over the track it has to leave by
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const u: [number, number] = [x.points[next].arr, x.points[next].dep];
      const v = leg(y, k);
      if (over(...u, ...v)) return { kind: 'meet', a, b, k, time: Math.max(u[0], v[0]) };
    }
  }
  return null;
}

/** A train held up for less than this (minutes) until the next stop, where it can pass, is not worth a warning */
const TRIFLE = 3;

/** Where b, whose stops are all stops of a in the same order, gets past a. trifle: being held up for less than that until a stop where it can pass does not count */
export function catches(a: TripLine, b: TripLine, tracks: (stopId: number) => number, trifle = 0): Problem | null {
  const n = a.points.length;
  const pos: number[] = [];
  for (const p of b.points) {
    const at = a.points.findIndex((x, i) => i >= (pos.length ? pos[pos.length - 1] + 1 : 0) && x.stopId === p.stopId);
    if (at < 0) return null;
    pos.push(at);
  }
  if (pos.length < 2) return null;
  // When b is at each stop of a; stops it runs through are placed in proportion to a's own times
  const pass: { arr: number; dep: number }[] = new Array(n);
  b.points.forEach((p, m) => (pass[pos[m]] = p));
  for (let m = 0; m + 1 < pos.length; m++) {
    const [i, j] = [pos[m], pos[m + 1]];
    const ran = (q: number) => {
      let t = 0;
      for (let x = i; x < q; x++) t += a.points[x + 1].arr - a.points[x].dep;
      return t;
    };
    const all = ran(j) || 1;
    for (let q = i + 1; q < j; q++) {
      const t = b.points[m].dep + (ran(q) / all) * (b.points[m + 1].arr - b.points[m].dep);
      pass[q] = { arr: t, dep: t };
    }
  }
  const wait = (k: number) => {
    for (let q = k; q > 0; q--)
      if (pass[q] && tracks(a.points[q].stopId) >= 2 && a.points[q].arr <= pass[q].arr) return { order: a.points[q].order, minutes: Math.ceil(pass[q].dep + 1 - a.points[q].dep) };
    return undefined;
  };
  for (let k = 0; k + 1 < n; k++) {
    const [p, q, u, v] = [a.points[k], a.points[k + 1], pass[k], pass[k + 1]];
    if (!u || !v) continue;
    if (k > 0 && u.arr > p.arr && u.dep < p.dep && tracks(p.stopId) < 2) return { kind: 'catch', a, b, k, at: true, time: u.arr };
    if (u.dep > p.dep && v.arr < q.arr) {
      if (q.arr - v.arr < trifle && tracks(q.stopId) >= 2) continue;
      const fix = wait(k);
      return { kind: 'catch', a, b, k, time: (u.dep + v.arr) / 2, ...(fix && fix.minutes > 0 ? { fix } : {}) };
    }
  }
  return null;
}

const span = (l: TripLine): [number, number] => [l.points[0].dep, l.points[l.points.length - 1].arr];
const near = (a: TripLine, b: TripLine) => over(...span(a), ...span(b));

/**
 * Everything that goes wrong in a day of a rail route: its own trains against each other, and against the company's other routes over the same stops.
 * `others` are the lines of those routes for the day before, the same day and the day after.
 */
export function problems(r: LineRoute, trips: Trip[], line: LineLimits | undefined, others: TripLine[], tracks: (stopId: number) => number): Problem[] {
  const out: Problem[] = [];
  const day = trips.map((t, i) => tripLine(r, t, i));
  if (!day.length || day[0].points.length < 3) return out;
  const more = [...day, ...trips.map((t, i) => tripLine(r, t, i, 1440))];
  day.forEach((a, i) => {
    for (let j = i + 1; j < more.length; j++) {
      const b = more[j];
      if (b.points[0].dep >= span(a)[1]) break; // in order of departure
      const p = meets(b, a, line) ?? catches(a, b, tracks, TRIFLE);
      if (p) out.push(p);
    }
    for (const b of others) {
      if (!near(a, b)) continue;
      const p = catches(a, b, tracks, TRIFLE) ?? catches(b, a, tracks, TRIFLE);
      if (p) out.push(p);
    }
  });
  return out.sort((a, b) => a.time - b.time);
}

/** The departures of a day from the parts of the day and their intervals. The departures of a part follow on from the part before it. The end of the last part is the last departure, if one falls on it */
export function tripsFromBands(bands: Band[]): Trip[] {
  const out: Trip[] = [];
  const parts = [...bands].sort((a, b) => a[0] - b[0]);
  for (const [i, [from, to, every]] of parts.entries()) {
    const end = i === parts.length - 1 ? to + 1 : to;
    if (every <= 0) continue;
    const prev = out[out.length - 1];
    for (let t = prev ? Math.max(from, prev.dep + every) : from; t < end; t += every) out.push({ dep: t });
  }
  // One service day: nothing a full day or more after the first departure
  return out.filter((t) => t.dep < out[0].dep + 1440);
}

/** The same departures as a simple timetable, to go on from */
export const tripsFromSetting = (s: Setting): Trip[] => (s.trips ? s.trips.map((t) => ({ ...t })) : tripMinutes(s).map((dep) => ({ dep })));

/** The latest a departure is moved to keep trains apart (minutes) */
const MOST_SHIFT = 20;
/** Travel times are measured once trains run, and come out a little different: trains of other routes are given this much room (minutes) */
const ROOM = 3;
const moved = (l: TripLine, by: number): TripLine => (by ? { ...l, points: l.points.map((p) => ({ ...p, arr: p.arr + by, dep: p.dep + by })) } : l);

/**
 * Move departures a little later, and let trains wait where a faster one can pass, so that trains do not get in each other's way.
 * What cannot be solved this way stays as it is (the screen shows it as a problem).
 */
export function settle(r: LineRoute, trips: Trip[], line: LineLimits | undefined, others: TripLine[], tracks: (stopId: number) => number): Trip[] {
  const out: Trip[] = [];
  const placed: TripLine[] = [];
  // As planned first, then with room
  const passing = [0, ...Array.from({ length: ROOM }, (_, i) => [-i - 1, i + 1]).flat()].flatMap((by) => others.map((o) => moved(o, by)));
  trips.forEach((t, i) => {
    const least = out.length ? out[out.length - 1].dep + 1 : t.dep;
    const next = trips[i + 1]?.dep ?? Infinity;
    const from = Math.max(t.dep, least);
    let best: Trip = { ...t, dep: from };
    for (let d = 0; d <= MOST_SHIFT && from + d < Math.max(next, from + 1); d++) {
      const l = tripLine(r, { ...t, dep: from + d }, i);
      if (placed.some((p) => near(p, l) && meets(l, p, line))) continue;
      best = { ...t, dep: from + d };
      break;
    }
    // A faster train of another route behind it: wait where that one can pass
    for (let turn = 0; turn < 12; turn++) {
      const l = tripLine(r, best, i);
      const p = passing.map((o) => (near(l, o) ? catches(l, o, tracks) : null)).find((x) => x?.fix);
      if (!p?.fix) break;
      const cand: Trip = { ...best, hold: { ...best.hold, [p.fix.order]: (best.hold?.[p.fix.order] ?? 0) + p.fix.minutes } };
      const c = tripLine(r, cand, i);
      if (placed.some((x) => near(x, c) && meets(c, x, line))) break;
      best = cand;
    }
    out.push(best);
    placed.push(tripLine(r, best, i));
  });
  return out.filter((t) => t.dep < out[0].dep + 1440);
}

/** A part of the day with more trains under way at once than run well: from, to (minutes), and the most of them */
export interface Crowd {
  from: number;
  to: number;
  n: number;
}
/** Parts closer together than this (minutes) are shown as one */
const CLOSE = 30;

/** When more than `most` trains of a route are under way at the same time. Counted like vehiclesNeeded: a train that comes back at a minute can leave again at it */
export function crowded(trips: Trip[], lap: number, most: number): Crowd[] {
  if (!trips.length) return [];
  const own = trips.map((t) => [t.dep, t.dep + (lap + holdUntil(t)) / MIN_TICKS]);
  const days = Math.ceil(Math.max(...own.map(([a, b]) => b - a)) / 1440);
  const steps: [number, number][] = [];
  for (const [a, b] of own) for (let d = -days; d <= 1; d++) steps.push([a + d * 1440, 1], [b + d * 1440, -1]);
  steps.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const start = trips[0].dep;
  const end = start + 1440;
  const out: Crowd[] = [];
  let n = 0;
  steps.forEach(([at, by], i) => {
    n += by;
    const from = Math.max(at, start);
    const to = Math.min(steps[i + 1]?.[0] ?? at, end);
    if (n <= most || to <= from) return;
    const last = out[out.length - 1];
    if (last && from - last.to < CLOSE) Object.assign(last, { to, n: Math.max(last.n, n) });
    else out.push({ from, to, n });
  });
  return out;
}
