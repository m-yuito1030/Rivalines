import type { StructDelta } from '../../protocol';
import { CenterOps } from './centerOps';
import { centerTile, centerTiles, removeCenterTiles } from '../../world/vehicleCenter';
import { SignalSystem } from './signalSystem';
import { type CrossingAccident, Crossings } from './crossings';
import { Delays } from './delays';
import { TrainOps } from './trainOps';
import { OrderEditor } from './orderEditor';
import { Schedule } from './schedule';
import { nextTrip } from './service';
import { REST_EVERY, ServiceOps } from './serviceOps';
import { FREIGHT_MODELS, type Mode, type VehicleModel, aircraftClass, clampCars, defaultModel, freightMismatch, legacyCarsOf, modelOf } from '../../data/models';
import { CONN, DX8, DY8, sharpTurn } from '../../world/directions';
import { type StopForm, canPlaceForm } from './stopForm';
import type { GameMap } from '../../world/gameMap';
import { AirTraffic } from './airTraffic';
import { airportAt, findTerminal } from '../../world/airports';
import { airportTakes } from '../../world/airportLayout';
import { disconnectRail } from '../../world/rails';
import { SPAN_VIADUCT } from '../../world/spans';
import { makeRng } from '../../world/towns';
import {
  JOIN_RANGE,
  type StationInfo,
  type StationOptions,
  allStationTiles,
  layStationTracks,
  layUnderStationTracks,
  planStation,
  planSubStation,
  stationGap,
  stationParts,
  stationTile,
  stationTiles,
} from '../../world/stations';
import { removeSubwayTile } from '../../world/subway';
import { Router } from './routing';
import {
  DAY_TICKS,
  DEFAULT_DWELL,
  Departure,
  Depot,
  GEN_EVERY,
  KIND_INDEX,
  KIND_NAME,
  MirrorSnap,
  OrderCond,
  PATH_CACHE_MAX,
  PathEntry,
  ROUTE_COLORS,
  Route,
  Stop,
  StockVehicle,
  TransitSave,
  type TrainPoint,
  Vehicle,
  dirBetween,
  todOf,
  trainLen,
} from './types';
import { MirrorSync } from './mirrorSync';
import { PathPlanner } from './pathPlanner';
import { Dispatcher } from './dispatcher';
import { Motion } from './motion';
import { PassengerFlow } from './passengerFlow';
import { NULL_BUS, type SimBus } from '../events';
import { StopStats } from './stopStats';
import type { StopMulFn } from './stopStats';
import { TransitStore } from './transitStore';
export * from './types';

/** Ground tiles allowed at each end of a maglev leg (the station area before the viaduct starts) */

export class Transit {
  /** Client: apply the structure, waiting counts, and vehicles that arrived from the server, and animate them smoothly */
  readonly mirror = new MirrorSync(this);
  /** Path search, caching, and network-change notification (only paths touching the changed area are searched again) */
  readonly planner = new PathPlanner(this);
  /** Vehicle departure: pick the path to the next stop and set off (bus, rail, air) */
  readonly dispatch = new Dispatcher(this);
  /** One tick of movement for running vehicles (road, rail, air), plus arrival, alighting, and position computation */
  readonly motion = new Motion(this);
  /** Aircraft on and around airports: runway windows, stands, taxiing, holding */
  readonly air = new AirTraffic(this);
  /** Passenger generation, waiting counts, boarding/alighting, catchment areas, and facility demand */
  readonly flow = new PassengerFlow(this);
  /** Per-stop figures kept apart from Stop (home/office split, passenger multipliers) */
  readonly stats = new StopStats((id) => this.stops.get(id));
  /** Save/load (turn Transit's state into a form for saving) */
  readonly store = new TransitStore(this);

  /** Signals and blocks (rail reservations) */
  readonly signalsSys = new SignalSystem(this);
  /** Level crossings and their gates (I-crossing-passengers.md 3) */
  readonly crossings = new Crossings(this);
  /** Delay records and the big-delay notices (I-crossing-passengers.md 5.5, 5.6) */
  readonly delays = new Delays((id) => this.routes.get(id));
  /** Train formation operations (split, couple, depart while held) */
  readonly trainOps = new TrainOps(this);
  /** Editing a route's orders (insert, delete, reorder, share) */
  readonly orderEdit = new OrderEditor(this);
  /** Timetable, departure boards, auto-building timetables, service classes, and route duplication */
  readonly schedule = new Schedule(this);
  readonly service = new ServiceOps(this);

  stops = new Map<number, Stop>();
  routes = new Map<number, Route>();
  vehicles: Vehicle[] = [];
  stopAt = new Map<number, number>();
  /** Reserved rail tiles (blocks): tile -> vehicle id */
  reserved = new Map<number, number>();
  /** Signals: track tile -> direction bits (1<<d: a signal controls trains heading in direction d). With only one direction, running the opposite way is forbidden */
  signals = new Map<number, number>();
  /** Road lane occupancy: tile*4+direction -> vehicle id (one vehicle per lane per tile) */
  lane = new Map<number, number>();
  nextId = 1;
  /** Multiplayer: the company currently acting (it owns newly created stops, routes, and depots) */
  actor = 0;
  /** Multiplayer: disconnected companies. Their routes stop running (frozen as they are) */
  frozen = new Set<number>();
  /** Entered a tile of another company's infrastructure (road/rail): used to compute tolls */
  onTile?: (v: Vehicle, route: Route, tile: number) => void;
  /** For UI refresh: increases whenever the structure changes */
  version = 0;
  delivered = 0;
  /** Number of people who transferred */
  transfers = 0;
  /** A fare was paid (for management). mode, amount. freight: cargo fares (set only by industries; E4 splits the revenue by it) */
  onFare?: (mode: Mode, amount: number, routeId: number, vehicleId?: number, freight?: boolean) => void;
  /** Service quality of a stop's owner (multiplier on passenger generation). 1 if not set */
  serviceMul?: (owner: number | undefined) => number;
  /** Multiplier on vehicle speed of a company (short of staff, vehicles run slower) */
  speedMul?: (owner: number | undefined) => number;
  /** n people arrived and got off at `stop` (for counting facility visitors) */
  onVisit?: (stop: Stop, n: number, tick: number) => void;
  /** Industry (set only when it is on): industries within a rectangle, cargo loading at a stop, and cargo delivery at a stop */
  industriesNear?: (x0: number, y0: number, x1: number, y1: number) => number[];
  cargoLoad?: (v: Vehicle, route: Route, stop: Stop) => void;
  cargoUnload?: (v: Vehicle, route: Route, stop: Stop) => void;
  /** A train hit buses on a level crossing (I-crossing-passengers.md 4.1). The simulation reports it */
  onAccident?: (a: CrossingAccident) => void;
  /** A vehicle was taken out during this step by another one (a crossing accident): remove it at the end of the step */
  pendingRemoval = false;
  router = new Router(
    () => this.realRoutes(),
    (id, band) => ((this.stops.get(id)?.pop ?? 0) + (this.stops.get(id)?.fpop ?? 0) + 1) * this.stats.destMul(id, band),
  );
  /** Array of stops (a cache, so the per-tick scan does not allocate) */
  stopList: Stop[] = [];
  stopListVer = -1;
  /**
   * Path cache. The key is `start:end` (on a huge map the index approaches 2^32, and a numeric product would exceed 2^53 and collide with another path, hence a string).
   * Every use re-checks each edge and signal direction. In addition, when the network changes (netLog) and the change touches this path's search area (start, end, bounding rectangle of the path + margin),
   * the path is searched again on its next use. Changes far away do not trigger a re-search, so load does not pile up even with many routes and players.
   */
  pathCache = new Map<string, PathEntry>();
  /** Generation of the network (tracks, roads, signals, stations). touchNetwork advances it whenever a user action changes the network */
  netGen = 0;
  /** History of changes (generation and rectangle). Each cache entry uses it to check whether a change since its own generation touches its area */
  netLog: { gen: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  netLogFloor = 0;
  /** Cap on the path cache (can be made small in tests) */
  pathCacheMax = PATH_CACHE_MAX;

  constructor(
    readonly map: GameMap,
    readonly rng: () => number = makeRng(1),
    /** The simulation's event bus (00-interfaces.md 1.1); parts made without a simulation use NULL_BUS */
    readonly bus: SimBus = NULL_BUS,
  ) {
    this.crossings.rebuild();
  }

  /** The next ID to hand out (for multiplayer broadcast) */
  get idCounter(): number {
    return this.nextId;
  }

  mirrorVeh = new Map<number, Vehicle>();
  /** Client: each vehicle's last two server states (for interpolation, so motion is smooth) */
  snaps = new Map<number, MirrorSnap>();

  /** The stop on a tile. Rail stops can be one on the surface and one in the subway: `under` picks one, and without it the surface one comes first */
  stopAtTile(x: number, y: number, kind?: Mode, under?: boolean): Stop | undefined {
    const i = this.map.idx(x, y);
    for (const k of kind ? [kind] : (['road', 'rail', 'air'] as Mode[])) {
      for (const u of k !== 'rail' ? [false] : under === undefined ? [false, true] : [under]) {
        const id = this.stopAt.get(this.map.node(i, u) * 3 + KIND_INDEX[k]);
        if (id !== undefined) return this.stops.get(id);
      }
    }
    return undefined;
  }

  /** Whether a station, a stop, or a depot is on the surface of a tile, so that no bridge can pass over it (waypoints do not matter) */
  blocksBridge(i: number): boolean {
    const x = this.map.xOf(i);
    const y = this.map.yOf(i);
    const rail = this.stopAtTile(x, y, 'rail', false);
    return (!!rail && !rail.waypoint) || !!this.stopAtTile(x, y, 'road') || !!this.depotAtTile(x, y, false);
  }

  /** Where a stop or depot is on the track: its rail node (for roads and airports this is just the tile index) */
  nodeOf(s: { idx: number; under?: boolean }): number {
    return this.map.node(s.idx, !!s.under);
  }

  /** Routes without waypoints (for the passenger route table). Freight routes are left out: passengers never use them */
  *realRoutes(): Generator<Route> {
    for (const r of this.routes.values()) {
      if (r.freight) continue;
      yield r.orders.some((o) => o.pass || this.stops.get(o.stopId)?.waypoint) ? { ...r, orders: r.orders.filter((o) => !o.pass && !this.stops.get(o.stopId)?.waypoint) } : r;
    }
  }

  /** The nodes a stop occupies (every tile of a multi-tile station) */
  stopTiles(s: Stop): number[] {
    return s.station ? allStationTiles(s).map(([x, y]) => this.map.node(this.map.idx(x, y), !!s.under)) : [this.nodeOf(s)];
  }

  stopValid(s: Stop): boolean {
    if (!s.station) return this.tileValid(s.kind, this.nodeOf(s));
    // If even one tile of a platform group is destroyed, that group goes; the station goes when none is left
    const ok = (p: StationInfo) =>
      stationTiles(p).every(([x, y]) => {
        const r = this.map.railAt(this.map.node(this.map.idx(x, y), !!s.under));
        return (r & 0xf) !== 0 && (r & 0xf0) === 0;
      });
    const parts = stationParts(s);
    if (parts.every(ok)) return true;
    const good = parts.filter(ok);
    if (!good.length) return false;
    const lost = parts.filter((p) => !good.includes(p));
    this.setParts(s, good);
    for (const p of lost) for (const [x, y] of stationTiles(p)) this.dropStopAt(s, x, y);
    this.version++;
    return true;
  }

  /** Give a station these platform groups (the first is the main one, which sets its position) */
  private setParts(s: Stop, parts: StationInfo[]): void {
    const info = parts[0];
    const [cx, cy] = stationTile(info, info.tracks >> 1, info.len >> 1);
    const [fx, fy] = stationTile(info, 0, 0);
    s.station = info;
    s.parts = parts.length > 1 ? parts.slice(1) : undefined;
    s.x = cx;
    s.y = cy;
    s.idx = this.map.idx(fx, fy);
    this.flow.refreshCatchment(s);
  }

  private dropStopAt(s: Stop, x: number, y: number): void {
    const key = this.map.node(this.map.idx(x, y), !!s.under) * 3 + KIND_INDEX.rail;
    if (this.stopAt.get(key) === s.id) this.stopAt.delete(key);
  }

  /** Take up the tracks of one platform group */
  private clearPart(p: StationInfo, under: boolean): void {
    for (const [x, y] of stationTiles(p)) {
      if (under) removeSubwayTile(this.map, x, y);
      else {
        for (let d = 0; d < 8; d++) disconnectRail(this.map, x, y, d);
        this.map.touch(x, y);
      }
    }
  }

  /**
   * Remove what stands on one tile of a station: only the platform group on it when the station has several, otherwise the whole station.
   * Returns whether the whole station is gone.
   */
  removeStationAt(s: Stop, x: number, y: number): boolean {
    const parts = stationParts(s);
    const hit = parts.find((p) => stationTiles(p).some(([tx, ty]) => tx === x && ty === y));
    if (parts.length < 2 || !hit) {
      this.removeStop(s.id);
      return true;
    }
    this.clearPart(hit, !!s.under);
    for (const [tx, ty] of stationTiles(hit)) this.dropStopAt(s, tx, ty);
    this.setParts(
      s,
      parts.filter((p) => p !== hit),
    );
    this.version++;
    return false;
  }

  /** Stations a new platform group at `info` could belong to: the owner's rail stations in the same world within JOIN_RANGE tiles, nearest first */
  nearStations(info: StationInfo, under: boolean, who: number | undefined = this.actor || undefined): { stop: Stop; gap: number }[] {
    const out: { stop: Stop; gap: number }[] = [];
    for (const s of this.stops.values()) {
      if (!s.station || s.waypoint || s.kind !== 'rail' || !!s.under !== under) continue;
      if (s.owner && s.owner !== who) continue;
      const gap = Math.min(...stationParts(s).map((p) => stationGap(info, p)));
      if (gap <= JOIN_RANGE) out.push({ stop: s, gap });
    }
    return out.sort((a, b) => a.gap - b.gap || a.stop.id - b.stop.id);
  }

  /**
   * The station a new platform group joins: the one it touches (always), or else the one the player chose among the near ones.
   * null: it is a new station.
   */
  joinTarget(info: StationInfo, under: boolean, choice?: number): Stop | null {
    const near = this.nearStations(info, under);
    if (near[0]?.gap === 0) return near[0].stop;
    return (choice !== undefined && near.find((n) => n.stop.id === choice)?.stop) || null;
  }

  /** Candidate "stopping positions" of a station: both end tiles of each platform track. A one-tile station is its own */
  docks(s: Stop, trainTiles = 1): { a: number; b: number }[] {
    if (!s.station) return [{ a: this.nodeOf(s), b: this.nodeOf(s) }];
    const out: { a: number; b: number }[] = [];
    for (const st of stationParts(s)) {
      // Stops with the middle of the train at the middle of the platform (to the end if the train is longer than the platform).
      // b: head position when stopping while moving in the direction of increasing index, a: head position when moving in the decreasing direction (symmetric)
      const hi = Math.min(st.len - 1, Math.max(0, Math.round((st.len - 1) / 2 + (trainTiles - 1) / 2)));
      const lo = st.len - 1 - hi;
      for (let t = 0; t < st.tracks; t++) {
        const [ax, ay] = stationTile(st, t, lo);
        const [bx, by] = stationTile(st, t, hi);
        out.push({ a: this.map.node(this.map.idx(ax, ay), !!s.under), b: this.map.node(this.map.idx(bx, by), !!s.under) });
      }
    }
    return out;
  }

  /** Index of the next order at which the vehicle stops after order i (skipping waypoints) */
  realAfter(route: Route, i: number): number {
    const n = route.orders.length;
    let j = (i + 1) % n;
    for (let g = 0; g < n && this.isWay(route, j); g++) j = (j + 1) % n;
    return j;
  }

  /** An order that does not stop (a waypoint, or a station set to pass) */
  isWay(route: Route, i: number): boolean {
    return !!route.orders[i].pass || !!this.stops.get(route.orders[i].stopId)?.waypoint;
  }

  /**
   * Build a new station: lay track over platforms x platform length with (x0,y0) at the top left, forming one stop.
   * If it cannot be placed, returns the reason.
   */
  addStation(x0: number, y0: number, opts: StationOptions, under?: number, join?: number): { stop?: Stop; reason?: string; joined?: boolean } {
    const m = this.map;
    const plan =
      under === undefined
        ? planStation(m, x0, y0, opts, (i) => ['road', 'rail', 'air'].some((k) => this.stopAt.has(i * 3 + KIND_INDEX[k as Mode])))
        : this.planUnder(x0, y0, opts, under);
    if (!plan.ok) return { reason: plan.reason };
    if (under === undefined) layStationTracks(m, plan.info);
    else layUnderStationTracks(m, plan.info, this.actor || 0);
    const info = plan.info;
    const target = this.joinTarget(info, under !== undefined, join);
    if (target) {
      // An extension: the new platforms become part of that station, and its catchment is counted again
      target.parts = [...(target.parts ?? []), info];
      for (const i of stationTiles(info).map(([x, y]) => this.map.node(this.map.idx(x, y), !!target.under))) this.stopAt.set(i * 3 + KIND_INDEX.rail, target.id);
      this.flow.refreshCatchment(target);
      this.touchRect(info);
      this.version++;
      return { stop: target, joined: true };
    }
    const [cx, cy] = stationTile(info, info.tracks >> 1, info.len >> 1);
    const [fx, fy] = stationTile(info, 0, 0);
    const id = this.nextId++;
    const stop: Stop = {
      id,
      name: '',
      kind: 'rail',
      idx: m.idx(fx, fy),
      x: cx,
      y: cy,
      waiting: 0,
      wait: new Map(),
      frac: 0,
      pop: 0,
      townId: 0,
      station: info,
      owner: this.actor || undefined,
      under: under === undefined ? undefined : true,
    };
    this.flow.refreshCatchment(stop);
    const town = m.towns[stop.townId - 1];
    stop.name = `${town ? town.name : '郊外'}駅${id}`;
    this.stops.set(id, stop);
    for (const i of this.stopTiles(stop)) this.stopAt.set(i * 3 + KIND_INDEX.rail, id);
    this.touchRect(info);
    this.version++;
    return { stop };
  }

  private touchRect(info: StationInfo): void {
    this.planner.touchNetwork(info.x0, info.y0, info.x0 + (info.axis === 1 ? info.len : info.tracks) - 1, info.y0 + (info.axis === 1 ? info.tracks : info.len) - 1);
  }

  /** Plan an underground station (the depth is used when no subway track is there yet) */
  planUnder(x0: number, y0: number, opts: StationOptions, depth: number) {
    return planSubStation(this.map, x0, y0, opts, depth, (i) => this.stopAt.has(this.map.node(i, true) * 3 + KIND_INDEX.rail));
  }

  /** Which rail network a click on a tile means when it was not said: the surface if there is surface rail there, otherwise the subway */
  railLayer(idx: number, under?: boolean): boolean {
    return under ?? (!this.map.rail.get(idx) && !!this.map.railAt(this.map.node(idx, true)));
  }

  /** Place a waypoint (on a straight track; it must not overlap a station or another waypoint). null if it cannot be placed */
  addWaypoint(x: number, y: number, under?: boolean): Stop | null {
    const m = this.map;
    if (!m.inBounds(x, y)) return null;
    const idx = m.idx(x, y);
    const u = this.railLayer(idx, under);
    const node = m.node(idx, u);
    if (!this.tileValid('rail', node) || this.stopAtTile(x, y, 'rail', u)) return null;
    const id = this.nextId++;
    const stop: Stop = {
      id,
      name: `経由点${id}`,
      kind: 'rail',
      idx,
      under: u || undefined,
      x,
      y,
      waiting: 0,
      wait: new Map(),
      frac: 0,
      pop: 0,
      townId: 0,
      waypoint: true,
      owner: this.actor || undefined,
    };
    this.stops.set(id, stop);
    this.stopAt.set(node * 3 + KIND_INDEX.rail, id);
    this.version++;
    return stop;
  }

  tileValid(kind: Mode, node: number): boolean {
    const m = this.map;
    if (m.spanAt(node)) return false;
    if (kind === 'rail') return (m.railAt(node) & 0xf) !== 0 && (m.railAt(node) & 0xf0) === 0;
    return kind === 'road' ? m.road.get(node) !== 0 : m.air.get(node) === 3;
  }

  addStop(x: number, y: number, kind: Mode = 'road', under?: boolean, form?: StopForm): Stop | null {
    const m = this.map;
    if (!m.inBounds(x, y)) return null;
    if (kind === 'air') {
      const t = findTerminal(m, x, y);
      if (!t) return null;
      x = t.x;
      y = t.y;
    }
    const idx = m.idx(x, y);
    const u = kind === 'rail' && this.railLayer(idx, under);
    const node = m.node(idx, u);
    if (!this.tileValid(kind, node)) return null;
    if (!u && m.over.get(idx)) return null; // no room for a stop below a bridge
    if (kind === 'road' && m.isLevelCrossing(idx) && !this.stopAtTile(x, y, kind, u)) return null; // no bus stop on a level crossing (old ones stay)
    const ex = this.stopAtTile(x, y, kind, u);
    if (ex) return ex;
    if (form && (kind !== 'road' || !canPlaceForm(form, m.road.get(idx)))) return null;
    const id = this.nextId++;
    const stop: Stop = { id, name: '', kind, idx, under: u || undefined, form, x, y, waiting: 0, wait: new Map(), frac: 0, pop: 0, townId: 0, owner: this.actor || undefined };
    this.flow.refreshCatchment(stop);
    const town = m.towns[stop.townId - 1];
    stop.name = `${town ? town.name : '郊外'}${KIND_NAME[kind]}${id}`;
    this.stops.set(id, stop);
    this.stopAt.set(node * 3 + KIND_INDEX[kind], id);
    this.version++;
    return stop;
  }

  removeStop(id: number): void {
    const s = this.stops.get(id);
    if (!s) return;
    // A station is removed together with all its platform tracks
    for (const p of stationParts(s)) this.clearPart(p, !!s.under || !!p.under);
    this.stops.delete(id);
    this.stats.drop(id);
    for (const i of this.stopTiles(s)) this.stopAt.delete(i * 3 + KIND_INDEX[s.kind]);
    for (const r of this.routes.values()) {
      const before = r.orders.length;
      r.orders = r.orders.filter((o) => o.stopId !== id);
      if (r.orders.length !== before) this.dropVehicles((v) => v.routeId === r.id);
    }
    this.version++;
  }

  /** Company-wide permissions: owner -> companies allowed to use the stops */
  grants = new Map<number, Set<number>>();

  /** Whether this company may use the stop in a route (shared, its own, per-station permission, or company-wide permission) */
  mayUse(s: Stop, who: number): boolean {
    return !s.owner || !who || s.owner === who || !!s.allow?.includes(who) || !!this.grants.get(s.owner)?.has(who);
  }

  addRoute(stopIds: number[], freight = false): Route | null {
    if (stopIds.length < 2) return null;
    if (
      this.actor &&
      stopIds.some((id) => {
        const s = this.stops.get(id);
        return !s || !this.mayUse(s, this.actor);
      })
    )
      return null;
    const first = this.stops.get(stopIds[0]);
    if (!first || stopIds.some((id) => this.stops.get(id)?.kind !== first.kind)) return null;
    if (stopIds.filter((id) => !this.stops.get(id)?.waypoint).length < 2) return null;
    // Freight: bus stops only, or surface stations only (subway stations do not handle cargo)
    if (freight && first.kind !== 'road' && (first.kind !== 'rail' || stopIds.some((id) => this.stops.get(id)?.under))) return null;
    const id = this.nextId++;
    const mode = first.kind;
    const route: Route = {
      id,
      name: `${freight ? '貨物' : mode === 'road' ? 'バス' : mode === 'rail' ? '鉄道' : '航空'}${this.routes.size + 1}`,
      color: ROUTE_COLORS[this.routes.size % ROUTE_COLORS.length],
      mode,
      modelId: freight ? FREIGHT_MODELS.find((m) => m.mode === mode)!.id : defaultModel(mode, mode === 'rail' && stopIds.every((id) => this.onViaduct(this.stops.get(id)!))),
      period: DAY_TICKS,
      late: 0,
      carried: 0,
      orders: stopIds.map((stopId) => ({ stopId, kind: 'dwell', dwell: DEFAULT_DWELL[mode], maxWait: 300, departTod: 0 })),
      owner: this.actor || undefined,
    };
    if (freight) route.freight = true;
    this.routes.set(id, route);
    this.version++;
    return route;
  }

  removeRoute(id: number): void {
    this.routes.delete(id);
    this.dropVehicles((v) => v.routeId === id);
    this.version++;
  }

  dropVehicles(pred: (v: Vehicle) => boolean): void {
    for (const v of this.vehicles)
      if (pred(v)) {
        this.releaseAll(v.id);
        this.air.forget(v.id);
      }
    this.vehicles = this.vehicles.filter((v) => !pred(v));
  }

  releaseAll(vid: number): void {
    this.crossings.release(vid);
    for (const [k, val] of this.reserved) if (val === vid) this.reserved.delete(k);
    for (const [k, val] of this.lane) if (val === vid) this.lane.delete(k);
  }

  laneKey(v: Vehicle): number {
    return v.path[Math.min(v.pi, v.path.length - 1)] * 4 + v.dir;
  }

  /** Add a vehicle at the route's first stop (it departs after the first stop). null if it cannot be placed */
  addVehicle(routeId: number, tick: number, offset = 0, opts: { modelId?: string; cars?: number; tile?: number; via?: number; id?: number } = {}): Vehicle | null {
    const route = this.routes.get(routeId);
    if (!route || route.orders.length < 2) return null;
    const first = this.isWay(route, 0) ? this.realAfter(route, 0) : 0;
    const stop = this.stops.get(route.orders[first].stopId);
    if (!stop) return null;
    const model = modelOf(opts.modelId ?? route.modelId);
    const cars = route.mode === 'rail' ? clampCars(model, opts.cars ?? route.cars ?? legacyCarsOf(route.modelId) ?? model.defaultCars) : 1;
    // Starting tile when leaving from a depot (the first stop if none)
    const tile = opts.tile ?? this.nodeOf(stop);
    const id = opts.id ?? this.nextId++;
    const v: Vehicle = {
      id,
      routeId,
      modelId: model.id,
      mode: route.mode,
      order: first,
      path: Float64Array.of(tile),
      pi: 0,
      t: 0,
      state: 'load',
      arrived: tick,
      until: tick + route.orders[first].dwell,
      retryAt: 0,
      load: 0,
      cargo: new Map(),
      cap: model.cap * cars,
      speed: model.speed,
      trail: [],
      len: 1,
      flight: null,
      hx: 1,
      hy: 0,
      dir: 0,
      stuck: 0,
      offset,
      cars,
      hold: false,
      resTo: 0,
    };
    const o0 = route.orders[first];
    if (route.svc) {
      // Standing at the first stop: wait for its departure. From a depot, that is decided when it gets there
      if (opts.tile === undefined) {
        const s = route.svc;
        s.claimed = nextTrip(s, Math.max(s.claimed, tick));
        v.trip = s.claimed;
        v.until = Math.max(v.until, v.trip);
      }
    } else if (o0.kind === 'timed') {
      // If the first stop is timed, wait for the next scheduled departure (never go back to a past time)
      const P = route.period;
      const m = (((o0.departTod + offset - todOf(tick)) % P) + P) % P;
      v.until = Math.max(v.until, tick + m);
    }
    if (route.mode === 'road') {
      // Place it in a free lane of the stop tile
      const d = [0, 1, 2, 3].find((k) => !this.lane.has(tile * 4 + k));
      if (d === undefined) return null;
      v.dir = d;
      this.lane.set(tile * 4 + d, id);
    }
    if (route.mode === 'rail') {
      v.len = trainLen(v.cars);
      if (!this.spawnTrail(v, tile, opts.via)) return null;
    }
    this.vehicles.push(v);
    if (opts.tile !== undefined) this.dispatch.depart(v, route, tick, false); // from the depot to the first stop
    if (opts.id === undefined) this.version++; // a vehicle coming back out of the depot changes nothing in the structure
    return v;
  }

  // ---------------------------------------------------------------- Depots
  /** Depot: placed on a road, rail, or airport tile; buy vehicles there and assign them to a route (= shared orders) */
  depots = new Map<number, Depot>();
  depotAt = new Map<number, number>();
  readonly centers = new CenterOps(this);

  /** The depot on a tile (`under` picks the surface or the subway one; without it the surface one comes first) */
  depotAtTile(x: number, y: number, under?: boolean): Depot | undefined {
    if (!this.map.inBounds(x, y)) return undefined;
    const i = this.map.idx(x, y);
    for (const u of under === undefined ? [false, true] : [under]) {
      const id = this.depotAt.get(this.map.node(i, u));
      if (id !== undefined) return this.depots.get(id);
      const center = this.centers.at(this.map.node(i, u)); // a center covers many tiles
      if (center) return center;
    }
    return undefined;
  }

  /** The depot's kind is decided by the tile: road -> bus / straight rail, or the end of a track (diagonal too) -> train / airport terminal -> aircraft */
  /** want: the kind to use when the tile could be more than one. under: for a train depot, in the subway or on the surface */
  addDepot(x: number, y: number, want?: Mode, under?: boolean): { depot?: Depot; reason?: string } {
    const m = this.map;
    if (!m.inBounds(x, y)) return { reason: '範囲外です' };
    const idx = m.idx(x, y);
    const u = this.railLayer(idx, under);
    const rail = m.railAt(m.node(idx, u));
    let kind: Mode | null = null;
    if (m.road.get(idx) && want !== 'rail' && !under) kind = 'road';
    else if (rail === 5 || rail === 10 || (rail !== 0 && (rail & (rail - 1)) === 0)) kind = 'rail';
    else if ((m.air.get(idx) === 3 || m.air.get(idx) === 6) && !under) kind = 'air';
    const below = kind === 'rail' && u;
    if (this.depotAt.has(m.node(idx, below))) return { reason: 'すでに車両基地があります' };
    if (!below && m.hasSpan(idx) && !(kind === 'rail' && (m.span.get(idx) & SPAN_VIADUCT) !== 0)) return { reason: '橋・トンネルには置けません' };
    if (!kind) return { reason: m.air.get(idx) ? '道路・直線の線路・空港の格納庫(またはターミナル)の上に置いてください' : '道路か、まっすぐな線路の上に置いてください' };
    if (this.stopAtTile(x, y, kind, below)) return { reason: '停留所・駅と同じタイルには置けません' };
    const id = this.nextId++;
    const depot: Depot = { id, kind, idx, under: below || undefined, x, y, name: this.depotName(kind), owner: this.actor || undefined };
    this.depots.set(id, depot);
    this.depotAt.set(this.nodeOf(depot), id);
    this.version++;
    return { depot };
  }

  /** Depots are numbered per company, with the lowest free number (ids are shared with stops and routes, so they would skip) */
  depotName(kind: Mode | 'center'): string {
    const base = kind === 'air' ? '格納基地' : kind === 'center' ? '車両センター' : '車両基地';
    const used = new Set([...this.depots.values()].filter((d) => d.owner === (this.actor || undefined)).map((d) => d.name));
    let n = 1;
    while (used.has(`${base}${n}`)) n++;
    return `${base}${n}`;
  }

  removeDepot(id: number): void {
    const d = this.depots.get(id);
    if (!d) return;
    this.depots.delete(id);
    this.depotAt.delete(this.nodeOf(d));
    if (d.center) {
      // The center's tracks go with it
      this.centers.changed();
      this.removeTrackTiles(centerTiles(d.x, d.y, d.center), !!d.under);
    }
    // Vehicles resting there belong to another depot from now on, the one they will come out of
    for (const r of this.routes.values()) for (const x of r.rest ?? []) if (x.depot === id) x.depot = this.service.depotFor(r)?.id ?? id;
    this.version++;
  }

  /** Take up the track on these tiles and make trains look for their paths again */
  removeTrackTiles(tiles: [number, number][], under: boolean): void {
    removeCenterTiles(this.map, tiles, under);
    this.touchNetworkTiles(tiles);
    this.version++;
  }

  /** A piece of track changed its rail node (see BuildIO.moved): the trains on it, or about to use it, go with it */
  moveNode(from: number, to: number): void {
    for (const v of this.vehicles) {
      if (v.mode !== 'rail') continue;
      for (let i = 0; i < v.path.length; i++) if (v.path[i] === from) v.path[i] = to;
      for (let i = 0; i < v.trail.length; i++) if (v.trail[i] === from) v.trail[i] = to;
    }
    const holder = this.reserved.get(from);
    if (holder === undefined) return;
    this.reserved.delete(from);
    this.reserved.set(to, holder);
  }

  depotValid(d: Depot): boolean {
    const m = this.map;
    // Bridges and tunnels cannot hold a depot, but a viaduct can (the same rule as addDepot)
    const span = m.spanAt(this.nodeOf(d));
    if (span && !(d.kind === 'rail' && (span & SPAN_VIADUCT) !== 0)) return false;
    if (d.kind === 'road') return m.road.get(d.idx) !== 0;
    if (d.kind === 'rail') return m.railAt(this.nodeOf(d)) !== 0;
    return m.air.get(d.idx) === 3 || m.air.get(d.idx) === 6;
  }

  /**
   * Buy a vehicle from a depot. It runs on the route's orders (vehicles on the same route share orders).
   * The model may differ from the route's default. It cannot be bought if the first stop is unreachable.
   */
  buyVehicle(depotId: number, routeId: number, modelId: string, cars: number, tick: number): { vehicle?: Vehicle; reason?: string } {
    const d = this.depots.get(depotId);
    const r = this.routes.get(routeId);
    if (!d || !r) return { reason: '車両基地または路線がありません' };
    const model = modelOf(modelId);
    if (r.mode !== d.kind || model.mode !== d.kind) return { reason: '車両基地・路線・車種の種類が一致しません' };
    const mixed = freightMismatch(model, r.freight);
    if (mixed) return { reason: mixed };
    const track = this.trackFits(model, r, d);
    if (track) return { reason: track };
    if (d.kind === 'air') {
      const why = this.aircraftFits(
        model,
        r.orders.map((o) => o.stopId),
      );
      if (why) return { reason: why };
    }
    const first = this.stops.get(r.orders[this.isWay(r, 0) ? this.realAfter(r, 0) : 0]?.stopId);
    if (!first) return { reason: '路線に停留所がありません' };
    // Buying straight onto a route needs no parking space; on a siding the vehicle leaves from the exit end
    const yard = this.yardOf(d);
    if (d.kind !== 'air' && !this.leavesFor(d, yard, first)) return { reason: '車両基地から最初の停留所へ到達できません(線路・道路をつないでください)' };
    const from = yard ? { tile: yard[0], via: yard[1] } : { tile: this.nodeOf(d) };
    const v = this.addVehicle(routeId, tick, 0, { modelId, cars, ...from });
    return v ? { vehicle: v } : { reason: '基地の出口が塞がっているか、置けません(少し待って再度お試しください)' };
  }

  /**
   * The siding of a depot: the chain of plain track / road tiles (no junction, stop, or signal) that contains the depot and has a dead end.
   * Returned from the exit end (next to the rest of the network) to the dead end. null if the depot is not on a siding (an old-style depot on a through line).
   */
  yardOf(d: Depot): number[] | null {
    if (d.kind === 'air') return null;
    const m = this.map;
    if (d.center) {
      // Trains leave from the entrance, their tails in the first track
      const [x, y] = centerTile(d.x, d.y, d.center, 1, 0);
      return [this.nodeOf(d), m.node(m.idx(x, y), !!d.under)];
    }
    const s = m.size;
    const rail = d.kind === 'rail';
    const home = this.nodeOf(d);
    const nbrs = (idx: number): number[] => {
      const out: number[] = [];
      for (let k = 0; k < (rail ? 8 : 4); k++) {
        if (rail) {
          const n = m.railNext(idx, k);
          if (n >= 0) out.push(n);
          continue;
        }
        if (!(m.road.get(idx) & CONN(k))) continue;
        const x = (idx % s) + DX8[k];
        const y = Math.floor(idx / s) + DY8[k];
        if (m.inBounds(x, y) && m.road.get(y * s + x)) out.push(y * s + x);
      }
      return out;
    };
    const plain = (n: number) => n === home || (!this.stopAtTile(m.xOf(n), m.yOf(n), d.kind, m.isUnderNode(n)) && !this.signals.has(n) && !m.spanAt(n));
    // Walk both ways from the depot. Each end is a dead end (true), the network (false: the chain stops at a junction/stop), or too long
    const walk = (first: number): { tiles: number[]; dead: boolean } | null => {
      const tiles: number[] = [];
      let prev = home;
      let cur = first;
      for (let n = 0; n < 40; n++) {
        if (!plain(cur)) return { tiles, dead: false };
        const next = nbrs(cur).filter((x) => x !== prev);
        tiles.push(cur);
        if (next.length === 0) return { tiles, dead: true };
        if (next.length > 1) {
          tiles.pop();
          return { tiles, dead: false };
        }
        prev = cur;
        cur = next[0];
      }
      return null;
    };
    const around = nbrs(home);
    if (around.length > 2 || around.length === 0) return null;
    // The depot is on a chain of plain tiles: [one side] + depot + [the other side]. A depot at the very end has only one side.
    const sides = around.map(walk);
    if (sides.some((e) => !e)) return null;
    const ends = sides as { tiles: number[]; dead: boolean }[];
    if (around.length === 1) ends.push({ tiles: [], dead: true });
    if (ends[0].dead === ends[1].dead) return null; // cut off at both ends, or a through line (no dead end)
    const live = ends[0].dead ? ends[1] : ends[0];
    const dead = ends[0].dead ? ends[0] : ends[1];
    // From the exit end (next to the rest of the network) to the dead end
    return [...live.tiles.slice().reverse(), home, ...dead.tiles];
  }

  /** Where a vehicle leaving the depot starts (addVehicle options) */
  exitOf(d: Depot): { tile: number; via?: number } {
    const yard = this.yardOf(d);
    return yard ? { tile: yard[0], via: yard[1] } : { tile: this.nodeOf(d) };
  }

  /** Whether a vehicle in this depot can get to the stop */
  canLeave(d: Depot, stop: Stop): boolean {
    return d.kind === 'air' || this.leavesFor(d, this.yardOf(d), stop);
  }

  /** Every vehicle the companies own on their routes: on the line, and in the depot between departures */
  *fleet(): Generator<{ routeId: number; mode: Mode; modelId: string; cars: number; rested?: number }> {
    yield* this.vehicles;
    for (const r of this.routes.values()) for (const x of r.rest ?? []) yield { routeId: r.id, mode: r.mode, modelId: x.modelId, cars: x.cars, rested: x.rested };
  }

  takeId(): number {
    return this.nextId++;
  }

  /** Whether a vehicle leaving the depot can get to the stop (a train comes out of the siding, so its first turn must not be sharp either) */
  private leavesFor(d: Depot, yard: number[] | null, stop: Stop): boolean {
    const home = this.nodeOf(d);
    if (d.kind !== 'rail') return !!this.planner.route(yard ? yard[0] : home, this.nodeOf(stop), false);
    // Nor may the siding itself bend sharply between the depot and its exit
    const out = yard ? yard.slice(0, yard.indexOf(home) + 1) : [];
    for (let i = 2; i < out.length; i++) if (sharpTurn(dirBetween(out[i], out[i - 1], this.map.size), dirBetween(out[i - 1], out[i - 2], this.map.size))) return false;
    return this.docks(stop).some((k) => this.planner.railOnward(yard?.[1] ?? -1, yard ? yard[0] : home, k.a));
  }

  /** Tiles a stored vehicle takes in the siding */
  private slotLen(d: Depot, cars: number): number {
    return d.kind === 'rail' ? trainLen(cars) : 0.5;
  }

  /** Whether another vehicle fits in the siding */
  stockFits(d: Depot, cars: number): boolean {
    if (d.center) return this.centers.fits(d, cars);
    const yard = this.yardOf(d);
    if (!yard) return false;
    const used = (d.stock ?? []).reduce((a, x) => a + this.slotLen(d, x.cars), 0);
    return used + this.slotLen(d, cars) <= yard.length;
  }

  /** Buy a vehicle into the depot's siding (no route yet). The caller charges the price */
  buyToStock(depotId: number, modelId: string, cars: number): { stock?: StockVehicle; reason?: string } {
    const d = this.depots.get(depotId);
    if (!d) return { reason: '車両基地がありません' };
    const model = modelOf(modelId);
    if (model.mode !== d.kind) return { reason: '車両基地と車種の種類が一致しません' };
    const track = this.depotTrackFits(model, d);
    if (track) return { reason: track };
    if (!this.yardOf(d)) return { reason: 'この車両基地には留置線がありません。行き止まりの線路・道路の先に置いてください' };
    const n = d.kind === 'rail' ? clampCars(model, cars) : 1;
    if (d.center && n > d.center.cars) return { reason: 'この車両センターの番線には長すぎます。両数を減らしてください' };
    if (d.center && !this.stockFits(d, n)) return { reason: '番線がいっぱいです。番線を増やすか、電車を路線に出してください' };
    if (!this.stockFits(d, n)) return { reason: '留置線がいっぱいです。線路・道路を延ばすか、車両を路線へ出してください' };
    const stock: StockVehicle = { id: this.nextId++, modelId: model.id, cars: n };
    if (d.center) stock.slot = this.centers.freeSlot(d);
    (d.stock ??= []).push(stock);
    this.version++;
    return { stock };
  }

  /** Send a parked vehicle out onto a route (the route's timetable is shared; the departure offset is spread among the route's vehicles) */
  assignStock(depotId: number, stockId: number, routeId: number, tick: number): { vehicle?: Vehicle; reason?: string } {
    const d = this.depots.get(depotId);
    const r = this.routes.get(routeId);
    const sv = d?.stock?.find((x) => x.id === stockId);
    if (!d || !r || !sv) return { reason: '車両基地・車両・路線のいずれかがありません' };
    const yard = this.yardOf(d);
    if (!yard) return { reason: 'この車両基地には留置線がありません' };
    const model = modelOf(sv.modelId);
    if (r.mode !== d.kind || model.mode !== d.kind) return { reason: '車両基地・路線・車種の種類が一致しません' };
    const mixed = freightMismatch(model, r.freight);
    if (mixed) return { reason: mixed };
    if (r.orders.length < 2) return { reason: '路線に停留所が2つ以上必要です' };
    const track = this.trackFits(model, r, d);
    if (track) return { reason: track };
    const first = this.stops.get(r.orders[this.isWay(r, 0) ? this.realAfter(r, 0) : 0]?.stopId);
    if (!first) return { reason: '路線に停留所がありません' };
    if (!this.leavesFor(d, yard, first)) return { reason: '車両基地から最初の停留所へ到達できません(線路・道路をつないでください)' };
    const v = this.addVehicle(routeId, tick, this.freeOffset(r), { modelId: sv.modelId, cars: sv.cars, tile: yard[0], via: yard[1] });
    if (!v) return { reason: '基地の出口が塞がっているか、置けません(少し待って再度お試しください)' };
    d.stock = d.stock!.filter((x) => x.id !== stockId);
    this.version++;
    return { vehicle: v };
  }

  /** The departure offset that best spreads a new vehicle among the route's current ones (the middle of the widest gap) */
  freeOffset(r: Route): number {
    const P = r.period;
    const offs = this.vehicles
      .filter((v) => v.routeId === r.id)
      .map((v) => ((v.offset % P) + P) % P)
      .sort((a, b) => a - b);
    if (!offs.length || !r.orders.some((o) => o.kind === 'timed')) return 0;
    let best = 0;
    let gap = -1;
    for (let i = 0; i < offs.length; i++) {
      const next = i + 1 < offs.length ? offs[i + 1] : offs[0] + P;
      if (next - offs[i] > gap) {
        gap = next - offs[i];
        best = offs[i] + gap / 2;
      }
    }
    return Math.round((best % P) / (DAY_TICKS / 1440)) * (DAY_TICKS / 1440);
  }

  /** Whether a stop or depot stands on a viaduct (the maglev track) */
  onViaduct(s: { idx: number; under?: boolean }): boolean {
    return (this.map.spanAt(this.nodeOf(s)) & SPAN_VIADUCT) !== 0;
  }

  /**
   * Viaducts are for maglevs only, and maglevs run nowhere else. The two kinds of track never join (see canConnectRail and planViaduct),
   * so the track under the stops tells which trains can run between them. Returns the reason if the model cannot use one of these stops.
   */
  wrongTrack(model: VehicleModel, stopIds: number[]): string | undefined {
    if (model.mode !== 'rail') return undefined;
    for (const id of stopIds) {
      const s = this.stops.get(id);
      if (!s || s.kind !== 'rail' || this.onViaduct(s) === !!model.linear) continue;
      return model.linear ? 'リニアは高架の線路だけを走れます(駅も高架の上に置いてください)' : '高架の線路を走れるのは、リニアだけです';
    }
    return undefined;
  }

  /** The same for the depot a train is kept in or leaves from */
  depotTrackFits(model: VehicleModel, d: Depot): string | undefined {
    if (model.mode !== 'rail' || d.kind !== 'rail' || this.onViaduct(d) === !!model.linear) return undefined;
    return model.linear ? 'リニアの車両基地は、高架の上に置いてください' : '高架の上の車両基地に置けるのは、リニアだけです';
  }

  /** Whether a model can run this route from this depot, as far as the kind of track goes */
  trackFits(model: VehicleModel, r: Route, d: Depot): string | undefined {
    const stopIds = r.orders.map((o) => o.stopId);
    return this.wrongTrack(model, stopIds) ?? (model.linear ? this.linearFits(r) : undefined) ?? this.depotTrackFits(model, d);
  }

  /**
   * Whether a maglev model can run this route: the track between the stops must be viaduct all the way, stations included
   * (the stations stand on the viaduct). Returns the reason if it cannot.
   */
  linearFits(r: Route): string | undefined {
    if (r.mode !== 'rail') return 'リニアは鉄道の路線にだけ走らせられます';
    const real = r.orders.filter((o) => !o.pass && this.stops.get(o.stopId));
    if (real.length < 2) return '路線に停留所が2つ以上必要です';
    const m = this.map;
    for (let i = 0; i + 1 < real.length; i++) {
      const a = this.stops.get(real[i].stopId)!;
      const b = this.stops.get(real[i + 1].stopId)!;
      const path = this.planner.route(a.station ? this.docks(a)[0].a : this.nodeOf(a), b.station ? this.docks(b)[0].a : this.nodeOf(b), true);
      if (!path) return '停留所の間の線路がつながっていません';
      for (let k = 0; k < path.length; k++) {
        if ((m.spanAt(path[k]) & SPAN_VIADUCT) === 0) return 'リニアは高架の線路だけを走れます(駅も高架の上に置いてください)';
      }
    }
    return undefined;
  }

  /**
   * Whether an aircraft model can use the airports at these stops: a small airport takes small aircraft only, a medium one up to medium,
   * large and hub airports take all. Returns the reason if it cannot. Old 3x3 airports take everything (as before).
   */
  aircraftFits(model: VehicleModel, stopIds: number[]): string | undefined {
    const cls = aircraftClass(model);
    for (const id of stopIds) {
      const s = this.stops.get(id);
      if (!s || s.kind !== 'air') continue;
      const a = airportAt(this.map, s.idx);
      if (a && a.size !== 'legacy' && !airportTakes(a.size, cls))
        return '空港の大きさに対して、この機体は大きすぎます(小さい空港は小型機、中くらいの空港は中型機まで。大きい空港とハブはすべて)';
    }
    return undefined;
  }

  /** The depot of the same kind nearest to the route's first stop. With `who`, another company's depots are skipped (a depot that has no owner is open to everyone) */
  nearestDepot(routeId: number, who?: number): Depot | undefined {
    const r = this.routes.get(routeId);
    const s = r && this.stops.get(r.orders[0]?.stopId);
    if (!r || !s) return undefined;
    let best: Depot | undefined;
    let bd = Infinity;
    for (const d of this.depots.values()) {
      if (d.kind !== r.mode) continue;
      if (who !== undefined && d.owner && d.owner !== who) continue;
      const dist = Math.hypot(d.x - s.x, d.y - s.y);
      if (dist < bd) {
        bd = dist;
        best = d;
      }
    }
    return best;
  }

  /** Follow the track from the station to reserve the tiles a train occupies */
  spawnTrail(v: Vehicle, start: number, via?: number): boolean {
    const m = this.map;
    if (this.reserved.has(start)) return false;
    const trail = [start];
    while (trail.length < v.len) {
      const cur = trail[trail.length - 1];
      let next = -1;
      // Leaving a siding: the tail must lie inside it (the direction given by `via`), not toward the exit
      if (via !== undefined && trail.length === 1 && !this.reserved.has(via)) next = via;
      for (let d = 0; d < 8 && next < 0; d++) {
        if (trail.length > 1 && sharpTurn(dirBetween(trail[trail.length - 2], cur, m.size), d)) continue; // a train does not stand around a sharp corner
        const n = m.railNext(cur, d);
        if (n >= 0 && !trail.includes(n) && !this.reserved.has(n)) next = n;
      }
      if (next < 0) break;
      trail.push(next);
    }
    v.trail = trail;
    for (const t of trail) this.reserved.set(t, v.id);
    this.crossings.resync(v);
    return true;
  }

  removeVehicle(id: number): void {
    this.releaseAll(id);
    this.vehicles = this.vehicles.filter((v) => v.id !== id);
    this.version++;
  }

  /** Facility demand by time of day (in population terms). Each facility has its own busy hours */
  dayMulDay = -1;
  dayMul = new Map<number, number>();

  /** Number of times a tick was aborted by an unexpected failure (for throttling logs) */
  stepFailures = 0;

  step(tick: number): void {
    try {
      this.stepInner(tick);
    } catch (e) {
      // Even if one tick fails on broken data (e.g. a hole in a route's orders), the whole world must not stay stopped. Repair the broken route and continue
      this.stepFailures++;
      const fixed = this.repair();
      if (this.stepFailures <= 10 || this.stepFailures % 1000 === 0)
        console.error(`[transit] tick の処理に失敗しました(${this.stepFailures}回目。壊れた路線 ${fixed} 本を直しました):`, (e as Error).message);
    }
  }

  /**
   * Repair broken routes: remove holes, nulls, and invalid entries from orders, and remove routes left with fewer than two stops together with their vehicles.
   * Called when loading saved data and when a tick fails. Returns the number of routes repaired (removed)
   */
  repair(): number {
    let n = 0;
    const valid = (o: unknown): boolean => !!o && typeof o === 'object' && Number.isInteger((o as { stopId?: unknown }).stopId) && this.stops.has((o as { stopId: number }).stopId);
    for (const r of [...this.routes.values()]) {
      if (!Array.isArray(r.orders)) {
        this.removeRoute(r.id);
        n++;
        continue;
      }
      const good = r.orders.filter(valid);
      if (good.length === r.orders.length && r.orders.length >= 2) continue;
      n++;
      if (good.length < 2) {
        this.removeRoute(r.id);
        continue;
      }
      r.orders = good;
      for (const v of this.vehicles) if (v.routeId === r.id && v.order >= good.length) v.order = 0;
    }
    if (n) this.version++;
    return n;
  }

  private stepInner(tick: number): void {
    const m = this.map;

    if (this.stopListVer !== this.version) {
      this.stopList = [...this.stops.values()];
      this.stopListVer = this.version;
    }
    for (const s of this.stopList) {
      if (!this.stops.has(s.id)) continue;
      if (tick % 100 === s.id % 100 || (s.station && tick % 10 === 0)) {
        if (!this.stopValid(s)) {
          this.removeStop(s.id);
          continue;
        }
        if (!s.waypoint && tick % 100 === s.id % 100) this.flow.refreshCatchment(s);
      }
      if (s.waypoint) continue;
      if (tick % 100 === (s.id + 50) % 100) this.flow.purgeUnreachable(s);
      if ((tick + s.id) % GEN_EVERY === 0 && !(s.owner && this.frozen.has(s.owner))) this.flow.generate(s, tick);
    }
    if (tick % 100 === 7) for (const d of [...this.depots.values()]) if (!this.depotValid(d)) this.removeDepot(d.id);
    if (tick % DAY_TICKS === 0) for (const t of m.towns) t.pax *= 0.85;
    if (tick % DAY_TICKS === 0) for (const r of this.routes.values()) this.service.refresh(r);
    if (tick % REST_EVERY === 0) this.service.step(tick);

    let removed = false;
    this.pendingRemoval = false;
    for (const v of this.vehicles) {
      if (v.cap <= 0) continue; // hit on a crossing earlier in this step
      const route = this.routes.get(v.routeId);
      if (!route) continue;
      // The owner is disconnected: leave it frozen. A bus on a crossing first gets off it (4.3)
      if (route.owner && this.frozen.has(route.owner) && !(v.mode === 'road' && v.state === 'move' && this.crossings.tiles.has(v.path[v.pi]))) continue;
      try {
        if (this.stepVehicle(v, route, tick)) removed = true;
      } catch (e) {
        // Even if one vehicle fails on unexpected data (e.g. a broken route), the whole world must not stop. Remove just that vehicle
        v.cap = 0;
        removed = true;
        this.vehicleFailures++;
        if (this.vehicleFailures <= 10 || this.vehicleFailures % 1000 === 0)
          console.error(`[transit] 車両 #${v.id}(路線 ${v.routeId})の処理に失敗したので取り除きます(${this.vehicleFailures}件目):`, (e as Error).message);
      }
    }
    if (removed || this.pendingRemoval) {
      this.pendingRemoval = false;
      for (const v of this.vehicles) if (v.cap <= 0) this.releaseAll(v.id);
      this.vehicles = this.vehicles.filter((v) => v.cap > 0);
      this.version++;
    }
  }

  /** Number of vehicles removed after unexpected failures (for throttling logs) */
  vehicleFailures = 0;

  /** One tick for one vehicle. True if the vehicle disappears */
  private stepVehicle(v: Vehicle, route: Route, tick: number): boolean {
    if (v.state === 'load') {
      this.flow.stepLoad(v, route, tick);
      return false;
    }
    if (v.state === 'noroute') {
      if (tick >= v.retryAt) this.dispatch.depart(v, route, tick, false);
      return false;
    }
    return v.mode === 'air' ? !this.motion.stepAir(v, route, tick) : v.mode === 'rail' ? !this.motion.stepRail(v, route, tick) : !this.motion.stepRoad(v, route, tick);
  }

  /** Choose a destination and generate passengers (only for stops connected to a route) */
  fareDemandVer = -1;
  fareDemandBy = new Map<number, number>();

  // ---- Operations called from other files (the real work is in the services above) ----
  signalMask(idx: number): number {
    return this.signalsSys.signalMask(idx);
  }

  cycleSignal(x: number, y: number, under?: boolean): number | null {
    return this.signalsSys.cycleSignal(x, y, under);
  }

  setSignal(x: number, y: number, mask: number, under?: boolean): boolean {
    return this.signalsSys.setSignal(x, y, mask, under);
  }

  signalIsRed(idx: number): boolean {
    return this.signalsSys.signalIsRed(idx);
  }

  splitTrain(vid: number, k: number, tick: number): Vehicle | null {
    const b = this.trainOps.splitTrain(vid, k, tick);
    if (b) {
      const a = this.vehicles.find((x) => x.id === vid);
      if (a) this.crossings.resync(a);
      this.crossings.resync(b);
    }
    return b;
  }

  departHeld(vid: number, tick: number): boolean {
    return this.trainOps.departHeld(vid, tick);
  }

  canCouple(aId: number, bId: number): boolean {
    return this.trainOps.canCouple(aId, bId);
  }

  coupleTrains(aId: number, bId: number): boolean {
    if (!this.trainOps.coupleTrains(aId, bId)) return false;
    const a = this.vehicles.find((x) => x.id === aId);
    if (a) this.crossings.resync(a);
    return true;
  }

  trainsNear(stopId: number, r = 9): Vehicle[] {
    return this.trainOps.trainsNear(stopId, r);
  }

  insertOrder(routeId: number, index: number, stopId: number): { ok: boolean; reason?: string } {
    return this.orderEdit.insertOrder(routeId, index, stopId);
  }

  removeOrder(routeId: number, index: number): { ok: boolean; reason?: string } {
    return this.orderEdit.removeOrder(routeId, index);
  }

  moveOrder(routeId: number, index: number, dir: -1 | 1): { ok: boolean; reason?: string } {
    return this.orderEdit.moveOrder(routeId, index, dir);
  }

  shareRoute(routeId: number): Route | null {
    return this.orderEdit.shareRoute(routeId);
  }

  unshareRoute(routeId: number): void {
    return this.orderEdit.unshareRoute(routeId);
  }

  syncOrders(routeId: number): void {
    return this.orderEdit.syncOrders(routeId);
  }

  legTicks(route: Route, i: number): number | null {
    return this.schedule.legTicks(route, i);
  }

  departures(stopId: number, tick: number): Departure[] {
    return this.schedule.departures(stopId, tick);
  }

  timetable(stopId: number, tick: number, count = 3): { routeId: number; etas: number[] }[] {
    return this.schedule.timetable(stopId, tick, count);
  }

  autoTimetable(routeId: number, startTod: number): boolean {
    return this.schedule.autoTimetable(routeId, startTod);
  }

  applyRank(routeId: number, rank: number): boolean | 'sharp' {
    return this.schedule.applyRank(routeId, rank);
  }

  planAhead(vehicleId: number, maxLegs = 3): { legs: number[][]; stops: number[] } | null {
    return this.schedule.planAhead(vehicleId, maxLegs);
  }

  cloneRoute(routeId: number, reverse: boolean, shiftTicks: number): Route | null {
    return this.schedule.cloneRoute(routeId, reverse, shiftTicks);
  }

  legsOf(route: Route): number[] {
    return this.schedule.legsOf(route);
  }

  // ---- Operations called from other files (the real work is in the services above) ----
  mirrorStruct(d: { nextId: number; routes: Route[]; stops: Stop[]; depots: Depot[]; signals: [number, number][]; grants?: [number, number[]][] }): void {
    return this.mirror.mirrorStruct(d);
  }

  /** Client: apply the changes since the last structure */
  mirrorStructDelta(d: StructDelta): void {
    this.mirror.mirrorStructDelta(d);
  }

  mirrorWaiting(list: [number, number][]): void {
    return this.mirror.mirrorWaiting(list);
  }

  mirrorVehicles(list: (Partial<Omit<Vehicle, 'path' | 'cargo'>> & { id: number; path?: number[] })[], gone: number[]): void {
    return this.mirror.mirrorVehicles(list, gone);
  }

  smoothMirror(now: number = typeof performance !== 'undefined' ? performance.now() : Date.now()): void {
    return this.mirror.smoothMirror(now);
  }

  touchNetworkTiles(tiles: [number, number][]): void {
    return this.planner.touchNetworkTiles(tiles);
  }

  touchNetwork(x0 = -1, y0 = -1, x1 = x0, y1 = y0): void {
    return this.planner.touchNetwork(x0, y0, x1, y1);
  }

  route(from: number, to: number, rail: boolean): Float64Array | null {
    return this.planner.route(from, to, rail);
  }

  position(v: Vehicle): { x: number; y: number; dx: number; dy: number } {
    return this.motion.position(v);
  }

  trainPoints(v: Vehicle): TrainPoint[] {
    return this.motion.trainPoints(v);
  }

  planePos(v: Vehicle): { x: number; y: number; alt: number; dx: number; dy: number } {
    return this.motion.planePos(v);
  }

  facilityDemand(s: Stop, tick: number): number {
    return this.flow.facilityDemand(s, tick);
  }

  /** A stop's passenger multiplier for an hour (0..23) on a weekday or a holiday: the home/office tables mixed by its catchment, times the registered multipliers */
  stopDemandMul(stopId: number, hour: number, holiday: boolean): number {
    return this.stats.stopDemandMul(stopId, hour, holiday, this.version);
  }

  /** Add a multiplier on stops' passengers (e.g. a landmark project). A second call with the same source replaces the first. Results are kept until transit.version changes; when a multiplier changes, register it again under the same source */
  registerStopMul(source: string, fn: StopMulFn): void {
    this.stats.registerStopMul(source, fn);
  }

  condHolds(v: Vehicle, route: Route, c: OrderCond, tick: number): boolean {
    return this.flow.condHolds(v, route, c, tick);
  }

  save(): TransitSave {
    return this.store.save();
  }

  restore(d: TransitSave): void {
    return this.store.restore(d);
  }
}
