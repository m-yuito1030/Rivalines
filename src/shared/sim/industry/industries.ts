import type { GameMap } from '../../world/gameMap';
import { NULL_BUS, type SimBus } from '../events';
import type { Route, Stop, Transit, Vehicle } from '../network/transit';
import { CATCH } from '../network/types';
import { cargoFare, fareDemand, fareMulOf } from '../network/fares';
import {
  CARGO_KEYS,
  CARGO_WAIT_CAP,
  type CargoKey,
  type IndustryKind,
  GOODS_GROWTH,
  GOODS_MIN_POP,
  IND_REGION,
  IND_SIZE,
  MAX_IND_SIZE,
  INDUSTRY_SPECS,
  SUPPLY_DAYS,
  WOOD_PER_HOUSE,
  isTownCargo,
  TOWN_CARGO,
  type TownCargo,
} from './config';
import { mineOutputMultiplier, produce, receive, townDemandOf, updateProcessorPrice, updateRate, updateTown } from './economy';
import { drain, industrySiteFree, nearbyIndustrySite, placeIndustriesRegionSteps, placeNewIndustriesRegionSteps, regionKey, regionsPerSide } from './placement';
import type { Industry, IndustrySave, IndustrySaveV1, IndustryView, TownCargoState, TownDemand } from './types';

export * from './config';

/** Cargo types a stop takes (shared by the server and the screen): inputs of the industries in its catchment, and the town cargo (goods, food, lumber) for a big enough town */
export function stopAccepts(stop: Stop, kindOf: (id: number) => IndustryKind | undefined, town: { pop: number } | undefined): Set<CargoKey> {
  const out = new Set<CargoKey>();
  for (const id of stop.inds ?? []) {
    const k = kindOf(id);
    for (const input of (k && INDUSTRY_SPECS[k].inputs) || []) out.add(input);
  }
  if (town && town.pop >= GOODS_MIN_POP && stop.pop > 0) for (const k of TOWN_CARGO) out.add(k);
  return out;
}
export * from './types';

const emptyGot30 = (): Record<TownCargo, number[]> => ({ goods: [], food: [], lumber: [] });

function copyTown(t: TownDemand): TownDemand {
  const by: TownDemand['by'] = {};
  for (const k of TOWN_CARGO) {
    const c = t.by?.[k];
    if (c) by[k] = { ...c };
  }
  const got30 = emptyGot30();
  for (const k of TOWN_CARGO) got30[k] = [...(t.got30?.[k] ?? [])];
  return { id: t.id, by, got30 };
}

/** A v1 town (goods only) in the v2 form */
function townFromV1(t: IndustrySaveV1['towns'][number]): TownDemand {
  return { id: t.id, by: { goods: { stock: t.stock, price: t.price, mGot: t.mGot, lastGot: t.lastGot } }, got30: emptyGot30() };
}

/**
 * The industries of a world (the iron, food and wood chains, ending in towns).
 * Holds their state, places them region by region, runs production and the monthly update, and moves cargo between stops and vehicles.
 * It is created only when the world has industry turned on; without it nothing in the transit network changes.
 */
export class Industries {
  readonly list: Industry[] = [];
  private byId = new Map<number, Industry>();
  private unreserved = new Set<number>();
  private byRegion = new Map<number, Industry[]>();
  readonly towns = new Map<number, TownDemand>();
  /** Regions whose iron chain has been placed */
  readonly regions = new Set<number>();
  /** Regions whose v3 kinds (the food and wood chains) have been placed: apart from `regions`, so an old world gets them later */
  readonly regions3 = new Set<number>();
  /** The month index the monthly update last ran for (-1: never) */
  month = -1;
  /** Increases when industries appear (the screen redraws them) */
  version = 0;

  constructor(
    private readonly map: GameMap,
    private readonly t: Transit,
    /** The simulation's event bus (00-interfaces.md 1.1): `cargoDelivered` goes out on it. Unit tests leave it out */
    private readonly bus: SimBus = NULL_BUS,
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

  /** Place the industries of a region once, after its towns exist: the iron chain first, then the v3 kinds (each only once) */
  ensureRegion(rx: number, ry: number): void {
    drain(this.ensureRegionSteps(rx, ry));
  }

  /**
   * ensureRegion a little at a time (the server runs it within the time budget of each loop, like the towns of a new region).
   * The region is marked at once; the caller must run it to the end before saving (Simulation.finishRegion does).
   * A site built on while the search went on is skipped.
   */
  *ensureRegionSteps(rx: number, ry: number): Generator<void, void> {
    const key = regionKey(this.map.size, rx, ry);
    if (this.regions.has(key) && this.regions3.has(key)) return;
    if (!this.regions.has(key)) {
      this.regions.add(key);
      for (const ind of yield* placeIndustriesRegionSteps(this.map, rx, ry, this.map.towns)) this.placeIfFree(ind);
    }
    if (!this.regions3.has(key)) yield* this.placeNewSteps(key);
    this.version++;
  }

  /** Put a newly placed industry in, unless its site was taken meanwhile */
  private placeIfFree(ind: Industry): void {
    if (industrySiteFree(this.map, ind.x, ind.y, IND_SIZE[ind.kind])) this.place(ind);
  }

  /** The v3 kinds of a region, on free land only, away from the region's industries where they actually are */
  private *placeNewSteps(key: number): Generator<void, void> {
    this.regions3.add(key);
    const n = regionsPerSide(this.map.size);
    const found = yield* placeNewIndustriesRegionSteps(this.map, key % n, Math.floor(key / n), this.map.towns, this.byRegion.get(key) ?? []);
    for (const ind of found) this.placeIfFree(ind);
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

  /** Cargo types a stop takes: the inputs of industries in its catchment, and the town cargo if it serves a town big enough */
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
      const { price, to } = this.deliver(stop, k, units);
      // v.arrived is the tick of this arrival (set just before alighting)
      if (to) this.bus.emit('cargoDelivered', { companyId: route.owner ?? 0, cargo: k, units, to, tick: v.arrived ?? 0 });
      const src = this.t.stops.get(from);
      const tiles = src ? Math.abs(src.x - stop.x) + Math.abs(src.y - stop.y) : 0;
      this.t.onFare?.(v.mode, cargoFare(k, units, tiles, price * fareMulOf(route)), v.routeId, v.id, true);
      v.load -= units;
      v.off = (v.off ?? 0) + units;
      stop.traffic = (stop.traffic ?? 0) + units;
    }
    v.freight = keep;
    if (v.load < 0) v.load = 0;
  }

  /** Hand cargo to whoever takes it at this stop. Returns the price multiplier paid, and who took it (none: nobody did) */
  private deliver(stop: Stop, k: CargoKey, units: number): { price: number; to?: { kind: 'industry' | 'town'; id: number } } {
    if (isTownCargo(k)) {
      const town = this.map.towns[stop.townId - 1];
      if (!town) return { price: 1 };
      const d = this.townDemand(town.id, k);
      d.stock += units;
      d.mGot += units;
      const days = this.towns.get(town.id)!.got30[k];
      if (!days.length) days.push(0);
      days[days.length - 1] += units;
      town.pax += units * GOODS_GROWTH; // cargo delivered makes the town grow faster, like riders do
      return { price: d.price, to: { kind: 'town', id: town.id } };
    }
    // The processor nearby that takes it and pays the most
    let best: Industry | undefined;
    for (const id of stop.inds ?? []) {
      const ind = this.byId.get(id);
      if (ind && INDUSTRY_SPECS[ind.kind].inputs?.includes(k) && (!best || ind.price > best.price)) best = ind;
    }
    if (!best) return { price: 1 };
    receive(best, units);
    return { price: best.price, to: { kind: 'industry', id: best.id } };
  }

  /**
   * How well a town is supplied with one cargo (0 to 1): what reached it in the last SUPPLY_DAYS finished days over its demand for that long.
   * Today (the last entry, still going) is left out, so it reads the same all day, and a full 30 days right after the day close (step 7).
   * Counted from deliveries, not the stock, so it does not jump when the stock is used up at the start of a month. H reads it
   */
  townSupply(townId: number, k: TownCargo): number {
    const days = this.towns.get(townId)?.got30[k];
    if (!days || days.length < 2) return 0;
    let got = 0;
    for (let i = 0; i < days.length - 1; i++) got += days[i];
    const need = townDemandOf(this.map.towns[townId - 1]?.pop ?? 0) * (SUPPLY_DAYS / 30);
    return Math.min(1, got / need);
  }

  /** Use WOOD_PER_HOUSE lumber from a town's stock for one extra house. False (nothing used) when it has less. H's growTown calls it */
  consumeWood(town: { id: number }): boolean {
    const c = this.towns.get(town.id)?.by.lumber;
    if (!c || c.stock < WOOD_PER_HOUSE) return false;
    c.stock -= WOOD_PER_HOUSE;
    return true;
  }

  /** The industries' part of the day close (step 6 of 00-interfaces.md 6): the towns' deliveries move on by a day (SUPPLY_DAYS finished days and a new, empty today are kept). Work is per town, not per tick */
  daily(): void {
    for (const d of this.towns.values())
      for (const k of TOWN_CARGO) {
        const days = d.got30[k];
        if (!days.length) continue;
        days.push(0);
        if (days.length > SUPPLY_DAYS + 1) days.splice(0, days.length - SUPPLY_DAYS - 1);
        if (days.every((n) => n === 0)) days.length = 0;
      }
  }

  /** A town's stock and price of one cargo type (made when first needed) */
  townDemand(id: number, k: TownCargo = 'goods'): TownCargoState {
    let d = this.towns.get(id);
    if (!d) this.towns.set(id, (d = { id, by: {}, got30: emptyGot30() }));
    return (d.by[k] ??= { stock: 0, price: 1, mGot: 0, lastGot: 0 });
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
    for (const d of this.towns.values()) {
      const pop = this.map.towns[d.id - 1]?.pop ?? 0;
      for (const k of TOWN_CARGO) {
        const c = d.by[k];
        if (c) updateTown(c, pop);
      }
    }
  }

  // ---------------------------------------------------------------- Save and screen

  save(): IndustrySave {
    return {
      v: 2,
      list: this.list.map((i) => ({ ...i })),
      towns: [...this.towns.values()].map(copyTown),
      regions: [...this.regions],
      regions3: [...this.regions3],
      month: this.month,
    };
  }

  /**
   * Load a save: v2, or v1 from v2.x (a town's goods move to `by.goods`; the iron chain is read unchanged).
   * Regions found before v3 get the food and wood chains now, on free land (roads, rails and buildings stay where they are)
   */
  restore(d: IndustrySave | IndustrySaveV1): void {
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
        // Bus stops, and surface stations (they may carry freight from G-4 on)
        if (stop.kind !== 'road' && (stop.kind !== 'rail' || stop.under)) continue;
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
    this.regions.clear();
    for (const r of d.regions ?? []) this.regions.add(r);
    this.regions3.clear();
    for (const r of (d.v === 2 && d.regions3) || []) this.regions3.add(r);
    for (const r of this.regions) if (!this.regions3.has(r)) drain(this.placeNewSteps(r));
    for (const s of this.t.stops.values()) if (!s.waypoint) this.t.flow.refreshIndustryCatchment(s);
    this.towns.clear();
    for (const t of d.towns ?? []) this.towns.set(t.id, d.v === 2 ? copyTown(t as TownDemand) : townFromV1(t as IndustrySaveV1['towns'][number]));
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
