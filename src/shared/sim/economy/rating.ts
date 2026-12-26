import type { GameMap } from '../../world/gameMap';
import { DAY_TICKS, type Transit, WAIT_CAP } from '../network/transit';

/** Company rating: a score of 0-100 and its breakdown (each 0-1) */
export interface RatingParts {
  /** Share of the towns' population that falls within the catchment of an operating stop */
  coverage: number;
  /** Few people waiting (waiting at stops / half the cap) */
  waiting: number;
  /** No congestion or stalls (share of stalled vehicles) */
  flow: number;
  /** Punctuality (average delay against the timetable) */
  punctual: number;
  /** Enough skilled staff for everything the company runs (see staff.ts), and staff training */
  staff: number;
  /** Efficient operation: vehicles well loaded, routes in the black */
  efficiency: number;
  /** How many stops and vehicles went (almost) unused over the last weeks (each costs rating points, see IDLE_PENALTY_MAX) */
  idleStops: number;
  idleVehicles: number;
}
export interface RatingState {
  score: number;
  /** The worst state: no new development allowed (with hysteresis) */
  locked: boolean;
  parts: RatingParts;
  /** Usage counters taken some weeks apart (a = older, b = newer), to see what went unused in between */
  snaps?: { a?: UsageSnap; b?: UsageSnap };
}

/** Cumulative people at each stop and passengers carried on each route at one moment: [id, count][] */
export interface UsageSnap {
  at: number;
  stops: [number, number][];
  routes: [number, number][];
}

/** What a company's staff looks like (computed by the caller from the company's own staff, skill and training) */
export interface StaffQuality {
  /** Skill-weighted share of the needed staff that is there (0..1) */
  ratio: number;
  /** Staff training level (0..5) */
  training: number;
  /** Average skill of the staff (0..100). Left out: counts as fully skilled */
  skill?: number;
}

/** Weights of the parts in the target score (each set sums to 1). Timetabled routes add punctuality */
export const RATING_WEIGHTS = {
  withTimetable: { coverage: 0.2, waiting: 0.2, flow: 0.2, punctual: 0.15, staff: 0.15, efficiency: 0.1 },
  withoutTimetable: { coverage: 0.25, waiting: 0.25, flow: 0.25, punctual: 0, staff: 0.15, efficiency: 0.1 },
} as const;
/** Staff score: the staff ratio counts for STAFF_BASE, the skill for STAFF_SKILL and each training level for STAFF_PER_TRAINING (the three sum to 1 at best) */
export const STAFF_BASE = 0.6;
export const STAFF_SKILL = 0.25;
export const STAFF_PER_TRAINING = 0.03;
/** A vehicle carrying at least this share of its seats counts as fully used */
export const GOOD_LOAD = 0.6;
/** The most points taken off for unused stops and vehicles (when all of them are unused) */
export const IDLE_PENALTY_MAX = 15;
/** The window (days) a stop or route is judged over, and the least people it must have moved in it to count as used */
export const IDLE_DAYS = 14;
export const IDLE_MIN_PEOPLE = 5;

export const RATING_START = 65;
/** Below this score the rating is "worst" (no development); it is lifted at LOCK_RELEASE and above */
export const LOCK_BELOW = 15;
export const LOCK_RELEASE = 25;
export const RATING_NAMES: [number, string][] = [
  [15, '最悪'],
  [35, '悪い'],
  [55, '普通'],
  [75, '良い'],
  [101, '優良'],
];
export const ratingName = (score: number): string => RATING_NAMES.find(([lim]) => score < lim)![1];

export const newRating = (): RatingState => ({
  score: RATING_START,
  locked: false,
  parts: { coverage: 0, waiting: 1, flow: 1, punctual: 1, staff: 1, efficiency: 1, idleStops: 0, idleVehicles: 0 },
});

/** Who the rating is for: one company (its own stops, routes and vehicles) or, without an owner, everything (single player) */
export interface RatingScope {
  ownerId?: number;
  /** The company's staff. Left out: staff counts as fully there (used by callers that do not model staff) */
  staff?: StaffQuality;
  /** The older usage snapshot, to find what went unused since. Left out: nothing is judged unused */
  since?: UsageSnap;
}

const mineStop = (s: { owner?: number }, scope: RatingScope) => scope.ownerId === undefined || s.owner === scope.ownerId;

/** Stops that are operating (served by a route that has vehicles) */
export function activeStopIds(t: Transit, scope: RatingScope = {}): Set<number> {
  const routesWithVehicles = new Set([...t.fleet()].map((v) => v.routeId));
  const out = new Set<number>();
  for (const r of t.routes.values()) {
    if (!routesWithVehicles.has(r.id) || (scope.ownerId !== undefined && r.owner !== scope.ownerId)) continue;
    for (const o of r.orders) if (!o.pass && !t.stops.get(o.stopId)?.waypoint) out.add(o.stopId);
  }
  return out;
}

/** The usage counters now (people moved at each stop, passengers carried on each route) */
export function takeUsage(t: Transit, tick: number): UsageSnap {
  return {
    at: tick,
    stops: [...t.stops.values()].filter((s) => !s.waypoint).map((s) => [s.id, s.traffic ?? 0]),
    routes: [...t.routes.values()].map((r) => [r.id, r.carried ?? 0]),
  };
}

/**
 * Stops and vehicles that moved (almost) nobody since `since`. A stop or route that did not exist then is new and gets a grace period.
 * Vehicles are counted per route: all vehicles of a route that carried nobody are unused
 */
export function idleCounts(t: Transit, scope: RatingScope): { stops: number; stopsOf: number; vehicles: number; vehiclesOf: number } {
  const out = { stops: 0, stopsOf: 0, vehicles: 0, vehiclesOf: 0 };
  const since = scope.since;
  if (!since) return out;
  const stopBefore = new Map(since.stops);
  const routeBefore = new Map(since.routes);
  for (const s of t.stops.values()) {
    if (s.waypoint || !mineStop(s, scope)) continue;
    const was = stopBefore.get(s.id);
    if (was === undefined) continue;
    out.stopsOf++;
    if ((s.traffic ?? 0) - was < IDLE_MIN_PEOPLE) out.stops++;
  }
  for (const v of t.fleet()) {
    const r = t.routes.get(v.routeId);
    if (!r || (scope.ownerId !== undefined && r.owner !== scope.ownerId)) continue;
    const was = routeBefore.get(r.id);
    if (was === undefined) continue;
    out.vehiclesOf++;
    if ((r.carried ?? 0) - was < IDLE_MIN_PEOPLE) out.vehicles++;
  }
  return out;
}

/** From the current situation, work out the target score (0-100) and the breakdown. Null (neutral) if nothing operates */
export function measureRating(map: GameMap, t: Transit, scope: RatingScope = {}): { target: number; parts: RatingParts } | null {
  const active = activeStopIds(t, scope);
  const vehicles = scope.ownerId === undefined ? t.vehicles : t.vehicles.filter((v) => t.routes.get(v.routeId)?.owner === scope.ownerId);
  if (active.size === 0 || vehicles.length === 0) return null;
  const routes = [...t.routes.values()].filter((r) => scope.ownerId === undefined || r.owner === scope.ownerId);
  const totalPop = map.towns.reduce((s, x) => s + x.pop, 0) || 1;
  let servedPop = 0;
  let waitFrac = 0;
  for (const id of active) {
    const s = t.stops.get(id);
    if (!s) continue;
    servedPop += s.pop;
    waitFrac += Math.min(1, s.waiting / (WAIT_CAP[s.kind] * 0.5));
  }
  const coverage = Math.min(1, servedPop / (totalPop * 0.6));
  const waiting = 1 - waitFrac / active.size;
  const stuck = vehicles.filter((v) => v.stuck > 20).length;
  const flow = Math.max(0, 1 - (stuck / vehicles.length) * 2);
  let lateSum = 0;
  let lateN = 0;
  for (const r of routes) {
    if (r.svc || r.orders.some((o) => o.kind === 'timed')) {
      lateSum += r.late;
      lateN++;
    }
  }
  const punctual = lateN ? Math.max(0, 1 - lateSum / lateN / (DAY_TICKS / 24)) : 1;
  // Staff: enough skilled people, and training on top (5 levels reach 1)
  const staff = scope.staff ? Math.min(1, scope.staff.ratio * STAFF_BASE + (STAFF_SKILL * (scope.staff.skill ?? 100)) / 100 + STAFF_PER_TRAINING * scope.staff.training) : 1;
  // Efficiency: vehicles carry a good share of their seats, and routes are not losing money
  let loadSum = 0;
  let loadN = 0;
  for (const v of vehicles) {
    if (v.cap > 0) {
      loadSum += Math.min(1, v.load / v.cap / GOOD_LOAD);
      loadN++;
    }
  }
  const loadScore = loadN ? loadSum / loadN : 1;
  const inTheBlack = routes.length ? routes.filter((r) => (r.profit ?? 0) >= 0).length / routes.length : 1;
  const efficiency = 0.6 * loadScore + 0.4 * inTheBlack;
  const idle = idleCounts(t, scope);
  const w = lateN ? RATING_WEIGHTS.withTimetable : RATING_WEIGHTS.withoutTimetable;
  const base = 100 * (w.coverage * coverage + w.waiting * waiting + w.flow * flow + w.punctual * punctual + w.staff * staff + w.efficiency * efficiency);
  const idleShare = ((idle.stopsOf ? idle.stops / idle.stopsOf : 0) + (idle.vehiclesOf ? idle.vehicles / idle.vehiclesOf : 0)) / 2;
  const target = Math.max(0, base - IDLE_PENALTY_MAX * idleShare);
  return { target, parts: { coverage, waiting, flow, punctual, staff, efficiency, idleStops: idle.stops, idleVehicles: idle.vehicles } };
}

/** Rotate the usage snapshots: every half window the newer one becomes the older one, so `a` is always between half a window and a window old */
export function rotateUsage(r: RatingState, t: Transit, tick: number): void {
  const half = (IDLE_DAYS * DAY_TICKS) / 2;
  const snaps = (r.snaps ??= {});
  if (!snaps.b) snaps.b = takeUsage(t, tick);
  else if (tick - snaps.b.at >= half) {
    snaps.a = snaps.b;
    snaps.b = takeUsage(t, tick);
  }
}

/** Update the rating once (approach the target gradually). While nothing operates, it drifts slowly back to neutral (60) */
export function stepRating(r: RatingState, map: GameMap, t: Transit, creditPenalty = 0, scope: RatingScope = {}, tick = 0): void {
  rotateUsage(r, t, tick);
  const m = measureRating(map, t, { ...scope, since: r.snaps?.a });
  // Every vehicle is in the depot for the night: nothing to judge until the first departure
  if (!m && activeStopIds(t, scope).size) return;
  // Negative funds hurt credit (up to 20 points)
  const target = Math.max(0, (m ? m.target : 60) - creditPenalty);
  if (m) r.parts = m.parts;
  r.score = Math.max(0, Math.min(100, r.score * 0.85 + target * 0.15));
  if (r.score < LOCK_BELOW) r.locked = true;
  else if (r.score >= LOCK_RELEASE) r.locked = false;
}
