import type { WebSocket } from 'ws';
import type { Facility } from '../src/shared/world/facilities';
import { aiProfile } from '../src/shared/sim/economy/aiCompanies';
import type { Simulation } from '../src/shared/sim/simulation';
import { FULL_VEH_EVERY, type FlightMsg, type MyVeh, type PlayerInfo, type ServerMsg, type TileRec, type VehDelta, type VehMsg } from '../src/shared/protocol';
import type { Vehicle } from '../src/shared/sim/network/transit';
import { CHUNK, CHUNK_SHIFT } from '../src/shared/world/tileLayer';
import { townForClient } from '../src/shared/world/town';
import { isDeclining } from '../src/shared/world/towns';
import { type Company, type CompanyState, assetValue, runningCost } from '../src/shared/sim/economy/economy';
import type { Accounts } from './accounts';
import { FacilitySync } from './facilitySync';
import { StructSync } from './structSync';
import { profitTotalOf } from '../src/shared/sim/economy/weekly';
import type { CrossingChange } from '../src/shared/protocol/crossing';
import { vehicleLateMin } from '../src/shared/sim/network/delays';

/** Max side length (tiles) of the area one client may watch. Anything beyond is clipped */
const MAX_VIEW = 512;
const MARGIN = 24;
/** Max chunks newly sent to one client per frame, and the max number remembered as already sent */
const CHUNKS_PER_FRAME = 24;
/** How many offline companies appear in the company list (top by market cap), and how many are recomputed per broadcast */
const OFFLINE_LISTED = 60;
const OFFLINE_REFRESH = 8;
const MAX_SENT_CHUNKS = 6000;
/** Industries this far (tiles) outside a client's view are sent too, so they do not pop in at the edge */
const IND_VIEW_MARGIN = 256;

/** Whether two vehicle field values are the same (numbers, strings, flags, and the arrays and small objects of trail, cars, and flight) */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

/** A rectangle of tiles */
export interface Area {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Client {
  ws: WebSocket;
  /** Watching without an account: gets only what is drawn on the map, and changes nothing in the world */
  watcher?: boolean;
  id: number;
  name: string;
  view: Area;
  /** A place it will look at soon: its chunks are sent beforehand (watchers only) */
  ahead?: Area;
  /** Chunks already sent */
  sent: Set<number>;
  /** Vehicles whose path was sent: id -> path identity */
  paths: Map<number, number>;
  /** The id of the aircraft path each vehicle's screen already has (so the path is sent once) */
  flights: Map<number, number>;
  /** The vehicle fields this client was last sent (so only what changed is sent again), and how many frames it has been sent */
  lastVeh: Map<number, VehMsg>;
  frames: number;
  structVer: number;
  facVer: number;
  townCount: number;
  /** The simulation's townsVer when the town list was last sent */
  townsVer: number;
  /** When the town list was last sent */
  townsAt: number;
  lastDiscover: number;
  /** The company's last notice number this client was sent (-1: none sent yet) */
  noticeSeq: number;
  /** The level crossings this client was told are closed (so only the changes are sent) */
  xc: Set<number>;
  /** The map's delay display is on at this connection (setDelayOverlay; never for watchers, never saved): its frames carry `dl` on the company's own vehicles */
  delayOn?: boolean;
}

/** The company as the screen gets it every second (notices go in their own `notices` message) */
function companyForScreen(co: Company): CompanyState {
  const { notices: _n, noticeSeq: _s, ...rest } = co.toJSON();
  return rest;
}

/** A facility without its business figures, for watchers */
function publicFacility(f: Facility): Facility {
  const { price: _p, elast: _e, rep: _r, visits: _v, dayIncome: _d, income: _i, ad: _a, listedDay: _l, ...shown } = f;
  return shown;
}

/** The shortest time between two town lists to one client while towns are being made */
const TOWNS_EVERY_MS = 2000;

/** How full the vehicles are, in percent (-1 = there are none on the line) */
const loadPct = (sum?: [load: number, cap: number]): number => (sum?.[1] ? Math.round((sum[0] / sum[1]) * 100) : -1);

/** Streams the server's world to each client for just its own view (differences only, in-view only) */
export class Replicator {
  private dirty = new Set<number>();
  private pathIds = new WeakMap<Float64Array, number>();
  private nextPathId = 1;
  private lastStructAt = 0;
  private facPlayer = new FacilitySync();
  private facPublic = new FacilitySync(publicFacility);
  /** Facility messages sent since the server started (for the developer display: read the rate from two samples) */
  readonly facStats = { msgs: 0, bytes: 0 };
  private struct = new StructSync();

  constructor(
    private sim: Simulation,
    private accounts: Accounts,
  ) {
    sim.companyName = (id) => {
      const a = accounts.byId(id);
      return a ? a.company || a.name : (aiProfile(id)?.name ?? '');
    };
    sim.map.onTouch = (x, y) => {
      if (x >= 0 && y >= 0 && x < sim.map.size && y < sim.map.size) this.dirty.add(sim.map.idx(x, y));
    };
  }

  newClient(ws: WebSocket, id: number, name: string): Client {
    return {
      ws,
      id,
      name,
      view: { x0: 0, y0: 0, x1: 0, y1: 0 },
      sent: new Set(),
      paths: new Map(),
      flights: new Map(),
      lastVeh: new Map(),
      frames: 0,
      structVer: -1,
      facVer: -1,
      townCount: -1,
      townsVer: -1,
      townsAt: 0,
      lastDiscover: 0,
      noticeSeq: -1,
      xc: new Set(),
    };
  }

  /**
   * Send the company's unread notices when one was added since the last send (and at login, when there are any).
   * A closed notice is not sent again: the screen has already removed it
   */
  sendNotices(c: Client): void {
    if (c.watcher) return;
    const co = this.sim.players.get(c.id);
    if (!co || co.noticeSeq === c.noticeSeq) return;
    c.noticeSeq = co.noticeSeq;
    if (co.notices.length) this.send(c, { type: 'notices', list: co.notices });
  }

  /**
   * After the frames: the events still waiting belong to companies that are not connected (or got no frame).
   * They are kept in the company's notices, wrapped as `'event'`, so each event goes to one place only (00-interfaces.md 1.5, 3).
   * Computer companies have no one to read them: theirs are dropped
   */
  parkEvents(): void {
    const sim = this.sim;
    for (const id of sim.companyEvents.pendingIds()) {
      const list = sim.companyEvents.take(id);
      const co = sim.players.get(id);
      if (!co || aiProfile(id)) continue;
      for (const ev of list) co.addNotice({ kind: 'event', day: sim.day, ev });
    }
  }

  setView(c: Client, x0: number, y0: number, x1: number, y1: number): void {
    c.view = this.area(x0, y0, x1, y1);
  }

  setAhead(c: Client, a: Area | null): void {
    c.ahead = a ? this.area(a.x0, a.y0, a.x1, a.y1) : undefined;
  }

  /** The part of the map sent for a view: limited in size, with a margin */
  private area(x0: number, y0: number, x1: number, y1: number): Area {
    const cx = (x0 + x1) / 2;
    const cy = (y1 + y0) / 2;
    const hw = Math.min(MAX_VIEW, Math.max(8, x1 - x0)) / 2;
    const hh = Math.min(MAX_VIEW, Math.max(8, y1 - y0)) / 2;
    const S = this.sim.map.size;
    return {
      x0: Math.max(0, Math.floor(cx - hw - MARGIN)),
      y0: Math.max(0, Math.floor(cy - hh - MARGIN)),
      x1: Math.min(S - 1, Math.ceil(cx + hw + MARGIN)),
      y1: Math.min(S - 1, Math.ceil(cy + hh + MARGIN)),
    };
  }

  private send(c: Client, m: ServerMsg): void {
    if (c.ws.readyState === 1) c.ws.send(JSON.stringify(m));
  }

  private chunkKey(cx: number, cy: number): number {
    return cy * Math.ceil(this.sim.map.size / CHUNK) + cx;
  }

  private tileRec(i: number): TileRec {
    const m = this.sim.map;
    return [
      i,
      m.road.get(i),
      m.rail.get(i),
      m.span.get(i),
      m.air.get(i),
      m.building.get(i),
      m.owner.get(i),
      m.infraOwner.get(i),
      m.edits.get(i) ?? -1,
      m.construction.get(i),
      m.subway.get(i),
      m.subwayOwner.get(i),
      m.over.get(i),
      m.overOwner.get(i),
    ];
  }

  private chunkMsg(cx: number, cy: number): ServerMsg {
    const m = this.sim.map;
    const layers = [m.road, m.rail, m.span, m.air, m.building, m.owner, m.infraOwner, m.construction, m.subway, m.subwayOwner, m.over, m.overOwner].map((l) => l.readChunk(cx, cy));
    const [road, rail, span, air, building, owner, infraOwner, , subway, , over] = layers;
    // The layers that make a tile worth sending. Most chunks are open country and have none of them
    const shown = [road, rail, span, air, building, owner, infraOwner, subway, over].filter((l) => l !== null);
    const tiles: number[][] = [];
    if (shown.length) {
      for (let l = 0; l < CHUNK * CHUNK; l++) {
        if (shown.some((s) => s[l] !== 0)) tiles.push([l, ...layers.map((s) => (s ? s[l] : 0))]);
      }
    }
    return { type: 'chunk', cx, cy, tiles, edits: m.editsIn(cx, cy) };
  }

  /** The aircraft's path: the whole path the first time (and when it changes), then only how far it has gone */
  private flightMsg(c: Client, v: Vehicle): FlightMsg | null {
    const f = v.flight;
    if (!f) {
      c.flights.delete(v.id);
      return null;
    }
    if (c.flights.get(v.id) === f.id) return { id: f.id, done: f.done };
    c.flights.set(v.id, f.id);
    return { id: f.id, done: f.done, dist: f.dist, pts: f.pts, sp: f.sp };
  }

  private vehMsg(c: Client, v: Vehicle): VehMsg {
    const pid = this.pathIds.get(v.path) ?? (this.pathIds.set(v.path, this.nextPathId), this.nextPathId++);
    const out: VehMsg = {
      id: v.id,
      routeId: v.routeId,
      modelId: v.modelId,
      mode: v.mode,
      order: v.order,
      pi: v.pi,
      t: v.t,
      state: v.state,
      load: v.load,
      cap: v.cap,
      speed: v.speed,
      trail: v.trail,
      len: v.len,
      flight: this.flightMsg(c, v),
      hx: v.hx,
      hy: v.hy,
      dir: v.dir,
      stuck: v.stuck,
      cars: v.cars,
      hold: v.hold,
      resTo: v.resTo,
      until: v.state === 'load' ? Math.round(v.until) : 0,
      on: v.on ?? 0,
      off: v.off ?? 0,
      back: v.back ?? 0,
    };
    // Only what changes is sent (vehDelta), and the minutes change at most once a game minute: only vehicles in view, late or waiting, add to the frame
    if (c.delayOn && !c.watcher && this.sim.transit.routes.get(v.routeId)?.owner === c.id) out.dl = vehicleLateMin(v);
    if (c.paths.get(v.id) !== pid) {
      out.path = Array.from(v.path);
      c.paths.set(v.id, pid);
    }
    return out;
  }

  /** Only the fields of m that differ from what was last sent to this client (all of them for a vehicle it has not seen, or when full is set) */
  private vehDelta(c: Client, m: VehMsg, full: boolean): VehDelta {
    const last = c.lastVeh.get(m.id);
    // stuck is only ever compared with 20 on the screen: send it as 0 / 1 / ... up to 21, so that a vehicle waiting for a long time does not change every frame
    const next: VehMsg = { ...m, stuck: Math.min(m.stuck, 21) };
    // The trail is copied: a train changes its own list as it moves, and compared with itself it would never look changed
    c.lastVeh.set(m.id, { ...next, trail: [...next.trail], path: undefined });
    if (!last || full) return next;
    const out: VehDelta = { id: m.id };
    for (const k of Object.keys(next) as (keyof VehMsg)[]) {
      if (k === 'id') continue;
      if (k === 'path' ? next.path !== undefined : !sameValue(next[k], last[k])) (out as Record<string, unknown>)[k] = next[k];
    }
    return out;
  }

  private inView(c: Client, v: Vehicle): boolean {
    const m = this.sim.map;
    const { x0, y0, x1, y1 } = c.view;
    if (v.flight) {
      // The box around the aircraft's whole path (it may be anywhere on it)
      const p = v.flight.pts;
      let bx0 = Infinity;
      let by0 = Infinity;
      let bx1 = -Infinity;
      let by1 = -Infinity;
      for (let i = 0; i < p.length; i += 3) {
        bx0 = Math.min(bx0, p[i]);
        bx1 = Math.max(bx1, p[i]);
        by0 = Math.min(by0, p[i + 1]);
        by1 = Math.max(by1, p[i + 1]);
      }
      return bx1 >= x0 && bx0 <= x1 && by1 >= y0 && by0 <= y1;
    }
    const t = v.path[Math.min(v.pi, v.path.length - 1)];
    const x = m.xOf(t);
    const y = m.yOf(t);
    return x >= x0 && x <= x1 && y >= y0 && y <= y1;
  }

  /**
   * Level crossings whose gates went down [tile, 1] or up [tile, 0] in this client's view since its last frame (I-crossing-passengers.md 3.5).
   * Leaving the view counts as going up, and coming into view as going down, so a new or moved view gets every closed one in it. Watchers get them too
   */
  private crossingChanges(c: Client, closed: number[]): CrossingChange[] {
    const m = this.sim.map;
    const { x0, y0, x1, y1 } = c.view;
    const now = new Set<number>();
    for (const i of closed) {
      const x = m.xOf(i);
      const y = m.yOf(i);
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) now.add(i);
    }
    const out: CrossingChange[] = [];
    for (const i of c.xc) if (!now.has(i)) out.push([i, 0]);
    for (const i of now) if (!c.xc.has(i)) out.push([i, 1]);
    c.xc = now;
    return out;
  }

  /** About 10 Hz: in-view vehicles, changed tiles, and newly visible chunks */
  frame(clients: Iterable<Client>): void {
    const sim = this.sim;
    const dirtyTiles = [...this.dirty];
    this.dirty.clear();
    const closed = sim.transit.crossings.closedTiles();
    for (const c of clients) {
      const { x0, y0, x1, y1 } = c.view;
      if (x1 <= x0 && y1 <= y0) continue; // this client has not reported a view yet
      // Chunks that newly came into view (capped per frame; the rest go next frame, so an attack that keeps changing the view cannot keep the server busy generating map data)
      if (c.sent.size > MAX_SENT_CHUNKS) c.sent.clear(); // keep the sent-set from growing forever (forgetting only means resending when the chunk is seen again)
      let budget = CHUNKS_PER_FRAME;
      const cw = Math.ceil(sim.map.size / CHUNK);
      for (const a of c.ahead ? [c.view, c.ahead] : [c.view]) {
        for (let cy = a.y0 >> CHUNK_SHIFT; cy <= a.y1 >> CHUNK_SHIFT; cy++) {
          for (let cx = a.x0 >> CHUNK_SHIFT; cx <= a.x1 >> CHUNK_SHIFT; cx++) {
            if (cx >= cw || cy >= cw) continue;
            const key = this.chunkKey(cx, cy);
            if (c.sent.has(key)) continue;
            if (budget-- <= 0) continue;
            c.sent.add(key);
            this.send(c, this.chunkMsg(cx, cy));
          }
        }
      }
      const tiles: TileRec[] = [];
      for (const i of dirtyTiles) {
        const x = i % sim.map.size;
        const y = (i - x) / sim.map.size;
        if (c.sent.has(this.chunkKey(x >> CHUNK_SHIFT, y >> CHUNK_SHIFT))) tiles.push(this.tileRec(i));
      }
      const veh: VehDelta[] = [];
      const present = new Set<number>();
      const full = c.frames++ % FULL_VEH_EVERY === 0;
      for (const v of sim.transit.vehicles) {
        if (!this.inView(c, v)) continue;
        present.add(v.id);
        veh.push(this.vehDelta(c, this.vehMsg(c, v), full));
      }
      const xc = this.crossingChanges(c, closed);
      // The company's events (never to watchers). Those of a client that gets no frame are moved to its notices by parkEvents
      const ev = c.watcher ? [] : sim.companyEvents.take(c.id);
      const gone: number[] = [];
      for (const id of c.paths.keys()) if (!present.has(id)) gone.push(id);
      for (const id of gone) {
        c.paths.delete(id);
        c.flights.delete(id);
        c.lastVeh.delete(id);
      }
      // Amounts earned by the company's own vehicles and facilities (the client draws them above whatever earned them)
      const earn: [number, number][] = [];
      for (const [vid, amt] of sim.vehicleEarn) {
        const v = sim.transit.vehicles.find((x) => x.id === vid);
        if (v && sim.transit.routes.get(v.routeId)?.owner === c.id && amt >= 1) earn.push([vid, Math.round(amt)]);
      }
      const facEarn: [number, number][] = [];
      for (const [fid, amt] of sim.facilityEarn) {
        const f = sim.map.facilities.find((x) => x.id === fid);
        if (f && f.playerId === c.id && amt >= 1) facEarn.push([fid, Math.round(amt)]);
      }
      this.send(c, {
        type: 'frame',
        tick: sim.tick,
        veh,
        gone,
        tiles,
        ...(xc.length ? { xc } : {}),
        ...(ev.length ? { ev } : {}),
        ...(earn.length ? { earn } : {}),
        ...(facEarn.length ? { facEarn } : {}),
      });
      // Ask for the towns around the view (made little by little in the server loop)
      const now = Date.now();
      if (!c.watcher && now - c.lastDiscover > 1000) {
        c.lastDiscover = now;
        sim.discoverSoon((x0 + x1) / 2, (y0 + y1) / 2, 1);
      }
    }
    sim.vehicleEarn.clear();
    sim.facilityEarn.clear();
  }

  /** Structure (stops, routes, depots, signals, towns, facilities). Sent only to clients where something changed */
  structure(clients: Iterable<Client>): void {
    const sim = this.sim;
    const now = Date.now();
    for (const c of clients) {
      if (c.structVer !== sim.transit.version && now - this.lastStructAt > 400) {
        // Built once per version for everyone (computing the diagram's travel times is expensive); a client that is one version behind gets only the changes
        this.struct.update(sim.transit);
        const msg = this.struct.messageFor(c.structVer, c.watcher);
        c.structVer = sim.transit.version;
        if (msg && c.ws.readyState === 1) c.ws.send(msg);
      }
      if (c.facVer !== sim.map.facilityVer) {
        // Built once per version for everyone; a client that is one version behind gets only the changes
        const sync = c.watcher ? this.facPublic : this.facPlayer;
        sync.update(sim.map.facilityVer, sim.map.facilities);
        const { msg } = sync.messageFor(c.facVer);
        c.facVer = sim.map.facilityVer;
        this.facStats.msgs++;
        this.facStats.bytes += msg.length;
        if (c.ws.readyState === 1) c.ws.send(msg);
      }
      // The list is long and goes out whole, so while towns are still being made it is not sent again for each of them
      // It is also sent again when a tier, multiplier or extent changed at the day close (about once a day)
      if ((c.townCount !== sim.map.towns.length || c.townsVer !== sim.townsVer) && (!sim.discovering || now - c.townsAt > TOWNS_EVERY_MS)) {
        c.townsAt = now;
        c.townCount = sim.map.towns.length;
        c.townsVer = sim.townsVer;
        this.send(c, { type: 'towns', towns: sim.map.towns.map((t) => townForClient(t, isDeclining(t))) });
      }
    }
    if (now - this.lastStructAt > 400) this.lastStructAt = now;
  }

  /** Every second: the company's finances, rivals, rating, rankings, and so on */
  misc(clients: Iterable<Client>): void {
    const sim = this.sim;
    const players = this.playerInfos();
    const online = players.filter((p) => p.online).map((p) => p.name);
    const waiting: [number, number][] = [];
    for (const s of sim.transit.stops.values()) if (s.waiting > 0) waiting.push([s.id, Math.floor(s.waiting)]);
    // Summary of the company's own vehicles (including out-of-view ones). Collected once per owner
    const mine = new Map<number, MyVeh[]>();
    for (const v of sim.transit.vehicles) {
      const owner = sim.transit.routes.get(v.routeId)?.owner;
      if (!owner) continue;
      let pos: { x: number; y: number };
      if (v.mode === 'air') pos = sim.transit.planePos(v);
      else {
        const i = v.path[Math.min(v.pi, v.path.length - 1)];
        pos = { x: sim.map.xOf(i), y: sim.map.yOf(i) };
      }
      let l = mine.get(owner);
      if (!l) mine.set(owner, (l = []));
      l.push([
        v.id,
        v.routeId,
        v.modelId,
        v.mode,
        Math.round(pos.x),
        Math.round(pos.y),
        v.hold ? 3 : v.state === 'noroute' ? 2 : v.state === 'load' ? 1 : 0,
        v.cap ? Math.round((v.load / v.cap) * 100) : 0,
        v.cars,
      ]);
    }
    // Route income, profit, and passengers carried change every day, but the structure (struct) is only sent on change, so send them here every time
    // A client only has the vehicles in its view, so the numbers for the whole route are counted here
    const outN = new Map<number, number>();
    const stopN = new Map<number, number>();
    const load = new Map<number, [load: number, cap: number]>();
    for (const v of sim.transit.vehicles) {
      outN.set(v.routeId, (outN.get(v.routeId) ?? 0) + 1);
      if (v.stuck > 20) stopN.set(v.routeId, (stopN.get(v.routeId) ?? 0) + 1);
      if (v.back !== undefined) continue; // empty, on its way to the depot
      const sum = load.get(v.routeId) ?? [0, 0];
      load.set(v.routeId, [sum[0] + v.load, sum[1] + v.cap]);
    }
    const runCost = new Map<number, number>();
    for (const v of sim.transit.fleet()) runCost.set(v.routeId, (runCost.get(v.routeId) ?? 0) + runningCost(v));
    const routeStats: number[][] = [...sim.transit.routes.values()].map((r) => [
      r.id,
      r.income ?? 0,
      r.profit ?? 0,
      r.carried ?? 0,
      r.toll ?? 0,
      r.rest?.length ?? 0,
      r.restShare ?? 0,
      Math.round(r.late),
      outN.get(r.id) ?? 0,
      stopN.get(r.id) ?? 0,
      loadPct(load.get(r.id)),
      Math.round(runCost.get(r.id) ?? 0),
    ]);
    // Where the resting vehicles are: each company only gets its own
    const resting = new Map<number, [number, number, number][]>();
    for (const r of sim.transit.routes.values()) {
      if (!r.owner || !r.rest?.length) continue;
      const at = new Map<number, number>();
      for (const x of r.rest) at.set(x.depot, (at.get(x.depot) ?? 0) + 1);
      const own = resting.get(r.owner) ?? [];
      for (const [depot, n] of at) own.push([r.id, depot, n]);
      resting.set(r.owner, own);
    }
    // Industry (only in worlds with it): cargo waiting at stops, and the industries near each client's view
    const ind = sim.industry;
    const cargoWait: [number, number, number, number][] = [];
    if (ind)
      for (const s of sim.transit.stops.values()) {
        const c = s.cargo;
        if (c && ((c.ore ?? 0) >= 1 || (c.steel ?? 0) >= 1 || (c.goods ?? 0) >= 1))
          cargoWait.push([s.id, Math.floor(c.ore ?? 0), Math.floor(c.steel ?? 0), Math.floor(c.goods ?? 0)]);
      }
    for (const c of clients) {
      const near = ind
        ? ind.near(c.view.x0 - IND_VIEW_MARGIN, c.view.y0 - IND_VIEW_MARGIN, c.view.x1 + IND_VIEW_MARGIN, c.view.y1 + IND_VIEW_MARGIN).map((i) => ind.view(i))
        : null;
      this.send(c, {
        type: 'misc',
        routeStats,
        resting: resting.get(c.id) ?? [],
        myVehicles: mine.get(c.id) ?? [],
        tick: sim.tick,
        company: companyForScreen(sim.playerCompany(c.id)),
        rating: sim.multi ? sim.ratingOf(c.id) : sim.rating,
        delivered: sim.transit.delivered,
        transfers: sim.transit.transfers,
        waiting,
        players,
        online,
        pacts: sim.pacts.toJSON(),
        weekly: sim.weekly.toJSON(),
        gov: sim.govInfoFor(c.id),
        news: sim.news.slice(-20),
        ...(near ? { ind: near, cargoWait } : {}),
      });
      this.sendNotices(c);
    }
  }

  /** List info for one company (computing asset value and so on is costly, so it is not done for everyone every time) */
  private computeInfo(id: number): PlayerInfo | null {
    const sim = this.sim;
    const co = sim.players.get(id);
    const a = this.accounts.byId(id);
    const profile = aiProfile(id);
    if (!co || (!a && !profile)) return null;
    const assets = assetValue(sim.map, sim.transit, id);
    let passengers = 0;
    for (const r of sim.transit.routes.values()) if (r.owner === id) passengers += r.carried ?? 0;
    return {
      id,
      name: a?.name ?? profile!.name,
      company: a ? a.company || a.name : profile!.name,
      bio: a?.bio ?? '',
      color: a?.color ?? profile!.color,
      ...(profile ? { ai: { kind: profile.kind, style: profile.style } } : {}),
      online: sim.online.has(id),
      marketCap: co.marketCap,
      price: co.stock,
      netWorth: co.netWorth(assets),
      profit: co.profitStats().avg,
      passengers: Math.floor(passengers),
      profitTotal: profitTotalOf(co),
    };
  }

  /** The list info last computed for an offline company */
  private infoCache = new Map<number, PlayerInfo>();
  private refreshCursor = 0;

  /**
   * The company list to broadcast. There is no cap on the number of accounts, so it is not sent for everyone:
   * online companies are computed every time, and offline ones only for the top OFFLINE_LISTED by market cap
   * (offline companies are frozen, so recomputing OFFLINE_REFRESH of them at a time in rotation is enough)
   */
  private playerInfos(): PlayerInfo[] {
    const sim = this.sim;
    const out: PlayerInfo[] = [];
    const offline: number[] = [];
    for (const id of sim.players.keys()) {
      if (!sim.online.has(id)) {
        offline.push(id);
        continue;
      }
      const info = this.computeInfo(id);
      if (info) {
        this.infoCache.set(id, info);
        out.push(info);
      }
    }
    for (let k = 0; k < Math.min(OFFLINE_REFRESH, offline.length); k++) {
      const id = offline[this.refreshCursor++ % offline.length];
      const info = this.computeInfo(id);
      if (info) this.infoCache.set(id, info);
    }
    const listed: PlayerInfo[] = [];
    for (const id of offline) {
      const info = this.infoCache.get(id);
      if (info) listed.push({ ...info, online: false });
    }
    listed.sort((x, y) => y.marketCap - x.marketCap);
    out.push(...listed.slice(0, OFFLINE_LISTED));
    return out;
  }
}
