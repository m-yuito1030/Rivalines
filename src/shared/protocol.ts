/** Multiplayer protocol types (shared by the server and the client) */
import type { DragTool } from './world/buildApply';
import type { StationOptions } from './world/stations';
import type { Mode } from './data/models';
import type { Band, LineLimits, Trip } from './sim/network/service';
import type { StopForm } from './sim/network/stopForm';
import type { NewFacilityType } from './world/facilities';
import type { PactState } from './sim/economy/pacts';
import type { WeeklyState } from './sim/economy/weekly';
import type { GovInfo } from './sim/economy/government';
import type { AiKind, AiStyle } from './sim/economy/aiCompanies';
// ===== v3: 束ごとの区切り。各束は自分の区切りの中に型の読み込み(`src/shared/protocol/<名前>.ts`)を1行だけ足す(00-interfaces 7章) =====
// --- 束 A ---
import type { CompanyHistoryMsg, FiscalHistoryMsg } from './protocol/history';
// --- 束 B ---
import type { NoticeAckMsg, NoticesMsg } from './protocol/notices';
// --- 束 C ---
// --- 束 D ---
// --- 束 E ---
// --- 束 F ---
import type { BuildCenterCmd } from './protocol/center';
// --- 束 G ---
// --- 束 H ---
// --- 束 I ---
import type { FrameCrossings } from './protocol/crossing';
import type { FrameEvents } from './protocol/events';
import type { RouteDelayMsg, SetDelayOverlayMsg, VehDelayField } from './protocol/delay';
// --- 束 J ---
// --- 束 K ---
import type { InitBuild } from './protocol/build';
import type { InitInstall, InstallGuideSeenMsg } from './protocol/install';
// --- 束 M ---
// ===== ここまで =====
export type Pt = { x: number; y: number };

/** Kinds of elements to demolish */
export interface BulldozeKinds {
  road: boolean;
  rail: boolean;
  signal: boolean;
  /** Stops of stations, bus stops, and airports (a station disappears as a whole) */
  stop: boolean;
  depot: boolean;
  waypoint: boolean;
  /** Bridges and tunnels */
  span: boolean;
  /** Town buildings */
  building: boolean;
  airport: boolean;
  /** Subway track (the company's own) */
  subway?: boolean;
}

/** Tools that place one tile at a time */
export type PlaceTool =
  'stop' | 'substation' | 'station' | 'depot' | 'waypoint' | 'signal' | 'airport' | 'stadium' | 'amusement' | 'mall' | 'park' | 'department' | 'hotel' | NewFacilityType;

/** Route, order, and vehicle operations that need only the owner's confirmation (method names on Transit) */
export const TX_METHODS = [
  'removeRoute',
  'moveOrder',
  'insertOrder',
  'removeOrder',
  'shareRoute',
  'unshareRoute',
  'autoTimetable',
  'removeVehicle',
  'removeResting',
  'removeDepot',
  'splitTrain',
  'departHeld',
  'coupleTrains',
] as const;
export type TxMethod = (typeof TX_METHODS)[number];

/** Answer to `servicePlan` */
export interface ServicePlan {
  /** One lap (ticks), and the planned departure at each order (ticks after leaving the first stop) */
  lap: number;
  at: number[];
  /** The same lap driven with less of a margin (see runsTight) */
  tight: { lap: number; at: number[] };
  /** Vehicles the route has, and the company's parked ones it could use */
  have: number;
  stock: number;
  /** Rail: where trains of the route cannot pass each other (absent: they always can) */
  line?: LineLimits;
  /** Price of one more vehicle, and why none can be added (absent: it can) */
  price: number;
  blocked?: string;
}

export type Cmd =
  // ===== v3: 束ごとの区切り。各束は自分の区切りの中に`| 型`を1行だけ足す(00-interfaces 7章) =====
  // --- 束 A ---
  // --- 束 B ---
  // --- 束 C ---
  // --- 束 D ---
  // --- 束 E ---
  // --- 束 F ---
  | BuildCenterCmd
  // --- 束 G ---
  // --- 束 H ---
  // --- 束 I ---
  // --- 束 J ---
  // --- 束 K ---
  // --- 束 M ---
  // ===== v2 からあるもの =====
  /** z: for the subway tool, the depth (1-4) at the start and at the end of the line */
  | { t: 'build'; tool: DragTool; a: Pt; b: Pt; z?: [number, number] }
  | {
      t: 'place';
      tool: PlaceTool;
      x: number;
      y: number;
      opts?: StationOptions;
      /** For stations: the id of a nearby station of the company that the new platforms become part of (a station they touch is always joined) */
      join?: number;
      /** For an underground station: the depth (1-4) used where no subway track exists yet */
      z?: number;
      /** For depots: which kind when the tile could be either (a street above a subway) */ kind?: Mode;
      /** For depots, waypoints, and signals: in the subway (true) or on the surface (false). Left out: the surface if there is rail there */
      under?: boolean;
      /** For bus stops: the form (see sim/network/stopForm.ts). Left out: drawn by the road pattern alone */
      stopForm?: StopForm;
      fac?: { design: number; size: 'S' | 'M' | 'L' };
      air?: { size: 'S' | 'M' | 'L' | 'H'; axis: 'x' | 'y'; design?: number };
    }
  /** under: for a rail stop, whether the player is looking at the subway (a tile can have a station on each) */
  | { t: 'ensureStop'; x: number; y: number; kind: Mode; under?: boolean }
  /** freight: a freight route (only in worlds with industry) */
  | { t: 'routeCreate'; stops: number[]; freight?: boolean }
  | { t: 'tx'; m: TxMethod; a: number[] }
  | { t: 'routeSet'; routeId: number; patch: { name?: string; modelId?: string; cars?: number; period?: number; fareMul?: number } }
  | { t: 'orderSet'; routeId: number; index: number; patch: Record<string, unknown> }
  | { t: 'rename'; kind: 'stop' | 'depot' | 'facility'; id: number; name: string }
  | { t: 'buyVehicle'; depotId?: number; routeId: number; modelId: string; cars: number }
  /** Buy a vehicle into a depot's siding (no route yet) / send a parked vehicle out onto a route */
  | { t: 'buyStock'; depotId: number; modelId: string; cars: number }
  | { t: 'assignStock'; depotId: number; stockId: number; routeId: number }
  /** Add (+1) or take up (-1) one track of a vehicle center */
  | { t: 'centerTracks'; depotId: number; delta: 1 | -1 }
  /** Send a train back to the nearest vehicle center with a free track (it goes in at its next station) */
  | { t: 'toDepot'; vehicleId: number }
  | { t: 'gift'; to: number; amount: number }
  /** Stop permissions: per station (stopAllow) / company-wide (companyAllow). Only the owner can set them */
  | { t: 'stopAllow'; stopId: number; who: number; allow: boolean }
  | { t: 'companyAllow'; who: number; allow: boolean }
  /** Advertising: run it for the company's own facility (once per period per facility) */
  | { t: 'ad'; facilityId: number; kind: 'news' | 'sns' | 'tv' }
  /** A facility's price level (0 = cheapest to 4 = luxury) */
  | { t: 'facPrice'; facilityId: number; level: number }
  /** Raise a facility's grade by one / renovate it */
  | { t: 'facUpgrade'; facilityId: number }
  | { t: 'facRenovate'; facilityId: number }
  /** Redesign: change a built facility to another design at the same size (costs money) */
  | { t: 'facRedesign'; facilityId: number; design: number }
  /** Demolish by element: within a rectangle (the dragged area), demolish only the chosen kinds of element */
  /** under: only underground things (the subway track, and the stations and depots on it): used by the underground view's demolition */
  | { t: 'bulldoze'; a: Pt; b: Pt; kinds: BulldozeKinds; under?: boolean }
  /** Line development: raise the development level of the company's own stop by one */
  | { t: 'develop'; stopId: number }
  /** Pacts (through-running agreements): propose, accept, refuse, dissolve (withdraw) */
  | { t: 'pact'; op: 'propose' | 'accept' | 'reject' | 'cancel'; to?: number; id?: number; discount?: number }
  /** Lay signals: on a straight track from start to end, place one-way signals in the drag direction every `interval` tiles */
  | { t: 'signalLine'; a: Pt; b: Pt; interval: number; under?: boolean }
  /** Replace all of a route's vehicles with the route's default model and car count (old vehicles are traded in at 50% of valuation) */
  | { t: 'routeReplace'; routeId: number }
  /** The planned path ahead of a vehicle (for display; read-only) */
  | { t: 'vehPlan'; id: number }
  /** Timetable: offset a train's departure time (ticks) / duplicate a route / bulk-set the service frequency / apply a suggestion (delay departures from order index onwards) */
  | { t: 'vehOffset'; id: number; offset: number }
  | { t: 'routeClone'; routeId: number; reverse: boolean; shiftMin: number }
  /** The simple timetable: a departure every `interval` minutes from `first` to `last` (minutes after midnight, past 1440 for after midnight; null = around the clock). Buys the vehicles it takes, for `cost` at most (the price the player was shown) */
  | { t: 'routeService'; routeId: number; interval: number; first: number; last: number | null; cost?: number }
  /** The detailed timetable: every departure of the day, and the parts of the day they were made from. Buys the vehicles it takes, for `cost` at most */
  | { t: 'routeTrips'; routeId: number; trips: Trip[]; bands?: Band[]; cost?: number }
  /** What the timetable screen needs to preview a setting (data: ServicePlan) */
  | { t: 'servicePlan'; routeId: number }
  /** Service class: auto-set the skipped stations (copy = do not change the original route, but create a duplicate as that class, shifted by startShiftMin minutes) */
  | { t: 'routeRank'; routeId: number; rank: number; copy: boolean; shiftMin?: number }
  | { t: 'orderShift'; routeId: number; from: number; delta: number }
  | {
      t: 'fin';
      /** `hire`: hire `amount` people from the applicants. `auto-hire`: amount 1 = on, 0 = off. `train`: train the whole staff now. `budget-hire` and `budget-edu` were removed in v3 (refused with a reason) */
      op: 'borrow' | 'repay' | 'payout' | 'train' | 'hire' | 'auto-hire' | 'budget-hire' | 'budget-ad' | 'budget-edu' | 'acquire' | 'sell';
      amount?: number;
      id?: number;
    };

export interface CmdResult {
  ok: boolean;
  msg?: string;
  /** The ID of the stop, route, etc. that was created */
  id?: number;
  /** Result data (e.g. a route plan) */
  data?: unknown;
}

export interface ReleaseState {
  seen: number;
  latest: number;
}

/** Client -> server */
export type ClientMsg =
  // ===== v3: 束ごとの区切り。各束は自分の区切りの中に`| 型`を1行だけ足す(00-interfaces 7章) =====
  // --- 束 A ---
  | FiscalHistoryMsg
  | CompanyHistoryMsg
  // --- 束 B ---
  | NoticeAckMsg
  // --- 束 C ---
  // --- 束 D ---
  // --- 束 E ---
  // --- 束 F ---
  // --- 束 G ---
  // --- 束 H ---
  // --- 束 I ---
  | RouteDelayMsg
  | SetDelayOverlayMsg
  // --- 束 J ---
  // --- 束 K ---
  | InstallGuideSeenMsg
  // --- 束 M ---
  // ===== v2 からあるもの =====
  | { type: 'readRelease'; id: number }
  | { type: 'cmd'; req: number; cmd: Cmd }
  | { type: 'profile'; req: number; company: string; bio: string; color: number }
  | { type: 'report'; req: number; target: number; reason: string }
  | { type: 'chat'; req: number; text: string }
  | { type: 'view'; x0: number; y0: number; x1: number; y1: number };

/** Lightweight vehicle data needed for drawing (the path is sent separately, only when it changes) */
export interface FlightMsg {
  id: number;
  done: number;
  dist?: number;
  pts?: number[];
  sp?: number[];
}

export interface VehMsg extends VehDelayField {
  id: number;
  routeId: number;
  modelId: string;
  mode: Mode;
  order: number;
  pi: number;
  t: number;
  state: 'move' | 'load' | 'noroute';
  load: number;
  cap: number;
  speed: number;
  trail: number[];
  len: number;
  /** An aircraft's path: the whole path (pts, sp, dist) is sent once when it changes, afterwards only { id, done } */
  flight: FlightMsg | null;
  hx: number;
  hy: number;
  dir: number;
  stuck: number;
  cars: number;
  hold: boolean;
  resTo: number;
  /** When it leaves the stop it stands at (tick) */
  until: number;
  /** People who boarded / alighted at this stop */
  on: number;
  off: number;
  /** Driving back to this depot (0 = in service) */
  back: number;
  /** Attached only when the path changed (including the first time) */
  path?: number[];
}

/**
 * A vehicle in a frame: the id, plus only the fields that differ from what this client was last sent (all of them the first time, and at every FULL_VEH_EVERY-th frame).
 * The client keeps the last value of each field it has not been sent again
 */
export type VehDelta = Pick<VehMsg, 'id'> & Partial<VehMsg>;

/** Every this many frames, all fields of all vehicles are sent again (a safety net: a client that missed something heals itself) */
export const FULL_VEH_EVERY = 150;

/** One tile: [index, road, rail, span, air, building, owner, infraOwner, terraform height (-1 = none), under construction (1 = yes), subway, subwayOwner, bridge deck over other tracks, its owner] */
export type TileRec = [number, number, number, number, number, number, number, number, number, number, number, number, number, number];

/** Summary of the company's own vehicles for the list (including out-of-view ones). [id, routeId, modelId, mode, x, y, state (0 moving, 1 stopped, 2 no route, 3 held), load %, car count] */
export type MyVeh = [number, number, string, Mode, number, number, number, number, number];

export interface PlayerInfo {
  id: number;
  name: string;
  /** Company name (the account name if unset) and profile */
  company: string;
  bio: string;
  color: number;
  online: boolean;
  /** A computer-run company (no account: cannot be sent money, reported, or granted access), with what it specializes in and how it plays */
  ai?: { kind: AiKind; style: AiStyle };
  marketCap: number;
  price: number;
  netWorth: number;
  profit: number;
  passengers: number;
  /** Cumulative sales - expenses (for the weekly ranking) */
  profitTotal: number;
}

/** One public chat message. from = the account ID of the sender */
export interface ChatMsg {
  id: number;
  from: number;
  name: string;
  text: string;
  at: number;
}

/** A company as shown to people watching without logging in */
export interface WatchCompany {
  id: number;
  name: string;
  color: number;
  vehicles: number;
  online: boolean;
  ai: boolean;
}

/** Where the watch camera is: on a vehicle, or (when there is none) on a place */
export interface WatchShot {
  x: number;
  y: number;
  vehicle: number | null;
  company: number | null;
  route: string | null;
  town: string | null;
  /** A slow look across a town from further away, instead of following a vehicle */
  wide?: boolean;
}

/** One of the biggest towns, for the stream's ranking */
export interface WatchTown {
  name: string;
  pop: number;
}

/** Changes to a list of objects with ids. up: the changed fields of an object (all of them when it is new), and the names of the fields it no longer has */
export interface TableDelta {
  up: [fields: { id: number } & Record<string, unknown>, unset?: string[]][];
  del: number[];
}
export interface StructDelta {
  nextId?: number;
  routes?: TableDelta;
  stops?: TableDelta;
  depots?: TableDelta;
  signals?: [number, number][];
  grants?: [number, number[]][];
}

export type ServerMsg =
  // ===== v3: 束ごとの区切り。各束は自分の区切りの中に`| 型`を1行だけ足す(00-interfaces 7章) =====
  // --- 束 A ---
  // --- 束 B ---
  | NoticesMsg
  // --- 束 C ---
  // --- 束 D ---
  // --- 束 E ---
  // --- 束 F ---
  // --- 束 G ---
  // --- 束 H ---
  // --- 束 I ---
  // --- 束 J ---
  // --- 束 K ---
  // --- 束 M ---
  // ===== v2 からあるもの =====
  /** First message to a watcher (no account) */
  | { type: 'watchinit'; world: { size: number; seed: number }; version: string }
  /** About once a second to a watcher. next = where the camera cuts to soon (null = not decided yet). players = people playing now (0 = the world is standing still) */
  | {
      type: 'watch';
      tick: number;
      shot: WatchShot;
      next: { x: number; y: number; wide?: boolean } | null;
      pick: number | null;
      companies: WatchCompany[];
      towns?: WatchTown[];
      players: number;
    }
  | { type: 'chat'; msg: ChatMsg }
  /** On connect, the recent messages (newest last) */
  | { type: 'chatlog'; list: ChatMsg[] }
  /** A new announcement has been posted (the client fetches /api/announcements) */
  | { type: 'notice' }
  /** industry: the world has industry turned on (freight routes, cargo, industries on the map) */
  | ({
      type: 'init';
      releases?: ReleaseState;
      you: string;
      id: number;
      world: { size: number; seed: number };
      tick: number;
      start: Pt | null;
      version?: string;
      industry?: boolean;
    } & InitBuild &
      InitInstall)
  /** earn: amounts earned by the company's own vehicles [vehicle id, yen]; facEarn: amounts earned by its own facilities [facility id, yen] (so the screen can show them above whatever earned) */
  | ({ type: 'frame'; tick: number; veh: VehDelta[]; gone: number[]; tiles: TileRec[]; earn?: [number, number][]; facEarn?: [number, number][] } & FrameCrossings & FrameEvents)
  | { type: 'chunk'; cx: number; cy: number; tiles: number[][]; edits: [number, number][] }
  /** On connecting: every route, stop, depot, and signal */
  | { type: 'struct'; nextId: number; routes: unknown[]; stops: unknown[]; depots: unknown[]; signals: [number, number][]; grants?: [number, number[]][] }
  /** Only what changed since the structure this client was last sent (a part that is absent has not changed) */
  | ({ type: 'structd' } & StructDelta)
  | {
      type: 'misc';
      routeStats: number[][];
      /** The company's own vehicles waiting in depots: [route id, depot id, how many] */
      resting?: [number, number, number][];
      myVehicles: MyVeh[];
      tick: number;
      company: unknown;
      rating: unknown;
      delivered: number;
      transfers: number;
      waiting: [number, number][];
      players: PlayerInfo[];
      online: string[];
      pacts: PactState;
      weekly: WeeklyState;
      /** The government: the current and next national policy, the stance, the treasury, and this company's standing */
      gov?: GovInfo;
      /** The latest news about the towns (district plans, rebuilding, population marks) */
      news?: import('./world/districts').TownNews[];
      /** Industry (only in worlds with it): industries around the view, and cargo waiting at stops [stop id, ore, steel, goods] */
      ind?: import('./sim/industry/types').IndustryView[];
      cargoWait?: [number, number, number, number][];
    }
  | { type: 'towns'; towns: unknown[] }
  | { type: 'fac'; facilities: unknown[] }
  /** Only what changed since the previous facility version: facilities that are new or changed (by id), and ids that are gone */
  | { type: 'facd'; up: unknown[]; del: number[] }
  | { type: 'res'; req: number; res: CmdResult };
