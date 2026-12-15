import type { GameMap } from '../../world/gameMap';
import type { Route, Stop, Transit, Vehicle } from '../network/transit';
import { CATCH } from '../network/types';
import { cargoFare, fareDemand, fareMulOf } from '../network/fares';
import { CARGO_KEYS, CARGO_WAIT_CAP, type CargoKey, type IndustryKind, GOODS_GROWTH, GOODS_MIN_POP, IND_REGION, IND_SIZE, MAX_IND_SIZE, INDUSTRY_SPECS } from './config';
import { mineOutputMultiplier, produce, receive, updateProcessorPrice, updateRate, updateTown } from './economy';
import { industrySiteFree, nearbyIndustrySite, placeIndustriesRegion, regionKey, regionsPerSide } from './placement';
import type { Industry, IndustrySave, IndustryView, TownDemand } from './types';

export * from './config';

/** Cargo types a stop takes (shared by the server and the screen): inputs of the industries in its catchment, and goods for a big enough town */
export function stopAccepts(stop: Stop, kindOf: (id: number) => IndustryKind | undefined, town: { pop: number } | undefined): Set<CargoKey> {
  const out = new Set<CargoKey>();
  for (const id of stop.inds ?? []) {
    const k = kindOf(id);
    const input = k && INDUSTRY_SPECS[k].input;
    if (input) out.add(input);
  }
  if (town && town.pop >= GOODS_MIN_POP && stop.pop > 0) out.add('goods');
  return out;
}
export * from './types';

/**
 * The industries of a world (phase 1: iron ore -> steel -> goods -> towns).
 * Holds their state, places them region by region, runs production and the monthly update, and moves cargo between stops and vehicles.
 * It is created only when the world has industry turned on; without it nothing in the transit network changes.
 */
export class Industries {
  readonly list: Industry[] = [];
  private byId = new Map<number, Industry>();
  private unreserved = new Set<number>();
  private byRegion = new Map<number, Industry[]>();
  readonly towns = new Map<number, TownDemand>();
  readonly regions = new Set<number>();
  /** The month index the monthly update last ran for (-1: never) */
  month = -1;
  /** Increases when industries appear (the screen redraws them) */
  version = 0;

  constructor(
    private readonly map: GameMap,
    private readonly t: Transit,
  ) {
    t.industriesNear = (x0, y0, x1, y1) => this.near(x0, y0, x1, y1).map((i) => i.id);
    t.cargoLoad = (v, route, stop) => this.load(v, route, stop);
    t.cargoUnload = (v, route, stop) => this.unload(v, route, stop);
  }

  get(id: number): Industry | undefined {
    return this.byId.get(id);
  }

  /** Put an industry in (placement, loading, and tests) */
  place(ind: Industry): void {
    if (this.byId.has(ind.id)) return;
    const size = IND_SIZE[ind.kind];
    if (industrySiteFree(this.map, ind.x, ind.y, size)) this.map.reserveIndustrySite(ind.x, ind.y, size);
    else this.unreserved.add(ind.id);
    this.list.push(ind);
    this.byId.set(ind.id, ind);
    const key = regionKey(this.map.size, Math.floor(ind.x / IND_REGION), Math.floor(ind.y / IND_REGION));
    let l = this.byRegion.get(key);
    if (!l) this.byRegion.set(key, (l = []));
    l.push(ind);
  }

  /** Place the industries of a region once, after its towns exist */
  ensureRegion(rx: number, ry: number): void {
    const key = regionKey(this.map.size, rx, ry);
    if (this.regions.has(key)) return;
    this.regions.add(key);
    for (const ind of placeIndustriesRegion(this.map, rx, ry, this.map.towns)) this.place(ind);
    this.version++;
  }

  /** Place industries in every region that has towns (small maps at the start; old saves when industry is turned on) */
  ensureAll(): void {
    const n = regionsPerSide(this.map.size);
    const keys = this.map.chunked ? [...this.map.townRegions] : Array.from({ length: n * n }, (_, k) => k);
    for (const k of keys) this.ensureRegion(k % n, Math.floor(k / n));
  }

  /** Industries whose square touches the rectangle (inclusive) */
  near(x0: number, y0: number, x1: number, y1: number): Industry[] {
    const out: Industry[] = [];
    const n = regionsPerSide(this.map.size);
    // An industry belongs to the region of its top-left tile, so look one region further up and left
    const rx0 = Math.max(0, Math.floor((x0 - MAX_IND_SIZE + 1) / IND_REGION));
    const ry0 = Math.max(0, Math.floor((y0 - MAX_IND_SIZE + 1) / IND_REGION));
    const rx1 = Math.min(n - 1, Math.floor(x1 / IND_REGION));
    const ry1 = Math.min(n - 1, Math.floor(y1 / IND_REGION));
    for (let ry = ry0; ry <= ry1; ry++)
      for (let rx = rx0; rx <= rx1; rx++)
        for (const ind of this.byRegion.get(ry * n + rx) ?? []) {
          const end = IND_SIZE[ind.kind] - 1;
          if (ind.x + end >= x0 && ind.x <= x1 && ind.y + end >= y0 && ind.y <= y1) out.push(ind);
        }
    return out;
  }

  // ---------------------------------------------------------------- Stops

  /** Cargo types a stop takes: the inputs of industries in its catchment, and goods if it serves a town big enough */
  accepts(stop: Stop): Set<CargoKey> {
    return stopAccepts(stop, (id) => this.byId.get(id)?.kind, this.map.towns[stop.townId - 1]);
  }

  /** Freight service at each stop: weight = vehicles of freight routes that stop there, scaled by how cheap their fares are */
  private serviceByStop(): Map<number, number> {
    const veh = new Map<number, number>();
    for (const v of this.t.vehicles) veh.set(v.routeId, (veh.get(v.routeId) ?? 0) + 1);
    const out = new Map<number, number>();
    for (const r of this.t.routes.values()) {
      if (!r.freight || (r.owner && this.t.frozen.has(r.owner))) continue;
      const n = veh.get(r.id) ?? 0;
      if (!n) continue;
      const w = n * fareDemand(fareMulOf(r));
      for (const id of new Set(r.orders.map((o) => o.stopId))) out.set(id, (out.get(id) ?? 0) + w);
    }
    return out;
  }

  /** One production step: every industry makes its output, and it flows to the served stops around it (better service gets more) */
  step(): void {
    const service = this.serviceByStop();
    const stopsOf = new Map<number, Stop[]>();
    for (const s of this.t.stops.values()) {
      if (!s.inds || !service.has(s.id)) continue;
      for (const id of s.inds) {
        let l = stopsOf.get(id);
        if (!l) stopsOf.set(id, (l = []));
        l.push(s);
      }
    }
    for (const ind of this.list) {
      const made = produce(ind, ind.kind === 'mine' ? mineOutputMultiplier(this.map.seed, ind.id, this.month) : 1);
      if (made <= 0) continue;
      const type = INDUSTRY_SPECS[ind.kind].output;
      // A stop that itself takes this cargo is left out (it would only go round in circles)
      const to = (stopsOf.get(ind.id) ?? []).filter((s) => !this.accepts(s).has(type));
      ind.mShip += this.distribute(to, type, made, service);
    }
  }

  /** Share `units` among stops by their service weight (each capped at CARGO_WAIT_CAP). Returns the units placed */
  distribute(stops: Stop[], type: CargoKey, units: number, service: Map<number, number>): number {
    if (!stops.length || units <= 0) return 0;
    const total = stops.reduce((a, s) => a + (service.get(s.id) ?? 0), 0);
    if (total <= 0) return 0;
    let placed = 0;
    let left = units;
    const sorted = [...stops].sort((a, b) => (service.get(b.id) ?? 0) - (service.get(a.id) ?? 0) || a.id - b.id);
    sorted.forEach((s, k) => {
      const want = k === sorted.length - 1 ? left : Math.round((units * (service.get(s.id) ?? 0)) / total);
      const c = (s.cargo ??= {});
      const room = Math.max(0, CARGO_WAIT_CAP - (c[type] ?? 0));
      const n = Math.max(0, Math.min(want, left, room));
      if (n > 0) c[type] = (c[type] ?? 0) + n;
      placed += n;
      left -= Math.min(want, left);
    });
    return placed;
  }

  /** Cargo types this route can deliver somewhere (taken by at least one of its stops other than `here`) */
  private deliverable(route: Route, here: number): Set<CargoKey> {
    const out = new Set<CargoKey>();
    for (const o of route.orders) {
      if (o.stopId === here) continue;
      const s = this.t.stops.get(o.stopId);
      if (s) for (const k of this.accepts(s)) out.add(k);
    }
    return out;
  }

  /** A freight vehicle at a stop: load waiting cargo that some other stop of its route takes */
  load(v: Vehicle, route: Route, stop: Stop): void {
    if (v.load >= v.cap || !stop.cargo) return;
    const here = this.accepts(stop);
    const can = this.deliverable(route, stop.id);
    for (const k of CARGO_KEYS) {
      const waiting = Math.floor(stop.cargo[k] ?? 0);
      if (waiting <= 0 || here.has(k) || !can.has(k)) continue;
      const take = Math.min(waiting, v.cap - v.load);
      if (take <= 0) break;
      stop.cargo[k] = waiting - take;
      const lots = (v.freight ??= []);
      const same = lots.find((l) => l[0] === k && l[2] === stop.id);
      if (same) same[1] += take;
      else lots.push([k, take, stop.id]);
      v.load += take;
      v.on = (v.on ?? 0) + take;
      stop.traffic = (stop.traffic ?? 0) + take;
    }
  }

  /** A freight vehicle arrives: cargo the stop takes is delivered (and paid for by distance, type and the receiver's price) */
  unload(v: Vehicle, route: Route, stop: Stop): void {
    if (!v.freight?.length) return;
    const here = this.accepts(stop);
    const keep: typeof v.freight = [];
    for (const lot of v.freight) {
      const [k, units, from] = lot;
      if (!here.has(k)) {
        keep.push(lot);
        continue;
      }
      const price = this.deliver(stop, k, units);
      const src = this.t.stops.get(from);
      const tiles = src ? Math.abs(src.x - stop.x) + Math.abs(src.y - stop.y) : 0;
      this.t.onFare?.(v.mode, cargoFare(k, units, tiles, price * fareMulOf(route)), v.routeId, v.id);
      v.load -= units;
      v.off = (v.off ?? 0) + units;
      stop.traffic = (stop.traffic ?? 0) + units;
    }
    v.freight = keep;
    if (v.load < 0) v.load = 0;
  }

  /** Hand cargo to whoever takes it at this stop. Returns the price multiplier paid */
  private deliver(stop: Stop, k: CargoKey, units: number): number {
    if (k === 'goods') {
      const town = this.map.towns[stop.townId - 1];
      if (!town) return 1;
      const d = this.townDemand(town.id);
      d.stock += units;
      d.mGot += units;
      town.pax += units * GOODS_GROWTH; // goods delivered make the town grow faster, like riders do
      return d.price;
    }
    // The processor nearby that takes it and pays the most
    let best: Industry | undefined;
    for (const id of stop.inds ?? []) {
      const ind = this.byId.get(id);
      if (ind && INDUSTRY_SPECS[ind.kind].input === k && (!best || ind.price > best.price)) best = ind;
    }
    if (!best) return 1;
    receive(best, units);
    return best.price;
  }

  townDemand(id: number): TownDemand {
    let d = this.towns.get(id);
    if (!d) this.towns.set(id, (d = { id, stock: 0, price: 1, mGot: 0, lastGot: 0 }));
    return d;
  }

  // ---------------------------------------------------------------- Monthly

  /** Monthly update (called when a new month starts): working rates, prices, and towns using up goods */
  monthly(month: number): void {
    if (month === this.month) return;
    this.month = month;
    for (const ind of this.list) {
      updateRate(ind);
      updateProcessorPrice(ind);
    }
    for (const d of this.towns.values()) updateTown(d, this.map.towns[d.id - 1]?.pop ?? 0);
  }

  // ---------------------------------------------------------------- Save and screen

  save(): IndustrySave {
    return { v: 1, list: this.list.map((i) => ({ ...i })), towns: [...this.towns.values()].map((d) => ({ ...d })), regions: [...this.regions], month: this.month };
  }

  restore(d: IndustrySave): void {
    this.list.length = 0;
    this.byId.clear();
    this.byRegion.clear();
    this.map.industryTiles.clear();
    this.unreserved.clear();
    const overlapping: Industry[] = [];
    // Reserve the valid saved sites first, so a relocated industry cannot displace one.
    for (const { sites: _sites, gen: _gen, life: _life, ...ind } of d.list ?? []) {
      if (industrySiteFree(this.map, ind.x, ind.y, IND_SIZE[ind.kind])) this.place(ind);
      else overlapping.push(ind);
    }
    const stopsByIndustry = new Map<number, Stop[]>();
    if (overlapping.length) {
      for (const stop of this.t.stops.values()) {
        if (stop.kind !== 'road') continue;
        for (const id of stop.inds ?? []) {
          let stops = stopsByIndustry.get(id);
          if (!stops) stopsByIndustry.set(id, (stops = []));
          stops.push(stop);
        }
      }
    }
    for (const ind of overlapping) {
      const stops = stopsByIndustry.get(ind.id) ?? [];
      const edge = IND_SIZE[ind.kind] - 1;
      const radius = CATCH.road;
      const site = nearbyIndustrySite(this.map, ind, (x, y) => stops.every((s) => x <= s.x + radius && y <= s.y + radius && x + edge >= s.x - radius && y + edge >= s.y - radius));
      if (site) [ind.x, ind.y] = site;
      // Keep it operating at the old location if every nearby footprint is occupied.
      this.place(ind);
    }
    for (const s of this.t.stops.values()) if (!s.waypoint) this.t.flow.refreshIndustryCatchment(s);
    this.towns.clear();
    for (const t of d.towns ?? []) this.towns.set(t.id, { ...t });
    this.regions.clear();
    for (const r of d.regions ?? []) this.regions.add(r);
    this.month = d.month ?? -1;
    this.version++;
  }

  view(i: Industry): IndustryView {
    return {
      id: i.id,
      kind: i.kind,
      x: i.x,
      y: i.y,
      rate: Math.round(i.rate * 100),
      price: Math.round(i.price * 100),
      stock: Math.floor(i.stock),
      prod: i.lastProd,
      share: Math.round(i.lastShare * 100),
      idle: !!i.idle,
      ...(this.unreserved.has(i.id) ? { unreserved: true } : {}),
    };
  }
}
