import type { GameMap } from '../world/gameMap';
import { isAiId } from './economy/aiCompanies';
import { Government, POLICIES, type GovInfo, classify, corporateTaxRate, policyOfDay, policyOfMonth, runningMul, stanceOfDay, LEVY_BASE, STANCES } from './economy/government';
import type { TownNews } from '../world/districts';
import {
  TOWN_REGION,
  growTown,
  makeRng,
  servedBy,
  townOfTile,
  townsDayClose,
  placeTowns,
  placeTownsRegion,
  townsRegionSteps,
  renameNumberedTowns,
  type Rng,
  type WoodSupply,
} from '../world/towns';
import { Transit, type TransitSave } from './network/transit';
import { PROTECT_DAYS, tierOfPop, type Town } from '../world/town';
import { stopCentres } from './network/passengerFlow';
import { CATCH } from './network/types';
import { type RatingState, type StaffQuality, newRating, stepRating } from './economy/rating';
import { migrateStep } from './world/migration';
import { Company, FIRST_OWNER, TAX_RATE, restFactor, runningCost, TOLL, type CompanyState } from './economy/economy';
import { STAFF } from './economy/staff';
import { Pacts, type PactState } from './economy/pacts';
import { Weekly, type WeeklyState, playerMetrics, profitTotalOf } from './economy/weekly';
import { processListings } from './facility/listings';
import { dailyVisitors } from './facility/facilityVisitors';
import { calendarOf, fiscalPeriodOf, quarterOf } from './world/calendar';
import { assetValue, isSlotTick, slotIndex, vehiclePrice } from './economy/economy';
import { spawnCityBusiness } from './facility/cityBusiness';
import { placePublicFacilities, placeTownHall } from './facility/publicFacilities';
import { IND_EVERY, Industries, type IndustrySave, type IndustrySaveV1 } from './industry/industries';
import { monthIndex } from './industry/economy';
import { SimBus } from './events';
import type { CompanyEvent } from '../protocol/events';
import { ACCIDENT_HALT_TICKS, type CrossingAccident } from './network/crossings';
import { modelOf } from '../data/models';
import type { OldAuctions, OldRival, Upgrades } from './upgrade/v3Upgrade';
import { type DayClose, type DayCompanyFigures, type DayFiscal, type DayRouteFigures, Records } from './records';

export type { DayRouteFigures } from './records';

/** State for restoring from a save */
export interface SimState {
  tick: number;
  speed: number;
  rng: number;
  towns: Town[];
  /** Huge map: the regions whose towns have been generated */
  townRegions?: number[];
  /** Buildings under construction [tile index, tick when they finish] (if absent, everything is finished) */
  sites?: [number, number][];
  /** Multiplayer: pacts (through-running agreements) */
  pacts?: PactState;
  /** Before v3 only: the auctions and monopoly rights (read once by the v3 update, then no longer saved) */
  auctions?: OldAuctions;
  weekly?: WeeklyState;
  /** Multiplayer: the government's treasury */
  gov?: { treasury: number };
  /** Multiplayer: each company's finances */
  players?: [number, CompanyState][];
  transit: TransitSave;
  rating?: RatingState;
  /** Multiplayer: each company's own rating */
  ratings?: [number, RatingState][];
  migrated?: number;
  facilities?: import('../world/facilities').Facility[];
  company?: CompanyState;
  /** Before v3 only: the rival companies and their random numbers (read once by the v3 update, then no longer saved) */
  rivals?: OldRival[];
  rivalRng?: number;
  pubRng?: number;
  /** The random stream of the houses lumber puts up (H-towns.md 12). Absent: from its first state */
  woodRng?: number;
  /** The recent news about the towns, and the next news number */
  news?: TownNews[];
  nextNewsId?: number;
  /** Each company's own news (shown only to that company), and the next number */
  companyNews?: CompanyNews[];
  nextCompanyNewsId?: number;
  /** Industry (only in worlds where it was turned on): industries, town demand, placed regions */
  industry?: IndustrySave | IndustrySaveV1;
  /** The steps of the v3 update already done (the day each was done). See upgrade/v3Upgrade.ts */
  upgrades?: Upgrades;
  /** Each company's last login, as a real day number (R-11, 00-interfaces 8) */
  lastLogin?: [number, number][];
}

/** An item of a company's own news. `v3-refund`: the total refunded by the v3 update (the words are made by the screen) */
export interface CompanyNews {
  id: number;
  tick: number;
  companyId: number;
  kind: 'v3-refund';
  amount: number;
}
/** How many items of its own news each company keeps */
export const COMPANY_NEWS_KEEP = 30;

/** 30 real minutes = 1 in-game day (at speed x1). 1 tick = 0.1 real seconds (x1) */
export const TICKS_PER_SECOND = 10;
export const TICKS_PER_DAY = 30 * 60 * TICKS_PER_SECOND;
/** The staff side of a company's rating: the skill-weighted share of the needed staff (from the last day close) and the skill */
const staffQuality = (c: Company): StaffQuality => ({ ratio: Math.max(0, Math.min(1, (c.staffMul - STAFF.floor) / (1 - STAFF.floor))), skill: c.skill });
/** Interval (ticks) for updating the company rating */
export const RATING_EVERY = 600;
/** Interval (ticks) for attempting migration */
export const MIGRATE_EVERY = 300;
/** Interval (ticks) at which towns consider building private facilities (department stores, etc.) */
export const CITY_EVERY = 1800;

/**
 * The place where the parts of the simulation subscribe to each other's events (00-interfaces.md 1.1).
 * Each bundle adds its `sim.bus.on(...)` lines here, in its own block. Called once at the end of the constructor, when every part exists
 */
function registerBusHandlers(sim: Simulation): void {
  // --- I: crossings ---
  sim.map.onCrossing = (x, y) => sim.bus.emit('crossingAdded', { x, y });
  sim.bus.on('crossingAdded', ({ x, y }) => sim.transit.crossings.add(x, y));
  // --- I: delays. No big delay is told on the routes of an accident for a while; big delays go to the company (multiplayer) ---
  sim.bus.on('crossingAccident', ({ routeIds, tick }) => sim.transit.delays.accident(routeIds, tick));
  sim.transit.delays.onBigDelay = (companyId, ev) => {
    if (sim.multi) sim.companyEvents.push(companyId, ev);
  };
  // --- H: towns ---
  sim.bus.on('cargoDelivered', ({ units, to }) => {
    const t = to.kind === 'town' ? sim.map.towns[to.id - 1] : undefined;
    if (t) t.dayCargo = (t.dayCargo ?? 0) + units;
  });
  // People lost to a company's demolition are kept apart from the decline (H-towns.md 6)
  sim.bus.on('buildingDemolished', ({ townId, pop }) => {
    const t = sim.map.towns[townId - 1];
    if (t && pop > 0) t.razed = (t.razed ?? 0) + pop;
  });
}

/** The most events kept for one company between two sends (a company that never takes them cannot grow it for ever) */
const MAX_COMPANY_EVENTS = 50;

/**
 * Each company's events waiting to be sent (00-interfaces.md 1.5, I-crossing-passengers.md 4.4). Not saved.
 * The server puts those of connected companies in `frame.ev` and moves the others to `Company.notices`
 */
export class CompanyEventQueue {
  private readonly q = new Map<number, CompanyEvent[]>();

  push(companyId: number, ev: CompanyEvent): void {
    let list = this.q.get(companyId);
    if (!list) this.q.set(companyId, (list = []));
    list.push(ev);
    if (list.length > MAX_COMPANY_EVENTS) list.splice(0, list.length - MAX_COMPANY_EVENTS);
  }

  /** The company's events, oldest first. Taking them empties its queue */
  take(companyId: number): CompanyEvent[] {
    const list = this.q.get(companyId);
    if (!list) return [];
    this.q.delete(companyId);
    return list;
  }

  /** The companies that have events waiting */
  pendingIds(): number[] {
    return [...this.q.keys()];
  }
}

export class Simulation {
  /** Events between the parts of the simulation (00-interfaces.md 1.1). Not saved */
  readonly bus = new SimBus();
  /** Events waiting to be written to the database (00-interfaces.md 1.2). Only the server enables it */
  readonly records = new Records();
  /** Events of each company, for the server to send (00-interfaces.md 1.5). Not saved */
  readonly companyEvents = new CompanyEventQueue();
  /** A company's name as players see it (the server sets it; absent = no names, e.g. single player) */
  companyName?: (id: number) => string;
  /** Tests only: called at the start of each of the 15 steps of the day close (00-interfaces.md 6) */
  onCloseStep?: (step: number) => void;
  /** Amounts earned by vehicles and facilities since the last send (so the screen can show which one earned; cleared at every send) */
  readonly vehicleEarn = new Map<number, number>();
  readonly facilityEarn = new Map<number, number>();
  tick = 0;
  /** 0 = paused */
  speed = 1;
  private acc = 0;
  private rng: Rng;
  readonly transit: Transit;
  /** Company rating (updated every minute) */
  rating: RatingState = newRating();
  /** Multiplayer: every company has its own rating (its own stops, vehicles, staff). `rating` is for single player */
  readonly ratings = new Map<number, RatingState>();
  /** Multiplayer: companies (account ID -> company). A disconnected company's daily and fiscal processing stops */
  readonly players = new Map<number, Company>();
  readonly online = new Set<number>();
  /** Multiplayer: pacts (toll discounts) */
  readonly pacts = new Pacts();
  /** Multiplayer: weekly ranking */
  readonly weekly = new Weekly();
  /** The figures of the last day close's step 11 (not saved: after a restart they are counted afresh until the next close) */
  private lastMetrics = new Map<number, DayCompanyFigures>();
  /** Multiplayer: the government (policies and the levy on large companies are derived from the date; only the treasury is state) */
  readonly gov = new Government();
  /** Industry (only when the world has it turned on: INDUSTRY=1). Absent = passengers only, exactly as before */
  readonly industry?: Industries;
  /** Industry state kept as it was in the save while industry is turned off (so turning it off for a while does not lose it) */
  private industryKept?: IndustrySave | IndustrySaveV1;
  multi = false;
  /** The steps of the v3 update already done. Filled by applyV3Upgrade (server only), kept in the save */
  upgrades: Upgrades = {};
  /** Cumulative number of people who moved to areas where service started */
  migrated = 0;
  /** The company (funds, sales, costs, loans) */
  company = new Company();
  /** Multiplayer: get a company (created if absent) */
  playerCompany(id: number): Company {
    let c = this.players.get(id);
    if (!c) {
      c = new Company();
      c.buildMul = POLICIES[policyOfDay(this.map.seed, this.day)].buildMul;
      this.attachLedger(c, id);
      this.players.set(id, c);
    }
    return c;
  }

  /** Send a company's money entries to the records, with its ID (00-interfaces.md 1.3). The single-player company is ID 0 */
  private attachLedger(c: Company, id: number): void {
    c.ledger = (e) => this.records.push({ kind: 'money', companyId: id, tick: this.tick, ...e });
  }

  /** Finish buildings whose construction is done (for ones demolished meanwhile, just drop the record) */
  private finishSites(): void {
    const m = this.map;
    for (const [i, at] of m.sites) {
      if (this.tick < at) continue;
      m.sites.delete(i);
      if (!m.construction.get(i)) continue;
      m.construction.set(i, 0);
      const x = i % m.size;
      m.touch(x, (i - x) / m.size);
    }
  }

  /** Multiplayer: delete a company (leaving or deletion). Facilities become listed properties; routes, vehicles, stops, and depots are removed */
  removePlayer(id: number): void {
    for (const r of [...this.transit.routes.values()]) if (r.owner === id) this.transit.removeRoute(r.id);
    for (const s of [...this.transit.stops.values()]) if (s.owner === id) this.transit.removeStop(s.id);
    for (const d of [...this.transit.depots.values()]) if (d.owner === id) this.transit.removeDepot(d.id);
    for (const s of this.transit.stops.values()) if (s.allow?.includes(id)) s.allow = s.allow.filter((x) => x !== id);
    this.transit.grants.delete(id);
    for (const g of this.transit.grants.values()) g.delete(id);
    let touched = false;
    for (const f of this.map.facilities) {
      if (f.buyer === id) {
        f.buyer = undefined; // the deleted company's purchase is cancelled
        touched = true;
      }
      if (f.playerId !== id) continue;
      f.selling = undefined;
      f.buyer = undefined;
      f.owner = 'city';
      f.ownerId = undefined;
      f.playerId = undefined;
      f.listedDay = this.day;
      touched = true;
    }
    if (touched) this.map.facilityVer++;
    this.pacts.pacts = this.pacts.pacts.filter((p) => p.a !== id && p.b !== id);
    this.pacts.proposals = this.pacts.proposals.filter((p) => p.from !== id && p.to !== id);
    this.weekly.forget(id);
    this.companyNews = this.companyNews.filter((n) => n.companyId !== id);
    this.players.delete(id);
    this.online.delete(id);
    this.onlineToday.delete(id);
    this.lastLogin.delete(id);
    this.transit.frozen.delete(id);
  }

  /** Multiplayer: update the companies that are logged in. A disconnected company's routes stop */
  setOnline(ids: Iterable<number>): void {
    this.online.clear();
    for (const i of ids) {
      this.online.add(i);
      this.onlineToday.add(i);
    }
    this.transit.frozen.clear();
    for (const id of this.players.keys()) if (!this.online.has(id)) this.transit.frozen.add(id);
  }

  /** The companies connected at some time today (R-11). Filled by setOnline, topped up with those connected at the day close, emptied after it. Not saved */
  readonly onlineToday = new Set<number>();
  /** Each company's last login (real day number; 00-interfaces 8). Saved */
  private readonly lastLogin = new Map<number, number>();
  /** The latest real day the server has told (the newest setLastLogin). Not saved: worked out from lastLogin on loading */
  realDay = 0;
  /** Called at the start of each day close, before anything else: the server tells the last logins of the connected companies here */
  beforeDayClose?: () => void;

  /** The server tells that a company was connected on real day `day` (when it connects and before each day close). The simulation never reads the clock */
  setLastLogin(id: number, day: number): void {
    if (day > (this.lastLogin.get(id) ?? -Infinity)) this.lastLogin.set(id, day);
    if (day > this.realDay) this.realDay = day;
  }

  /** Whether a company is protected on real day `day` (its last login is at most PROTECT_DAYS days before). The one place this is decided (00-interfaces 8) */
  isProtected(id: number, day = this.realDay): boolean {
    const last = this.lastLogin.get(id);
    return last !== undefined && day - last <= PROTECT_DAYS;
  }

  /** How well food reaches a town (0..1; 0 without industry) */
  townSupply(townId: number, k: 'food'): number {
    return this.industry?.townSupply(townId, k) ?? 0;
  }

  /** For each town, the companies with a route that stops at one of its stops (the towns' decline; worked out once a day close) */
  routeTowns(): Map<number, Set<number>> {
    const out = new Map<number, Set<number>>();
    for (const r of this.transit.routes.values()) {
      if (!r.owner) continue;
      for (const o of r.orders) {
        const tid = this.transit.stops.get(o.stopId)?.townId;
        if (tid) (out.get(tid) ?? out.set(tid, new Set()).get(tid)!).add(r.owner);
      }
    }
    return out;
  }

  /** Every stop's catchment as [x, y, reach] squares (the towns' decline does not pull down buildings people use) */
  *stopCatch(): Iterable<readonly [number, number, number]> {
    for (const s of this.transit.stops.values()) if (!s.waypoint) for (const [x, y] of stopCentres(s)) yield [x, y, CATCH[s.kind]];
  }

  /** The companies that carried riders at the town in the last `days` days (smallest id first; 00-interfaces 5.2) */
  servedBy(townId: number, days?: number): number[] {
    return servedBy(this.map, townId, this.day - 1, days);
  }

  /** The town a tile belongs to (0: none): a stop's town, a building's town, or the town whose extent holds it (00-interfaces 5.2) */
  townOfTile(x: number, y: number): number {
    if (this.map.inBounds(x, y)) {
      const s = this.transit.stopAtTile(x, y);
      if (s?.townId) return s.townId;
    }
    return townOfTile(this.map, x, y);
  }

  /** Random numbers for placing public facilities (town halls, schools) (a separate stream from town growth) */
  private pubRng: Rng;
  /** Random numbers for facility visitors */
  private facRng: Rng;
  /** Random numbers for the extra house lumber puts up (a separate stream, so a world without lumber grows just as before) */
  private woodRng: Rng;
  /** Lumber for growTown: a town's stock and the stream above */
  private wood!: WoodSupply;
  /** The running day number (start date = 0) */
  get day(): number {
    return Math.floor((this.tick + TICKS_PER_DAY / 4) / TICKS_PER_DAY);
  }

  constructor(
    readonly map: GameMap,
    restore?: SimState,
    opts: { multi?: boolean; industry?: boolean } = {},
  ) {
    this.multi = !!opts.multi;
    this.rng = makeRng(map.seed ^ 0x5bd1e995);
    this.transit = new Transit(map, this.rng, this.bus);
    if (opts.industry) this.industry = new Industries(map, this.transit, this.bus);
    this.pubRng = makeRng(map.seed ^ 0x7f4a7c15);
    this.facRng = makeRng(map.seed ^ 0x3c6ef372);
    // Not the 0x3c6ef372 of H-towns.md 12: facRng already starts from it
    this.woodRng = makeRng(map.seed ^ 0x1b873593);
    this.wood = { use: (t) => this.industry?.consumeWood(t) ?? false, rng: this.woodRng };
    // _freight: cargo fares. The revenue category is split by it in E4 (fare-road etc. until then)
    this.transit.onFare = (mode, amount, routeId, vehicleId, _freight) => {
      const r = this.transit.routes.get(routeId);
      if (vehicleId !== undefined && this.multi && r?.owner) this.vehicleEarn.set(vehicleId, (this.vehicleEarn.get(vehicleId) ?? 0) + amount);
      (this.multi && r?.owner ? this.playerCompany(r.owner) : this.company).fare(mode, amount);
      if (r) r.dayRevenue = (r.dayRevenue ?? 0) + amount;
    };
    this.transit.serviceMul = (owner) => (this.multi && owner ? this.playerCompany(owner) : this.company).serviceMul;
    this.transit.speedMul = (owner) => (this.multi && owner ? this.playerCompany(owner) : this.company).staffMul;
    this.transit.onVisit = (stop, n, tick) => this.company.visits(this.map, stop, n, tick, this.multi ? (f) => (f.playerId ? this.playerCompany(f.playerId) : null) : undefined);
    // Running over another company's infrastructure costs a toll (sharing tracks and roads)
    this.transit.onTile = (_v, route, node) => {
      if (!this.multi || !route.owner) return;
      // A subway node belongs to whoever dug it
      const tile = this.map.tileOf(node);
      const own = this.map.isOverNode(node) ? this.map.overOwner.get(tile) : this.map.isUnderNode(node) ? this.map.subwayOwner.get(tile) : this.map.infraOwner.get(tile);
      if (!own || own === route.owner) return;
      const toll = (this.map.railAt(node) ? TOLL.rail : TOLL.road) * (1 - this.pacts.discountBetween(route.owner, own));
      route.dayToll = (route.dayToll ?? 0) + toll;
      this.playerCompany(route.owner).pay('toll-out', toll);
      this.playerCompany(own).earn('toll-in', toll);
    };
    this.transit.onAccident = (a) => this.crossingAccident(a);
    if (restore) {
      this.tick = restore.tick;
      this.speed = restore.speed;
      this.rng.setState(restore.rng);
      map.towns.push(...restore.towns);
      // Old saves have no tier: fix it from the population now, so the tier no longer follows the population by itself (R-09)
      const oldTowns: Town[] = [];
      for (const t of restore.towns) {
        t.tier ??= tierOfPop(t.pop);
        // Old saves: a town that has had any service (riders or goods) counts as served (R-11)
        if (t.everServed === undefined) {
          t.everServed = t.pax > 0;
          oldTowns.push(t);
          t.decline ??= { streak: 0, budget: 0, noticed: false };
        }
      }
      for (const [id, d] of restore.lastLogin ?? []) this.setLastLogin(id, d);
      renameNumberedTowns(map); // a saved world may have towns named with a number ("街621")
      for (const r of restore.townRegions ?? []) map.townRegions.add(r);
      this.transit.restore(restore.transit);
      this.transit.repair(); // fix broken routes left in saved data by earlier bugs when loading
      // Old saves have no record of who carried where: the companies whose routes stop in a town count as having carried there on the last closed day
      if (oldTowns.length) {
        const at = this.routeTowns();
        for (const t of oldTowns) for (const id of at.get(t.id) ?? []) (t.lastServed ??= {})[id] = this.day - 1;
      }
      if (restore.rating) this.rating = restore.rating;
      for (const [id, r] of restore.ratings ?? []) this.ratings.set(id, r);
      this.migrated = restore.migrated ?? 0;
      map.facilities.push(...(restore.facilities ?? []));
      map.facilityVer++;
      if (restore.company) this.company = Company.from(restore.company);
      for (const [id, c] of restore.players ?? []) {
        const co = Company.from(c);
        this.attachLedger(co, id);
        this.players.set(id, co);
      }
      if (restore.pacts) this.pacts.load(restore.pacts);
      for (const [i, at] of restore.sites ?? []) {
        this.map.sites.set(i, at);
        this.map.construction.set(i, 1);
      }
      if (restore.weekly) this.weekly.load(restore.weekly);
      this.gov.load(restore.gov);
      this.news = restore.news ?? [];
      this.nextNewsId = restore.nextNewsId ?? 1;
      this.companyNews = restore.companyNews ?? [];
      this.nextCompanyNewsId = restore.nextCompanyNewsId ?? 1;
      this.upgrades = { ...restore.upgrades };
      if (restore.pubRng !== undefined) this.pubRng.setState(restore.pubRng);
      if (restore.woodRng !== undefined) this.woodRng.setState(restore.woodRng);
      if (this.industry) {
        // A save from before industry was turned on (or from a world without it) gets its industries now
        if (restore.industry) this.industry.restore(restore.industry);
        else this.industry.ensureAll();
        if (this.industry.month < 0) this.industry.month = this.monthNow;
      } else this.industryKept = restore.industry;
    } else {
      if (map.chunked) this.discoverNear(map.size / 2, map.size / 2, 0, true);
      else placeTowns(map, this.rng, (t) => void placeTownHall(map, t, this.pubRng));
      placePublicFacilities(map, this.transit, this.pubRng); // the town hall is there from the start
      if (this.industry) {
        this.industry.ensureAll();
        this.industry.month = this.monthNow;
      }
    }
    this.attachLedger(this.company, 0);
    registerBusHandlers(this);
  }

  /** The month index of today (0 = April 2026) */
  get monthNow(): number {
    const c = calendarOf(this.day);
    return monthIndex(c.year, c.month);
  }

  /** Regions waiting for their towns (see discoverSoon). The last one is next */
  private toDiscover: number[] = [];
  /** The region being worked on */
  private discoverNow: { rx: number; ry: number; steps: Generator<void, unknown> } | null = null;

  /** Whether towns are still being made for places someone looked at */
  get discovering(): boolean {
    return this.discoverNow !== null || this.toDiscover.length > 0;
  }

  /** The regions around (x,y) that have no towns yet, nearest first */
  private undiscovered(x: number, y: number, radius: number): number[] {
    const n = Math.ceil(this.map.size / TOWN_REGION);
    const cx = Math.min(n - 1, Math.max(0, Math.floor(x / TOWN_REGION)));
    const cy = Math.min(n - 1, Math.max(0, Math.floor(y / TOWN_REGION)));
    const out: { key: number; d: number }[] = [];
    for (let ry = Math.max(0, cy - radius); ry <= Math.min(n - 1, cy + radius); ry++)
      for (let rx = Math.max(0, cx - radius); rx <= Math.min(n - 1, cx + radius); rx++) {
        const key = ry * n + rx;
        if (!this.map.townRegions.has(key)) out.push({ key, d: Math.abs(rx - cx) + Math.abs(ry - cy) });
      }
    return out.sort((a, b) => a.d - b.d).map((r) => r.key);
  }

  /**
   * Huge map: spawn the towns around (x,y) a little at a time, in discoverStep, so that nobody else has to wait for them.
   * What was asked for last goes first (someone is looking at it now). The queue is not saved: a region left in it is asked for again when someone looks there
   */
  discoverSoon(x: number, y: number, radius = 1): void {
    if (!this.map.chunked) return;
    const want = this.undiscovered(x, y, radius);
    if (!want.length) return;
    const again = new Set(want);
    this.toDiscover = [...this.toDiscover.filter((k) => !again.has(k)), ...want.reverse()];
  }

  /** Work on the queue of discoverSoon for about budgetMs (at least one town's worth, so it always gets on; it can run over by one town) */
  discoverStep(budgetMs: number): void {
    const t0 = performance.now();
    while (this.discovering) {
      if (!this.discoverNow) {
        const key = this.toDiscover.pop()!;
        if (this.map.townRegions.has(key)) continue;
        this.map.townRegions.add(key);
        const n = Math.ceil(this.map.size / TOWN_REGION);
        const rx = key % n;
        const ry = Math.floor(key / n);
        this.discoverNow = { rx, ry, steps: this.regionSteps(rx, ry) };
      }
      this.discoverOne();
      if (performance.now() - t0 >= budgetMs) return;
    }
  }

  /** The towns of a new region, then its industries (a town, or one site tried, per step) */
  private *regionSteps(rx: number, ry: number): Generator<void, void> {
    yield* townsRegionSteps(this.map, rx, ry, (t) => void placeTownHall(this.map, t, this.pubRng));
    if (this.industry) yield* this.industry.ensureRegionSteps(rx, ry);
  }

  /** One piece (at most one town, or one industry site tried) of the region being worked on */
  private discoverOne(): void {
    const now = this.discoverNow!;
    if (!now.steps.next().done) return;
    this.discoverNow = null;
  }

  /** Complete a half-made region. It is already marked as made, so it must not be saved (or skipped) with only some of its towns */
  private finishRegion(): void {
    while (this.discoverNow) this.discoverOne();
  }

  /**
   * Huge map: spawn towns in the regions around (x,y) (only regions not yet generated).
   * firstTwo: at the start, search in a spiral from the centre until two or more towns exist.
   */
  discoverNear(x: number, y: number, radius = 1, firstTwo = false): void {
    const map = this.map;
    if (!map.chunked) return;
    this.finishRegion();
    const n = Math.ceil(map.size / TOWN_REGION);
    const cx = Math.min(n - 1, Math.max(0, Math.floor(x / TOWN_REGION)));
    const cy = Math.min(n - 1, Math.max(0, Math.floor(y / TOWN_REGION)));
    const run = (r: number) => {
      for (let ry = cy - r; ry <= cy + r; ry++)
        for (let rx = cx - r; rx <= cx + r; rx++) {
          if (rx < 0 || ry < 0 || rx >= n || ry >= n) continue;
          const key = ry * n + rx;
          if (map.townRegions.has(key)) continue;
          map.townRegions.add(key);
          placeTownsRegion(map, rx, ry, (t) => void placeTownHall(map, t, this.pubRng));
          this.industry?.ensureRegion(rx, ry);
        }
    };
    if (!firstTwo) return run(radius);
    for (let r = 1; r < n && map.towns.length < 2; r++) run(r);
  }

  /** Take out the state for saving */
  state(): SimState {
    this.finishRegion();
    return {
      tick: this.tick,
      speed: this.speed,
      rng: this.rng.getState(),
      pacts: this.pacts.toJSON(),
      sites: [...this.map.sites],
      weekly: this.weekly.toJSON(),
      gov: this.gov.toJSON(),
      players: [...this.players].map(([id, c]) => [id, c.toJSON()] as [number, CompanyState]),
      towns: this.map.towns,
      townRegions: [...this.map.townRegions],
      transit: this.transit.save(),
      rating: this.rating,
      ratings: [...this.ratings],
      migrated: this.migrated,
      facilities: this.map.facilities,
      company: this.company.toJSON(),
      pubRng: this.pubRng.getState(),
      woodRng: this.woodRng.getState(),
      news: this.news,
      nextNewsId: this.nextNewsId,
      companyNews: this.companyNews,
      nextCompanyNewsId: this.nextCompanyNewsId,
      upgrades: { ...this.upgrades },
      lastLogin: [...this.lastLogin],
      ...(this.industry ? { industry: this.industry.save() } : this.industryKept ? { industry: this.industryKept } : {}),
    };
  }

  /** Ticks advanced and time taken in the latest frame (for the HUD) */
  lastSteps = 0;
  lastMs = 0;
  /** Whether processing could not keep up and the speed is being reduced */
  throttled = false;

  /**
   * Pass the elapsed real seconds. Advances ticks according to the speed.
   * If the time budget (budgetMs) is exceeded, the rest is discarded and the game speed is lowered automatically (to prevent freezes).
   */
  advance(dtSec: number, budgetMs = 10): void {
    this.lastSteps = 0;
    this.lastMs = 0;
    if (this.speed === 0) return;
    this.acc += dtSec * TICKS_PER_SECOND * this.speed;
    const want = Math.floor(this.acc);
    this.acc -= want;
    const t0 = performance.now();
    let n = 0;
    this.throttled = false;
    while (n < want) {
      this.step();
      n++;
      if ((n & 3) === 0 && performance.now() - t0 > budgetMs) {
        this.throttled = n < want;
        break;
      }
    }
    this.lastSteps = n;
    this.lastMs = performance.now() - t0;
  }

  /**
   * A train hit buses on a level crossing (I-crossing-passengers.md 4.2): the bus event, the money entry of the buses lost
   * (no money moves), one event for each of the two companies, and a piece of town news
   */
  private crossingAccident(a: CrossingAccident): void {
    const { x, y, trainCompanyId, busCompanyId, tick } = a;
    const routeIds = [a.trainRouteId, ...a.busRouteIds.filter((r) => r !== a.trainRouteId)];
    this.bus.emit('crossingAccident', { crossing: { x, y }, trainCompanyId, busCompanyId, routeIds, lostPassengers: a.lostPassengers, tick });
    const companyOf = (id: number) => (this.multi && id ? this.playerCompany(id) : this.company);
    const lost = a.buses.reduce((sum, v) => sum + vehiclePrice(modelOf(v.modelId), v.cars) * 0.5, 0);
    companyOf(busCompanyId).detail('crossing_accident', Math.round(lost), { counterpartId: trainCompanyId, note: `${x},${y}` });
    const name = (id: number) => this.companyName?.(id) ?? '';
    if (this.multi) {
      const base = { kind: 'crossingAccident', tick, crossing: { x, y }, haltTicks: ACCIDENT_HALT_TICKS } as const;
      const bus = { role: 'bus', routeIds: a.busRouteIds, lostBuses: a.buses.length, lostPassengers: a.lostPassengers, lostFreight: a.lostFreight } as const;
      if (trainCompanyId === busCompanyId) {
        // Its own train and bus: one notice, told from the bus's side (what was lost), with the train's route among the routes
        this.companyEvents.push(busCompanyId, { ...base, ...bus, counterpartId: 0, counterpartName: '', routeIds });
      } else {
        this.companyEvents.push(trainCompanyId, {
          ...base,
          role: 'train',
          counterpartId: busCompanyId,
          counterpartName: name(busCompanyId),
          routeIds: [a.trainRouteId],
          lostBuses: 0,
          lostPassengers: 0,
          lostFreight: 0,
        });
        this.companyEvents.push(busCompanyId, { ...base, ...bus, counterpartId: trainCompanyId, counterpartName: name(trainCompanyId) });
      }
    }
    let town: Town | undefined;
    let best = Infinity;
    for (const t of this.map.towns) {
      const d = (t.x - x) ** 2 + (t.y - y) ** 2;
      if (d < best) [best, town] = [d, t];
    }
    this.pushNews({ kind: 'accident', town: town?.name ?? '', townId: town?.id, x, y, train: name(trainCompanyId), bus: name(busCompanyId) });
  }

  /** The recent news about the towns (newest last). Kept short; the clients show the latest */
  news: TownNews[] = [];
  /** Raised by the day close when something the screen shows of a town changed (tier, multiplier, extent, ...). Not saved */
  townsVer = 0;
  private nextNewsId = 1;
  /** Add a piece of town news: kept with the latest 60, and handed to the database when it has a place (R-12, 00-interfaces.md 1.2) */
  readonly pushNews = (e: Omit<TownNews, 'id' | 'tick'>): void => {
    const n: TownNews = { ...e, id: this.nextNewsId++, tick: this.tick };
    this.news.push(n);
    if (this.news.length > 60) this.news.splice(0, this.news.length - 60);
    if (n.x === undefined || n.y === undefined) return;
    const { id, tick, kind, townId, x, y, ...args } = n;
    this.records.push({ kind: 'townNews', newsId: id, tick, townId: townId ?? 0, x, y, newsKind: kind, args });
  };

  /** Each company's own news (oldest first) */
  companyNews: CompanyNews[] = [];
  private nextCompanyNewsId = 1;
  /** Add an item to a company's own news. Only the newest COMPANY_NEWS_KEEP of each company are kept */
  pushCompanyNews(companyId: number, e: Omit<CompanyNews, 'id' | 'tick' | 'companyId'>): void {
    this.companyNews.push({ ...e, companyId, id: this.nextCompanyNewsId++, tick: this.tick });
    let n = 0;
    for (const x of this.companyNews) if (x.companyId === companyId) n++;
    if (n <= COMPANY_NEWS_KEEP) return;
    const drop = this.companyNews.find((x) => x.companyId === companyId)!;
    this.companyNews.splice(this.companyNews.indexOf(drop), 1);
  }

  /** A company's rating (multiplayer). Created on first use */
  ratingOf(id: number): RatingState {
    let r = this.ratings.get(id);
    if (!r) this.ratings.set(id, (r = newRating()));
    return r;
  }

  step(): void {
    this.tick++;
    if (this.tick % 100 === 0) this.finishSites();
    for (const t of this.map.towns)
      if (this.tick >= t.nextGrowth) growTown(this.map, t, this.tick, this.rng, TICKS_PER_DAY, this.pushNews, this.townSupply(t.id, 'food'), this.wood);
    this.transit.step(this.tick);
    if (this.industry && this.tick % IND_EVERY === 0) this.industry.step();
    if (this.tick % MIGRATE_EVERY === 0) this.migrated += migrateStep(this.map, this.transit, this.rng);
    if (this.tick % RATING_EVERY === 0) {
      if (this.multi) {
        // A disconnected company is left frozen, so its rating is not updated either
        for (const [id, c] of this.players) if (this.online.has(id)) stepRating(this.ratingOf(id), this.map, this.transit, 0, { ownerId: id, staff: staffQuality(c) }, this.tick);
      } else stepRating(this.rating, this.map, this.transit, Math.min(20, Math.max(0, -this.company.cash) / 1_000_000), { staff: staffQuality(this.company) }, this.tick);
    }
    if (this.tick % CITY_EVERY === 0) {
      spawnCityBusiness(this.map, this.transit, this.rng, 0.35);
      placePublicFacilities(this.map, this.transit, this.pubRng);
    }
    // The day close happens at 0:00 when the calendar date changes (the start is 6:00, so the first is 3/4 of a day after the start).
    // The money slots of the tick come first: on the tick of the close, as its step 1
    if ((this.tick + TICKS_PER_DAY / 4) % TICKS_PER_DAY === 0) this.closeDay((this.tick + TICKS_PER_DAY / 4) / TICKS_PER_DAY - 1);
    else this.moneySlots();
  }

  /** The money slots that fall on this tick (E-staff-money.md 5): each online company has 144 a day, shifted by its ID (the single-player company counts as ID 0) */
  private moneySlots(): void {
    if (!this.multi) {
      if (isSlotTick(this.tick, 0)) this.company.staffSlot(slotIndex(this.tick));
      return;
    }
    for (const id of this.online) if (isSlotTick(this.tick, id)) this.players.get(id)?.staffSlot(slotIndex(this.tick));
  }

  /**
   * The day close (00-interfaces.md 6). `ended` is the day being closed (start date = 0).
   * The 15 steps run in this order, once each. Each bundle adds its work to its own step only
   */
  private closeDay(ended: number): void {
    const step = (n: number) => this.onCloseStep?.(n);
    // The companies connected now count as connected today (one connected across midnight is not dropped), and the server tells their last logins
    for (const id of this.online) this.onlineToday.add(id);
    this.beforeDayClose?.();
    // 1. Payments at the 10-minute marks that fall on this tick (E). They come before the day close even for the same company
    step(1);
    this.moneySlots();
    // 2. Facility visitor sales (decided by surrounding population, stops, rivals, and advertising). Booked as today's before closing the day
    step(2);
    dailyVisitors(
      this.map,
      this.transit,
      ended,
      this.facRng,
      (f, amount) => {
        const c = this.multi ? (f.playerId ? this.playerCompany(f.playerId) : null) : this.company;
        if (c && (!this.multi || this.online.has(f.playerId!))) {
          const sold = amount * c.staffMul; // short of staff, a facility sells less
          c.earn('facility', sold);
          if (this.multi) this.facilityEarn.set(f.id, (this.facilityEarn.get(f.id) ?? 0) + sold);
        }
      },
      this.multi ? POLICIES[policyOfDay(this.map.seed, ended)].visitorMul : 1,
    );
    // 3. Each company's endOfDay (online companies only)
    step(3);
    if (this.multi) {
      // The national policy of the day being closed sets the running-cost multiplier (a larger fleet pays more under an environmental policy)
      const policy = policyOfDay(this.map.seed, ended);
      const fleet = new Map<number, number>();
      for (const v of this.transit.fleet()) {
        const owner = this.transit.routes.get(v.routeId)?.owner;
        if (owner) fleet.set(owner, (fleet.get(owner) ?? 0) + 1);
      }
      let first = true;
      for (const [id, c] of this.players) {
        if (!this.online.has(id)) continue; // a disconnected company is left frozen
        if (first) FIRST_OWNER.id = id;
        first = false;
        c.govRunMul = runningMul(policy, fleet.get(id) ?? 0);
        c.endOfDay(ended, this.map, this.transit, this.ratingOf(id).score, id, this.lastMetrics.get(id)?.assets);
      }
    } else this.company.endOfDay(ended, this.map, this.transit, this.rating.score, undefined, this.lastMetrics.get(0)?.assets);
    // 4. The government (month-end levy and payouts)
    step(4);
    if (this.multi) this.governmentDay(ended);
    // 5. Listed properties: set listing dates and demolish those past their deadline, clearing the land
    step(5);
    processListings(this.map, this.day);
    // 6. Industries' day (G)
    step(6);
    this.industry?.daily();
    // 7. Towns' day (H)
    step(7);
    const towns = townsDayClose(this, ended);
    // 8. Passengers (I)
    step(8);
    this.transit.delays.dayClose((id) => this.transit.stops.has(id), this.tick);
    // 9. Repairs (E) and large construction projects (J)
    step(9);
    // 10. Goals and scenarios (J). Rewards are paid here
    step(10);
    // 11. Each company's figures, worked out once (the weekly ranking and DayClose use these)
    step(11);
    const metrics = this.dayMetrics();
    this.lastMetrics = metrics;
    // 12. Weekly ranking
    step(12);
    if (this.multi)
      this.weekly.onDay(ended, [...this.online], (id) => {
        const m = metrics.get(id);
        return m ? { nw: m.netWorth, pax: m.pax, profit: m.profit } : playerMetrics(this, id);
      }); // offline companies are frozen, so they are not counted (so many accounts do not make it heavy)
    // 13. Industry: a new month updates mine output, working rates, and prices
    step(13);
    if (this.industry) {
      const nd = calendarOf(ended + 1);
      this.industry.monthly(monthIndex(nd.year, nd.month));
    }
    // 14. The day that crosses a fiscal year (March 31 -> April 1) closes the books
    step(14);
    const fiscal: DayFiscal[] = [];
    const a = calendarOf(ended);
    const b = calendarOf(ended + 1);
    const pa = fiscalPeriodOf(a.year, a.month);
    if (pa !== fiscalPeriodOf(b.year, b.month)) {
      if (this.multi) {
        // Corporate tax: large companies pay a higher rate, depending on the government's stance and policy
        const cls = classify(this.rankedOnline());
        // The fiscal close uses the figures of step 11 (a company closes its books only while online, so it has them)
        const policy = policyOfDay(this.map.seed, ended);
        const stance = stanceOfDay(this.map.seed, ended);
        for (const [id, c] of this.players) {
          if (!this.online.has(id)) continue;
          c.taxRate = corporateTaxRate(TAX_RATE, cls.get(id) ?? 'none', policy, stance);
          fiscal.push({ companyId: id, report: c.closeFiscalYear(pa, metrics.get(id)?.assets ?? assetValue(this.map, this.transit, id)) });
        }
      } else {
        const rep = this.company.closeFiscalYear(pa, metrics.get(0)?.assets ?? assetValue(this.map, this.transit));
        fiscal.push({ companyId: 0, report: rep });
      }
    }
    // 15. Income and profit per day for each route (fare income - vehicle running cost), and the day's summary
    step(15);
    const figures: DayRouteFigures[] = [];
    const keep = !!this.onDayClosed;
    const fleet = new Map<number, { modelId: string; cars: number; rested?: number }[]>();
    for (const v of this.transit.fleet()) (fleet.get(v.routeId) ?? fleet.set(v.routeId, []).get(v.routeId)!).push(v);
    for (const r of this.transit.routes.values()) {
      const vs = fleet.get(r.id) ?? [];
      const run = vs.reduce((a, v) => a + runningCost(v) * restFactor(v.rested), 0);
      r.restShare = vs.length ? vs.reduce((a, v) => a + Math.min(1, (v.rested ?? 0) / TICKS_PER_DAY), 0) / vs.length : 0;
      r.income = (r.income ?? 0) * 0.8 + (r.dayRevenue ?? 0) * 0.2;
      r.toll = (r.toll ?? 0) * 0.8 + (r.dayToll ?? 0) * 0.2;
      // Profit counts the tolls too: a route that mostly pays tolls is not a profitable one
      r.profit = r.income - run - r.toll;
      if (keep) figures.push({ route: r, revenue: r.dayRevenue ?? 0, running: run, toll: r.dayToll ?? 0 });
      r.dayRevenue = 0;
      r.dayToll = 0;
    }
    for (const v of this.transit.vehicles) v.rested = 0;
    for (const r of this.transit.routes.values()) for (const x of r.rest ?? []) x.rested = 0;
    this.onDayClosed?.({ day: ended, routes: figures, companies: [...metrics.values()], towns, fiscal });
    this.onlineToday.clear();
    for (const id of this.online) this.onlineToday.add(id);
  }

  /**
   * Step 11 of the day close: each company's figures, worked out once a day (00-interfaces.md 6).
   * Multiplayer: the online companies (the same set the weekly ranking counts). Single player: the one company as ID 0
   */
  private dayMetrics(): Map<number, DayCompanyFigures> {
    const out = new Map<number, DayCompanyFigures>();
    const add = (id: number, c: Company, owner: number | undefined) => {
      const assets = assetValue(this.map, this.transit, owner);
      let pax = 0;
      for (const r of this.transit.routes.values()) if (owner === undefined || r.owner === owner) pax += r.carried ?? 0;
      out.set(id, { id, cash: c.cash, loan: c.loan, assets, netWorth: c.netWorth(assets), pax: Math.floor(pax), profit: profitTotalOf(c) });
    };
    if (this.multi) {
      for (const id of this.online) {
        const c = this.players.get(id);
        if (c) add(id, c, id);
      }
    } else add(0, this.company, undefined);
    return out;
  }

  /**
   * The online companies with their net assets (for the government's size classes). The net worth is the one of the last day close's step 11
   * (00-interfaces.md 6), so all the assets are not counted again; a company without one yet (just connected, or just after a restart) is counted now
   */
  private rankedOnline(): { id: number; netWorth: number }[] {
    const out: { id: number; netWorth: number }[] = [];
    for (const id of this.online) {
      if (isAiId(id)) continue; // the government's size classes are for players only
      const c = this.players.get(id);
      if (c) out.push({ id, netWorth: this.lastMetrics.get(id)?.netWorth ?? c.netWorth(assetValue(this.map, this.transit, id)) });
    }
    return out;
  }

  /** Multiplayer: government work at a day close. At month end the large companies pay the levy and the treasury is paid out to the small ones; the next day's construction multiplier is set */
  private governmentDay(ended: number): void {
    const seed = this.map.seed;
    if (calendarOf(ended).month !== calendarOf(ended + 1).month) {
      const r = this.gov.monthly(this.rankedOnline(), policyOfDay(seed, ended), stanceOfDay(seed, ended));
      for (const [id, amount] of r.levies) {
        this.players.get(id)?.pay('levy', amount);
        this.players.get(id)?.detail('gov_levy', amount);
      }
      for (const [id, amount] of r.subsidies) {
        this.players.get(id)?.earn('subsidy', amount);
        this.players.get(id)?.detail('gov_redistribution', amount);
      }
    }
    const next = POLICIES[policyOfDay(seed, ended + 1)].buildMul;
    for (const c of this.players.values()) c.buildMul = next;
  }

  /** What to show a player about the government right now */
  govInfoFor(id: number): GovInfo {
    const seed = this.map.seed;
    const day = this.day;
    const d = calendarOf(day);
    const nm = d.month === 12 ? { y: d.year + 1, m: 1 } : { y: d.year, m: d.month + 1 };
    const ranked = this.rankedOnline();
    const size = classify(ranked).get(id) ?? 'none';
    const policy = policyOfDay(seed, day);
    const stance = stanceOfDay(seed, day);
    const nw = ranked.find((c) => c.id === id)?.netWorth ?? 0;
    const levy = size === 'large' && nw > 0 ? Math.round(nw * LEVY_BASE * POLICIES[policy].levyMul * STANCES[stance].levyMul) : 0;
    let changeDay = day + 1;
    while (changeDay - day < 40 && calendarOf(changeDay).month === d.month) changeDay++;
    return { policy, next: policyOfMonth(seed, nm.y, nm.m), stance, treasury: this.gov.treasury, size, levy, changeDay };
  }

  /**
   * Called at the end of each day close (step 15) with the day's summary: routes, companies, towns and the fiscal closes of the day (00-interfaces.md 1.4).
   * The server writes it to the database. One receiver: a second one wraps the first (see HistoryDb.attach)
   */
  onDayClosed?: (close: DayClose) => void;

  /** In-game date and time. Starts at 06:00 on April 1, 2026 and advances one day at a time on the real calendar. Includes the period (period N) and the quarter */
  get date() {
    const total = this.tick + TICKS_PER_DAY / 4;
    const days = Math.floor(total / TICKS_PER_DAY);
    const dayFrac = (total % TICKS_PER_DAY) / TICKS_PER_DAY;
    const minutes = Math.floor(dayFrac * 24 * 60);
    const c = calendarOf(days);
    return {
      year: c.year,
      month: c.month,
      day: c.day,
      weekday: c.weekday,
      hour: Math.floor(minutes / 60),
      minute: minutes % 60,
      period: fiscalPeriodOf(c.year, c.month),
      quarter: quarterOf(c.month),
    };
  }
}
