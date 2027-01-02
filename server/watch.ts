/**
 * Watching without logging in. A watcher gets the map and the moving vehicles around one spot, chosen by the server (a "TV camera" that
 * follows a vehicle for a while, then cuts to another). It cannot act: the only thing it may send is which company to follow.
 * It never gets finances, chat, or anything else that is not drawn on the map.
 */
import type { WebSocket } from 'ws';
import { aiProfile } from '../src/shared/sim/economy/aiCompanies';
import type { Simulation } from '../src/shared/sim/simulation';
import type { ServerMsg, WatchCompany, WatchShot, WatchTown } from '../src/shared/protocol';
import { AHEAD_MS, SHOT_MS } from '../src/shared/watch';
import type { Vehicle } from '../src/shared/sim/network/transit';
import type { Accounts } from './accounts';
import { messageLimit } from './limits';
import type { Client, Replicator } from './replicate';

/** Half the side (tiles) of the area sent around the camera */
const RADIUS = 40;
/** Max companies listed on the watch page */
const LISTED = 30;
/** Vehicles compared when the camera looks for its next one (picked at random, so that it stays cheap in a big world) */
const CANDIDATES = 40;
/** After this many vehicles the camera shows a town once */
const VEHICLES_PER_TOWN = 3;
/** Towns the camera takes turns to show, the biggest first (the stream ranks the first of them) */
const SIGHTS = 12;
/** Half the side (tiles) of the area looked at to tell how lively a place is */
const NEAR = 9;

interface Watcher {
  client: Client;
  /** The company the watcher chose to follow (null = let the server choose) */
  pick: number | null;
}

interface Shot extends WatchShot {
  since: number;
}

export class WatchHub {
  private watchers = new Map<WebSocket, Watcher>();
  /** Connections that are the video stream's own browser page (?stream=1) */
  private streamSockets = new Set<WebSocket>();
  /** One camera per choice, shared by everyone who made it (key 0 = no choice) */
  private shots = new Map<number, Shot>();
  /** What each camera shows next, once it is decided */
  private nexts = new Map<number, Shot>();
  /** Vehicles shown since the last town, and the towns shown lately */
  private sinceTown = 0;
  private seenTowns: number[] = [];
  /** Routes shown lately: other ones come first */
  private seenRoutes: number[] = [];

  constructor(
    private sim: Simulation,
    private accounts: Accounts,
    private repl: Replicator,
    readonly max: number,
    private now: () => number = Date.now,
    private random: () => number = Math.random,
  ) {}

  get count(): number {
    return this.watchers.size;
  }

  /** How many stream pages are connected now */
  get streamers(): number {
    return this.streamSockets.size;
  }

  clients(): Client[] {
    return [...this.watchers.values()].map((w) => w.client);
  }

  /** Take a new connection. `players` is the number of people playing now */
  add(ws: WebSocket, world: { size: number; seed: number }, version: string, players: number, streamer = false): void {
    if (this.watchers.size >= this.max) return void ws.close(4003, 'full');
    if (streamer) this.streamSockets.add(ws);
    const w: Watcher = { client: { ...this.repl.newClient(ws, -1, ''), watcher: true }, pick: null };
    this.watchers.set(ws, w);
    const limit = messageLimit();
    ws.on('message', (data) => {
      const verdict = limit();
      if (verdict === 'close') return void ws.terminate();
      if (verdict === 'drop') return;
      let m: unknown;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      const pick = (m as { type?: unknown; company?: unknown } | null)?.type === 'pick' ? (m as { company?: unknown }).company : undefined;
      if (pick === null) w.pick = null;
      else if (typeof pick === 'number' && Number.isInteger(pick) && this.sim.players.has(pick)) w.pick = pick;
      else return;
      this.aim([w]);
      this.report([w], players);
    });
    const drop = () => {
      this.watchers.delete(ws);
      this.streamSockets.delete(ws);
    };
    ws.on('close', drop);
    ws.on('error', drop);
    this.send(w, { type: 'watchinit', world, version });
    this.aim([w]);
    this.report([w], players);
  }

  /** Point each watcher's view at its camera's current spot. Call before every broadcast */
  aim(list: Iterable<Watcher> = this.watchers.values()): void {
    for (const w of list) {
      const s = this.shotFor(w.pick);
      this.repl.setView(w.client, s.x - RADIUS, s.y - RADIUS, s.x + RADIUS, s.y + RADIUS);
      const n = this.nextFor(w.pick);
      this.repl.setAhead(w.client, n && { x0: n.x - RADIUS, y0: n.y - RADIUS, x1: n.x + RADIUS, y1: n.y + RADIUS });
    }
  }

  /** Tell watchers what they are looking at and who is in the world. About once a second */
  report(list: Iterable<Watcher> = this.watchers.values(), players = 0): void {
    const companies = this.companies();
    const towns: WatchTown[] = this.biggest(SIGHTS).map((t) => ({ name: t.name, pop: Math.round(t.pop) })); // the population can be fractional while a town rises a tier;
    for (const w of list) {
      const { since: _, ...shot } = this.shotFor(w.pick);
      const n = this.nextFor(w.pick);
      this.send(w, { type: 'watch', tick: this.sim.tick, shot, next: n && { x: n.x, y: n.y, ...(n.wide ? { wide: true } : {}) }, pick: w.pick, companies, towns, players });
    }
  }

  private send(w: Watcher, m: ServerMsg): void {
    if (w.client.ws.readyState === 1) w.client.ws.send(JSON.stringify(m));
  }

  private ownerOf(v: Vehicle): number | undefined {
    return this.sim.transit.routes.get(v.routeId)?.owner;
  }

  private spot(v: Vehicle): { x: number; y: number } {
    const p = v.mode === 'air' ? this.sim.transit.planePos(v) : this.sim.transit.position(v);
    return { x: Math.round(p.x), y: Math.round(p.y) };
  }

  /** The camera for a choice: keeps following its vehicle until the time is up or the vehicle is gone */
  shotFor(pick: number | null): Shot {
    const key = pick ?? 0;
    const prev = this.shots.get(key);
    if (prev && this.now() - prev.since < SHOT_MS && this.follow(prev)) return prev;
    const planned = this.nexts.get(key);
    this.nexts.delete(key);
    const next = planned && this.follow(planned) ? { ...planned, since: this.now() } : this.choose(pick, prev?.vehicle ?? null);
    this.shots.set(key, next);
    return next;
  }

  /** Where the camera for a choice cuts to next. null until shortly before the cut */
  private nextFor(pick: number | null): Shot | null {
    const key = pick ?? 0;
    const shot = this.shotFor(pick);
    if (this.now() - shot.since < SHOT_MS - AHEAD_MS) return null;
    const planned = this.nexts.get(key);
    if (planned && this.follow(planned)) return planned;
    const next = this.choose(pick, shot.vehicle);
    this.nexts.set(key, next);
    return next;
  }

  /** Move a shot to where its vehicle is now. false = the vehicle is gone */
  private follow(shot: Shot): boolean {
    if (shot.vehicle === null) return true;
    const v = this.sim.transit.vehicles.find((x) => x.id === shot.vehicle);
    if (v) Object.assign(shot, this.spot(v));
    return !!v;
  }

  private biggest(n: number) {
    return [...this.sim.map.towns].sort((a, b) => b.pop - a.pop).slice(0, n);
  }

  /** How built-up a place is (0..1) */
  private built(x: number, y: number): number {
    const m = this.sim.map;
    let n = 0;
    let all = 0;
    for (let dy = -NEAR; dy <= NEAR; dy += 2)
      for (let dx = -NEAR; dx <= NEAR; dx += 2) {
        all++;
        if (m.inBounds(x + dx, y + dy) && m.building.get(m.idx(x + dx, y + dy))) n++;
      }
    return n / all;
  }

  /** How much there is to see while following a vehicle: buildings where it is and where it will be, other vehicles, a stop just ahead */
  private interest(v: Vehicle, others: readonly { x: number; y: number }[]): number {
    const m = this.sim.map;
    const at = this.spot(v);
    let built = this.built(at.x, at.y);
    if (v.mode !== 'air' && v.path.length) {
      const last = v.path.length - 1;
      const later = [10, 20].map((k) => v.path[Math.min(last, v.pi + k)]);
      built = (built + later.reduce((a, i) => a + this.built(m.xOf(i), m.yOf(i)), 0)) / 3;
    }
    const near = others.filter((o) => Math.abs(o.x - at.x) < 12 && Math.abs(o.y - at.y) < 12).length;
    let score = Math.min(1, built * 2.5) + Math.min(5, near) * 0.12;
    if (v.mode === 'air') score += 0.35;
    else if (v.state === 'move' && v.path.length - v.pi < 25) score += 0.2;
    if (v.mode === 'rail') score += 0.15 + Math.min(10, v.cars) * 0.03;
    if (v.back !== undefined || v.hold || v.stuck > 50) score -= 0.5;
    if (this.seenRoutes.includes(v.routeId)) score -= 0.4;
    return score;
  }

  /** The vehicle most worth following out of a random few. A little chance keeps it from always being the same ones */
  private best(vehicles: Vehicle[]): Vehicle {
    const pool = [...vehicles];
    const few: Vehicle[] = [];
    while (pool.length && few.length < CANDIDATES) few.push(...pool.splice(Math.floor(this.random() * pool.length), 1));
    const spots = new Map(few.map((v) => [v, this.spot(v)]));
    const scored = few.map((v) => ({
      v,
      s:
        this.interest(
          v,
          [...spots].filter(([o]) => o !== v).map(([, p]) => p),
        ) +
        this.random() * 0.4,
    }));
    return scored.reduce((a, b) => (b.s > a.s ? b : a)).v;
  }

  /** A big town that has not been shown lately */
  private sight(since: number): Shot | null {
    const towns = this.biggest(SIGHTS);
    const fresh = towns.filter((t) => !this.seenTowns.includes(t.id));
    const from = fresh.length ? fresh : towns;
    if (!from.length) return null;
    const town = from[Math.floor(this.random() * from.length)];
    this.seenTowns = [...this.seenTowns, town.id].slice(-Math.floor(SIGHTS / 2));
    return { x: town.x, y: town.y, vehicle: null, company: null, route: null, town: town.name, wide: true, since };
  }

  private choose(pick: number | null, last: number | null): Shot {
    const t = this.sim.transit;
    const since = this.now();
    let vehicles = t.vehicles.filter((v) => {
      const o = this.ownerOf(v);
      return o !== undefined && v.state !== 'noroute' && (pick === null || o === pick);
    });
    // Companies that are playing now come first: their vehicles are the ones that move
    const active = vehicles.filter((v) => this.sim.online.has(this.ownerOf(v)!));
    if (active.length) vehicles = active;
    if (vehicles.length > 1) vehicles = vehicles.filter((v) => v.id !== last);
    if (pick === null && this.sinceTown >= VEHICLES_PER_TOWN) {
      this.sinceTown = 0;
      const sight = this.sight(since);
      if (sight) return sight;
    }
    if (vehicles.length) {
      if (pick === null) this.sinceTown++;
      const v = this.best(vehicles);
      this.seenRoutes = [...this.seenRoutes, v.routeId].slice(-6);
      return { ...this.spot(v), vehicle: v.id, company: this.ownerOf(v)!, route: t.routes.get(v.routeId)!.name, town: null, since };
    }
    // No vehicle to follow: a stop of the chosen company, or one of the biggest towns
    const stops = [...t.routes.values()].filter((r) => r.owner === pick).flatMap((r) => r.orders.map((o) => t.stops.get(o.stopId)));
    const stop = pick !== null ? stops.find((s) => !!s) : undefined;
    if (stop) return { x: stop.x, y: stop.y, vehicle: null, company: pick, route: null, town: null, since };
    const mid = Math.floor(this.sim.map.size / 2);
    return this.sight(since) ?? { x: mid, y: mid, vehicle: null, company: null, route: null, town: null, since };
  }

  /** Companies that have vehicles, the ones playing now first */
  private companies(): WatchCompany[] {
    const count = new Map<number, number>();
    for (const v of this.sim.transit.vehicles) {
      const o = this.ownerOf(v);
      if (o !== undefined) count.set(o, (count.get(o) ?? 0) + 1);
    }
    const out: WatchCompany[] = [];
    for (const [id, vehicles] of count) {
      const a = this.accounts.byId(id);
      const ai = aiProfile(id);
      if ((!a && !ai) || a?.banned) continue;
      out.push({ id, name: a ? a.company || a.name : ai!.name, color: a?.color ?? ai!.color, vehicles, online: this.sim.online.has(id), ai: !!ai });
    }
    out.sort((x, y) => Number(y.online) - Number(x.online) || y.vehicles - x.vehicles);
    return out.slice(0, LISTED);
  }
}
