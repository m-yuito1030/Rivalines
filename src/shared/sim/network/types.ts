import type { CenterShape } from '../../world/vehicleCenter';
import type { DelaysSave } from './delays';
import { DX8, DY8 } from '../../world/directions';
import type { Mode } from '../../data/models';
import type { StationInfo } from '../../world/stations';
import type { StopForm } from './stopForm';
import type { Service } from './service';
import type { CargoKey } from '../industry/config';
export const DAY_TICKS = 30 * 60 * 10;
/** The game starts at 06:00 */
export const START_TOD = DAY_TICKS / 4;
export const todOf = (tick: number) => (tick + START_TOD) % DAY_TICKS;

export interface Stop {
  id: number;
  name: string;
  kind: Mode;
  /** Tile index */
  idx: number;
  /** Road: the form of the bus stop the player picked (absent: drawn by the road pattern alone) */
  form?: StopForm;
  /** Rail: it is in the subway, not on the surface (a tile can have one of each) */
  under?: boolean;
  x: number;
  y: number;
  /** Total number of people waiting */
  waiting: number;
  /** Destination stop ID -> number of people */
  wait: Map<number, number>;
  /** Fractional remainder of passenger generation */
  frac: number;
  pop: number; // population of the catchment area
  townId: number;
  /** Rail: a multi-tile station (platform count, length, design). Absent for a simple one-tile station */
  station?: StationInfo;
  /** Rail: further platform groups that belong to this station (built later, beside or near it) */
  parts?: StationInfo[];
  /** Rail: a waypoint (no boarding; only for specifying the path) */
  waypoint?: boolean;
  /** Demand of large facilities in the catchment (total in population terms) and their facility IDs */
  fpop?: number;
  facs?: number[];
  /** Cumulative number of people who boarded or alighted (for rankings) */
  traffic?: number;
  /** Development level of the line's surroundings (0 if none) */
  dev?: number;
  /** Multiplayer: the company that built it (account ID). Shared if absent */
  owner?: number;
  /** Other companies (account IDs) allowed to use this stop in a route. The owner grants this per station */
  allow?: number[];
  /** Industry (only when it is on): industries in the catchment (ids), and cargo waiting here by type (separate from passengers) */
  inds?: number[];
  cargo?: Partial<Record<CargoKey, number>>;
}

/** dwell = stop for a fixed time / full = wait until full (up to maxWait) / timed = timetable (period route.period) */
export type OrderKind = 'dwell' | 'full' | 'timed';
/**
 * Conditional order on departure (time, load factor, or waiting count): when leaving this stop, if the condition holds, jump to order `to` (0-based) instead of the next order.
 * kind: load = load factor (%) / wait = people waiting at this stop / tod = time of day (minutes within the day). op: ge = at least / lt = less than
 */
export interface OrderCond {
  kind: 'load' | 'wait' | 'tod';
  op: 'ge' | 'lt';
  value: number;
  to: number;
}
export interface Order {
  /** Conditional jump (otherwise the next order, as usual) */
  cond?: OrderCond;
  stopId: number;
  kind: OrderKind;
  dwell: number; // minimum stop time (ticks)
  maxWait: number; // full: maximum wait (ticks)
  departTod: number; // timed: departure time (ticks within the day)
  /** Pass: run through without stopping (a skipped station of an express). Treated like a waypoint: no boarding and no stop */
  pass?: boolean;
}

export interface Route {
  id: number;
  name: string;
  color: number;
  mode: Mode;
  modelId: string; // model added by the "+ vehicle" button
  /** Fare income today, and income / profit per recent day (yen; for rankings) */
  dayRevenue?: number;
  /** Tolls paid today for running over other companies' roads and tracks, and the same per day as a moving average */
  dayToll?: number;
  toll?: number;
  income?: number;
  profit?: number;
  /** Measured travel time per leg (ticks, indexed by departure order). Used to auto-build a timetable */
  legMeasured?: number[];
  /** Shared-orders group ID (routes with the same value share orders and period; edits propagate to all via syncOrders) */
  shared?: number;
  /** Rail: number of cars of a train added with "+ vehicle" (the model's default if absent). Single-unit models are always 1 car */
  cars?: number;
  /** Timetable period (ticks). E.g. 1 day / 6 hours */
  period: number;
  /** Fare multiplier (1 if absent). Multiplies income directly, and raises or lowers passenger generation at stops */
  fareMul?: number;
  /** Average delay (ticks, exponential moving average) */
  late: number;
  /** Cumulative passengers carried (people who reached their destination) */
  carried?: number;
  orders: Order[];
  /** Multiplayer: the route's owner (company) */
  owner?: number;
  /** Service class (0 local, 1 semi-express, 2 rapid, 3 express, 4 limited express). Used for auto-setting skipped stations and for display */
  rank?: number;
  /** For broadcast (timetable screen): vehicles (id, departure offset) and the travel time to the next stop for each order. Attached by the server */
  vs?: [number, number][];
  legs?: number[];
  /** The simple timetable (interval, first and last departure). While it is set, the orders' own departure times and `period` are not used */
  svc?: Service;
  /** Vehicles of this route that are in the depot now (they are not on the map) */
  rest?: RestVehicle[];
  /** For the screen: how many vehicles are in the depot now, and the share of the last day the route's vehicles spent there */
  restN?: number;
  /** Client: which depots they are in [depot id, how many] (the company's own routes only) */
  restAt?: [number, number][];
  /** Client: vehicles on the line, and how many of them stand still in traffic or at a red signal (the client has only those in view) */
  outN?: number;
  stopN?: number;
  /** Client: how full the vehicles on the line are, in percent (-1 = none on the line) */
  loadPct?: number;
  /** Client: a day's running cost of all its vehicles, had they been on the line all day */
  runCost?: number;
  restShare?: number;
  /** Industry: a freight route. Only freight vehicles run on it, and passengers do not use it */
  freight?: boolean;
}

/**
 * An aircraft's planned path: a polyline in tile coordinates with an altitude on every point (see flightPath.ts).
 * It covers taxiing, the takeoff roll, the climb, the cruise, circling and the landing as one path.
 */
export interface Flight {
  /** A new number for every new path (the screen uses it to know the path changed) */
  id: number;
  /** x, y, z triples: tile coordinates and altitude (0 on the ground, 1 at cruising height) */
  pts: number[];
  /** Speed multiplier for each segment (pts.length / 3 - 1 values) */
  sp: number[];
  /** Cumulative length at each point (cum[0] = 0) */
  cum: number[];
  /** Total length, and how far the aircraft has gone along it */
  dist: number;
  done: number;
}

export type VehicleState = 'move' | 'load' | 'noroute';
export interface Vehicle {
  id: number;
  routeId: number;
  modelId: string;
  mode: Mode;
  order: number; // the order it is at / heading to
  /** Tile indexes (road, air) or rail nodes (rail: see GameMap.node) */
  path: Float64Array;
  pi: number; // current position along path
  t: number; // progress from pi to pi+1, 0..1
  state: VehicleState;
  arrived: number;
  until: number;
  retryAt: number;
  load: number;
  /** Passengers aboard, per destination */
  cargo: Map<number, number>;
  /** Freight vehicle: lots of cargo aboard [cargo type, units, stop loaded at] (load counts them too) */
  freight?: [CargoKey, number, number][];
  cap: number;
  speed: number;
  /** Rail: the nodes from head to tail, and the number of tiles needed */
  trail: number[];
  len: number;
  /** Air: the leg being flown */
  flight: Flight | null;
  /** Facing while stopped (for drawing planes and road vehicles) */
  hx: number;
  hy: number;
  /** Road: the direction it entered the current tile from (used for lane occupancy) */
  dir: number;
  /** Consecutive ticks stuck by congestion or waiting */
  stuck: number;
  /** The path being followed crosses a changed tile (re-search on entering the next tile). A transient mark, not saved */
  replan?: boolean;
  /** Rail: current speed fraction (0-1). Rises gently after departure and falls before a stop (acceleration/deceleration) */
  sf?: number;
  /** Offset of the timetable departure time (ticks). Used to space out vehicles on the same timetable */
  offset: number;
  /** People who boarded / alighted at this stop (reset to 0 on arrival; for display only, not saved) */
  on?: number;
  off?: number;
  /** Rail: number of cars (changes on split / merge) */
  cars: number;
  /** Rail: held (a train split off; does not move until told to depart) */
  hold: boolean;
  /** Told to go back to this vehicle center: it is parked there when it reaches its next station */
  home?: number;
  /** Driving back to this depot between departures, empty (see ServiceOps.goBack), and when it gives up and is put there at once (absolute tick) */
  back?: number;
  backBy?: number;
  /** Rail: index of the last path tile already reserved as a block section */
  resTo: number;
  /** The stop it last stopped at (for fare distance) */
  lastStop?: number;
  /** Latest departure: the order index and time it left (for measuring leg times) */
  from?: number;
  departedAt?: number;
  /** Ticks it stood behind others (traffic, a red signal) since that departure */
  waited?: number;
  /** Simple timetable: the departure from the first stop it is running (absolute tick) */
  trip?: number;
  /** Rail: stopped by a crossing accident until this tick (I-crossing-passengers.md 4.1) */
  haltUntil?: number;
  /** Ticks waited since the last stop, per reason: crossing, jam, signal, accident (I-crossing-passengers.md 5.5). Back to 0 only on arrival */
  wr?: number[];
  /** Timetable routes: ticks it was behind the timetable at its last stop (for the map's delay display; cleared on arrival) */
  lateBy?: number;
  /** Ticks spent in the depot since the last day close (halves the running cost for that time) */
  rested?: number;
}

/** A vehicle of a route with a simple timetable while it is in the depot */
export interface RestVehicle {
  id: number;
  modelId: string;
  cars: number;
  depot: number;
  rested?: number;
  /** The departure it was last checked for, and when it has to leave for it (absolute ticks) */
  trip?: number;
  wakeAt?: number;
}

export interface Depot {
  id: number;
  kind: Mode;
  idx: number;
  /** Rail: it is in the subway, not on the surface */
  under?: boolean;
  x: number;
  y: number;
  name: string;
  owner?: number;
  /** Vehicles bought and parked in the depot's siding (not on any route yet). Only depots with a siding hold stock */
  stock?: StockVehicle[];
  /** A vehicle center (parallel sidings, one train each). (x,y) is its entrance */
  center?: CenterShape;
}

/** A vehicle parked in a depot: it has no route yet (it becomes a real Vehicle when assigned to one) */
export interface StockVehicle {
  id: number;
  modelId: string;
  cars: number;
  /** Vehicle center: which track it is on (0-based) */
  slot?: number;
}

export interface Departure {
  routeId: number;
  vehicleId: number;
  /** Ticks until arrival (0 while stopped) */
  eta: number;
  stopped: boolean;
  /** While stopped: ticks until departure */
  leaveIn: number;
  /** Next destination (the stop name of the next order) */
  toward: string;
}

export interface TransitSave {
  /** 1 = rail positions are nodes (surface and subway apart). Absent in older saves */
  layers?: number;
  nextId: number;
  delivered: number;
  transfers: number;
  stops: (Omit<Stop, 'wait'> & { wait: [number, number][] })[];
  routes: Route[];
  /** Signals: [tile index, direction bits] */
  signals?: [number, number][];
  /** Company-wide stop permissions: [owner, list of companies allowed] */
  grants?: [number, number[]][];
  depots?: Depot[];
  vehicles: (Omit<Vehicle, 'path' | 'cargo'> & { path: number[]; cargo: [number, number][] })[];
  /** Delay records (R-40). Absent in older saves */
  delays?: DelaysSave;
}

/** Timetable period choices */
/** Turning back at a stop: turn back when the forward path is longer than this (tiles) and the turn-back path is at most 1/REVERSE_RATIO of the forward one */
export const REVERSE_MIN_TILES = 16;
export const REVERSE_RATIO = 1.6;

/** Distance to a stop (tiles) at which a train starts to brake */
export const DECEL_TILES = 3;

/** Max entries in the path cache (when exceeded, the oldest tenth is dropped), max entries in the change history, and the margin (tiles) around a change within which paths may be affected */
export const PATH_CACHE_MAX = 60000;

/** For client interpolation: the server state at one point in time */
export interface MirrorState {
  pi: number;
  t: number;
  trail: number[];
  done: number;
  /** Which aircraft path (Flight.id) this state is on (so we do not interpolate across two paths) */
  fid?: number;
}
export interface MirrorSnap {
  path: Float64Array;
  prev: MirrorState | null;
  cur: MirrorState;
  prevAt: number;
  curAt: number;
  /** What the last draw showed (the next glide starts from here) */
  shown?: MirrorState;
}
export const NET_LOG_MAX = 4000;
export const PATH_MARGIN = 24;

export interface PathEntry {
  p: Float64Array | null;
  gen: number;
  /** Bounding rectangle of start, end, and path */
  bx0: number;
  by0: number;
  bx1: number;
  by1: number;
}

/** Service classes: the name, and the fraction of intermediate stops that still stop (the rest are skipped) */
export const RANKS = [
  { name: '普通', keep: 1 },
  { name: '準急', keep: 0.8 },
  { name: '快速', keep: 0.6 },
  { name: '急行', keep: 0.45 },
  { name: '特急', keep: 0.3 },
] as const;

/**
 * Whether this is a straight track a signal can go on. If so, returns its two direction bits [a, b].
 * North-south = (N,S), east-west = (E,W); straight diagonals are NE-SW / SE-NW (directions 4..7)
 */
export function signalPair(r: number): [number, number] | null {
  if ((r & 0xf0) === 0) return (r & 15) === 5 ? [1 << 0, 1 << 2] : (r & 15) === 10 ? [1 << 1, 1 << 3] : null;
  if ((r & 15) !== 0) return null;
  return (r & 0xf0) === 0x50 ? [1 << 4, 1 << 6] : (r & 0xf0) === 0xa0 ? [1 << 5, 1 << 7] : null;
}

export const PERIOD_OPTIONS: [string, number][] = [
  ['1日', DAY_TICKS],
  ['12時間', DAY_TICKS / 2],
  ['6時間', DAY_TICKS / 4],
  ['3時間', DAY_TICKS / 8],
  ['1時間', DAY_TICKS / 24],
  ['30分', DAY_TICKS / 48],
];

/** Relative to `time`, returns the difference (-P/2..P/2) to the nearest scheduled departure of period P */
export function nearestDiff(scheduledTod: number, nowTod: number, P: number): number {
  let d = (((scheduledTod - nowTod) % P) + P) % P;
  if (d > P / 2) d -= P;
  return d;
}

/** Max cars after coupling */
export const MAX_CARS = 20;
export const CAR_LEN = 0.5; // tile length of one rail car
/** Number of tiles a train occupies */
export const trainLen = (cars: number) => Math.ceil(cars * CAR_LEN) + 1;
export const AIR_ALT = 70; // cruising altitude (px)
export const CATCH: Record<Mode, number> = { road: 4, rail: 6, air: 10 };
export const WAIT_CAP: Record<Mode, number> = { road: 300, rail: 1500, air: 3000 };
export const PAX_RATE = 2e-5; // passengers generated per population per tick
export const GEN_EVERY = 20; // interval of passenger generation (ticks)
export const DEFAULT_DWELL: Record<Mode, number> = { road: 50, rail: 100, air: 150 };
export const ROUTE_COLORS = [0xe0533d, 0x3d8fe0, 0x4bb36a, 0xe0b83d, 0xa65fd6, 0x3dc7c0, 0xe07a9a, 0x8a8f96];
export const KIND_INDEX: Record<Mode, number> = { road: 0, rail: 1, air: 2 };
export const KIND_NAME: Record<Mode, string> = { road: 'バス停', rail: '駅', air: '空港' };

/** A point of a train: x, y, whether it is in the subway, and whether it is on a bridge deck over other tracks */
export type TrainPoint = [x: number, y: number, under: boolean, over?: boolean];

export function dirBetween(a: number, b: number, size: number): number {
  // a and b may be rail nodes (see GameMap.node): only their tiles matter here
  const dx = (b % size) - (a % size);
  const dy = (Math.floor(b / size) % size) - (Math.floor(a / size) % size);
  for (let d = 0; d < 8; d++) if (DX8[d] === dx && DY8[d] === dy) return d;
  return -1;
}

/** Scale a 24-hour shape so that its hours add up to `total` */
const hoursSumTo = (shape: number[], total: number): readonly number[] => {
  const s = shape.reduce((a, b) => a + b, 0);
  return shape.map((v) => (v * total) / s);
};
/**
 * How many people set out in each hour of the day, against an even spread (R-38). Residents (homes) and office workers are counted apart, and weekdays apart from holidays.
 * Homes on a weekday: the busiest hours are 7 and 8 in the morning. This is the table from before v3, so a weekday's total stays the same.
 */
export const RESIDENT_WEEKDAY: readonly number[] = [0.2, 0.1, 0.1, 0.1, 0.2, 0.5, 1.3, 1.9, 1.9, 1.3, 1, 1, 1, 1, 1, 1, 1, 1.8, 1.8, 1.6, 1.2, 1, 1, 1];
const HOURS_TOTAL = RESIDENT_WEEKDAY.reduce((a, b) => a + b, 0);
/** Homes on a holiday: a lower morning peak and more people out from 10 to 17. The same daily total as a weekday */
export const RESIDENT_HOLIDAY = hoursSumTo([0.4, 0.25, 0.2, 0.2, 0.2, 0.3, 0.5, 0.9, 1.1, 1.3, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.4, 1.3, 1.2, 1.1, 1, 0.8, 0.6], HOURS_TOTAL);
/** Offices on a weekday: the busiest hours are 17 to 19 (going home); few in the morning. The same daily total as homes */
export const OFFICE_WEEKDAY = hoursSumTo([0.2, 0.15, 0.15, 0.15, 0.15, 0.2, 0.4, 0.6, 0.8, 0.9, 1, 1, 1.2, 1, 1, 1, 1.2, 2.6, 2.8, 2.2, 1.4, 0.9, 0.6, 0.4], HOURS_TOTAL);
/** Share of a weekday's passengers that an office stop keeps on a holiday (decided by the user: 40%) */
export const OFFICE_HOLIDAY_SHARE = 0.4;
/** Offices on a holiday: few all day, 40% of a weekday in total. No hour goes below a tenth of homes' weekday noon, so a 24-hour timetable still has riders at night */
export const OFFICE_HOLIDAY = hoursSumTo(
  [0.15, 0.12, 0.12, 0.12, 0.12, 0.15, 0.3, 0.4, 0.5, 0.55, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.65, 0.7, 0.65, 0.55, 0.45, 0.35, 0.25, 0.2],
  HOURS_TOTAL * OFFICE_HOLIDAY_SHARE,
);
/** Weather multiplier on residents and office workers (facility visitors have their own). Provisional */
export const WEATHER_PAX = { sunny: 1, cloudy: 1, rain: 1.05, snow: 0.95 } as const;
/** Hour of the day (0..23) at a tick */
export const hourOf = (tick: number): number => Math.floor((todOf(tick) / DAY_TICKS) * 24);
/** Calendar day at a tick (the same count as the facility demand and the calendar) */
export const dayOf = (tick: number): number => Math.floor((tick + START_TOD) / DAY_TICKS);
/** Time bands for where passengers go: 0 morning (6-10), 1 daytime (10-16), 2 evening (16-20), 3 night (20-6) */
export const BANDS = 4;
export const bandOf = (hour: number): number => (hour >= 6 && hour < 10 ? 0 : hour >= 10 && hour < 16 ? 1 : hour >= 16 && hour < 20 ? 2 : 3);
