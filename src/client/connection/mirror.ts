import type { GameMap } from '../../shared/world/gameMap';
import type { Simulation } from '../../shared/sim/simulation';
import { Company } from '../../shared/sim/economy/economy';
import { CHUNK, CHUNK_SHIFT } from '../../shared/world/tileLayer';
import type { MyVeh, PlayerInfo, ServerMsg } from '../../shared/protocol';
import type { CompanyNotice } from '../../shared/protocol/notices';
import type { CompanyEvent } from '../../shared/protocol/events';
import type { PactState } from '../../shared/sim/economy/pacts';
import type { AuctionState } from '../../shared/sim/economy/auctions';
import type { TownNews } from '../../shared/world/districts';
import type { WeeklyState } from '../../shared/sim/economy/weekly';
import type { GovInfo } from '../../shared/sim/economy/government';
import type { Facility } from '../../shared/world/facilities';
import type { Route, Stop, Depot, Vehicle } from '../../shared/sim/network/transit';
import { IND_SIZE } from '../../shared/sim/industry/config';
import type { IndustryView } from '../../shared/sim/industry/types';

/** Reflect the world that arrived from the server into the GameMap / Simulation used for drawing and UI (the client does not advance the world) */
export class Mirror {
  players: PlayerInfo[] = [];
  /** Summary of the company's own vehicles (for the list) */
  myVehicles: MyVeh[] = [];
  online: string[] = [];
  /** Pacts (through-running agreements) and proposals */
  pacts: PactState = { pacts: [], proposals: [], nextId: 1 };
  /** Auctions and monopoly rights */
  auctions: AuctionState = { lots: [], rights: [], nextId: 1 };
  /** Weekly ranking */
  weekly: WeeklyState = { week: 1, base: [] };
  /** The government's current state as sent by the server (null before the first message) */
  gov: GovInfo | null = null;
  /** The latest news about the towns */
  news: TownNews[] = [];
  /** Industry: whether the world has it, and the industries near the view (sent every second) */
  industryOn = false;
  industries: IndustryView[] = [];
  /** Whether the first structure and finance data have arrived */
  ready = { struct: false, misc: false, towns: false };
  onFirst: (() => void) | null = null;
  /** When the amounts earned by the company's own vehicles and facilities arrive (kind: 'veh' = vehicle, 'fac' = facility). The screen shows them above whatever earned */
  onEarn: ((kind: 'veh' | 'fac', id: number, amount: number) => void) | null = null;

  /** The company's kept notices (v3). Ones that arrive before the screen sets the handler wait in `notices` */
  notices: CompanyNotice[] = [];
  private noticeHandler: ((list: CompanyNotice[]) => void) | null = null;
  /** Called for each of the company's events in a frame (`frame.ev`) */
  onEvent?: (ev: CompanyEvent) => void;
  setNoticeHandler(fn: (list: CompanyNotice[]) => void): void {
    this.noticeHandler = fn;
    if (this.notices.length) fn(this.notices);
  }

  constructor(
    private map: GameMap,
    private sim: Simulation,
  ) {}

  private setTile(rec: number[]): void {
    const m = this.map;
    const [i, road, rail, span, air, building, owner, infra, h, con, sw, swOwner, over, overOwner] = rec;
    m.road.set(i, road);
    m.rail.set(i, rail);
    m.span.set(i, span);
    if (m.air.get(i) !== air) m.airVer++;
    m.air.set(i, air);
    m.building.set(i, building);
    m.owner.set(i, owner);
    m.infraOwner.set(i, infra);
    m.construction.set(i, con ?? 0);
    if ((sw ?? 0) !== m.subway.get(i)) m.subwayVer++;
    m.subway.set(i, sw ?? 0);
    m.subwayOwner.set(i, swOwner ?? 0);
    m.over.set(i, over ?? 0);
    m.overOwner.set(i, overOwner ?? 0);
    if (con && building) m.sites.set(i, 0);
    else m.sites.delete(i);
    if (h !== undefined && h >= 0) m.restoreEdit(i, h);
    const x = i % m.size;
    m.touch(x, (i - x) / m.size);
  }

  apply(msg: ServerMsg): void {
    const { map, sim } = this;
    switch (msg.type) {
      case 'chunk': {
        const x0 = msg.cx << CHUNK_SHIFT;
        const y0 = msg.cy << CHUNK_SHIFT;
        for (const layer of [
          map.road,
          map.rail,
          map.span,
          map.air,
          map.building,
          map.owner,
          map.infraOwner,
          map.construction,
          map.subway,
          map.subwayOwner,
          map.over,
          map.overOwner,
        ])
          layer.clearRect(x0, y0, CHUNK, CHUNK);
        map.subwayVer++;
        for (const [l, road, rail, span, air, building, owner, infra, con, sw, swOwner, over, overOwner] of msg.tiles) {
          const x = x0 + (l % CHUNK);
          const y = y0 + Math.floor(l / CHUNK);
          this.setTile([map.idx(x, y), road, rail, span, air, building, owner, infra, -1, con ?? 0, sw ?? 0, swOwner ?? 0, over ?? 0, overOwner ?? 0]);
        }
        for (const [i, h] of msg.edits) map.restoreEdit(i, h);
        // Update drawing (every tile in the chunk)
        for (let y = y0; y < y0 + CHUNK && y < map.size; y++) for (let x = x0; x < x0 + CHUNK && x < map.size; x++) map.touch(x, y);
        break;
      }
      case 'frame':
        sim.tick = msg.tick;
        for (const r of msg.tiles) this.setTile(r);
        for (const [i, on] of msg.xc ?? []) {
          if (on) sim.transit.crossings.shown.add(i);
          else sim.transit.crossings.shown.delete(i);
        }
        sim.transit.mirrorVehicles(msg.veh as unknown as (Partial<Omit<Vehicle, 'path' | 'cargo'>> & { id: number; path?: number[] })[], msg.gone);
        for (const [id, amt] of msg.earn ?? []) this.onEarn?.('veh', id, amt);
        for (const [id, amt] of msg.facEarn ?? []) this.onEarn?.('fac', id, amt);
        for (const ev of msg.ev ?? []) this.onEvent?.(ev);
        break;
      case 'notices':
        this.notices = msg.list;
        this.noticeHandler?.(msg.list);
        break;
      case 'struct':
        sim.transit.mirrorStruct({
          nextId: msg.nextId,
          routes: msg.routes as Route[],
          stops: msg.stops as Stop[],
          depots: msg.depots as Depot[],
          signals: msg.signals,
          grants: msg.grants,
        });
        this.ready.struct = true;
        break;
      case 'structd':
        sim.transit.mirrorStructDelta(msg);
        break;
      case 'misc':
        sim.tick = msg.tick;
        sim.company = Company.from(msg.company as never);
        sim.rating = msg.rating as never;
        sim.transit.delivered = msg.delivered;
        sim.transit.transfers = msg.transfers;
        sim.transit.mirrorWaiting(msg.waiting);
        for (const [id, income, profit, carried, toll, restN, restShare, late, outN, stopN, loadPct, runCost] of msg.routeStats ?? []) {
          const r = sim.transit.routes.get(id);
          if (r) Object.assign(r, { income, profit, carried, toll, restN, restShare, late, outN, stopN, loadPct, runCost });
        }
        for (const r of sim.transit.routes.values()) r.restAt = undefined;
        for (const [id, depot, n] of msg.resting ?? []) {
          const r = sim.transit.routes.get(id);
          if (r) (r.restAt ??= []).push([depot, n]);
        }
        this.players = msg.players;
        this.myVehicles = msg.myVehicles;
        this.online = msg.online;
        this.pacts = msg.pacts ?? this.pacts;
        this.auctions = msg.auctions ?? this.auctions;
        this.weekly = msg.weekly ?? this.weekly;
        this.gov = msg.gov ?? this.gov;
        this.news = msg.news ?? this.news;
        if (msg.ind) {
          this.industries = msg.ind;
          map.industryTiles.clear();
          for (const industry of msg.ind) {
            if (!industry.unreserved) map.reserveIndustrySite(industry.x, industry.y, IND_SIZE[industry.kind]);
          }
          // Cargo waiting at stops: what the server listed, and nothing at the rest
          const got = new Map((msg.cargoWait ?? []).map(([id, ore, steel, goods]) => [id, { ore, steel, goods }]));
          for (const s of sim.transit.stops.values()) {
            const c = got.get(s.id);
            if (c) s.cargo = c;
            else if (s.cargo) delete s.cargo;
          }
        }
        this.ready.misc = true;
        break;
      case 'towns':
        map.towns.length = 0;
        map.towns.push(...(msg.towns as never[]));
        this.ready.towns = true;
        break;
      case 'fac':
        this.setFacilities(msg.facilities as Facility[]);
        break;
      case 'facd': {
        // Changes only: replace the facilities that changed in place, drop the ones that are gone, and append new ones
        const gone = new Set(msg.del);
        const upd = new Map((msg.up as Facility[]).map((f) => [f.id, f]));
        const next: Facility[] = [];
        for (const f of map.facilities) {
          if (gone.has(f.id)) continue;
          const u = upd.get(f.id);
          if (u) {
            next.push(u);
            upd.delete(f.id);
          } else next.push(f);
        }
        for (const f of upd.values()) next.push(f);
        this.setFacilities(next, new Set((msg.up as Facility[]).map((f) => f.id)));
        break;
      }
      default:
        break;
    }
    if (this.onFirst && this.ready.struct && this.ready.misc && this.ready.towns) {
      const f = this.onFirst;
      this.onFirst = null;
      f();
    }
  }

  /**
   * Replace the facility list and redraw the site tiles of newly built facilities and of facilities whose design or size changed.
   * A facility's art depends on tile updates (frame / chunk) and the facility list, which arrive separately; if tiles arrive first there is
   * no list yet and it cannot be drawn. Unless we redraw when the list arrives, the new facility does not appear until the ground is rebuilt
   * by changing the zoom. `only`: when given, just these ids can have changed (a diff), so the others are not compared
   */
  private setFacilities(list: Facility[], only?: Set<number>): void {
    const map = this.sim.map;
    const sig = (f: Facility) => `${f.type}:${f.design}:${f.size}`;
    const before = new Map<number, string>();
    for (const f of map.facilities) if (!only || only.has(f.id)) before.set(f.id, sig(f));
    map.facilities.length = 0;
    map.facilities.push(...list);
    map.facilityVer++;
    for (const f of map.facilities) {
      if (only && !only.has(f.id)) continue;
      if (before.get(f.id) === sig(f)) continue;
      for (let y = f.y0; y < f.y0 + f.h; y++) for (let x = f.x0; x < f.x0 + f.w; x++) if (map.inBounds(x, y)) map.touch(x, y);
    }
  }
}
