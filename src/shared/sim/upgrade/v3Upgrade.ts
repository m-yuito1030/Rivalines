import type { Simulation, SimState } from '../simulation';
import { playerMetrics } from '../economy/weekly';
import type { EntryKind } from '../records';
import { FACILITY_SPECS, type FacilityType, facilityBuildCost } from '../../world/facilities';
import { centerCost } from '../../world/vehicleCenter';
import { PRICES } from '../economy/economy';
import { type V3Refund, type V3UpgradeNotice, v3NoticeHasItems } from '../../protocol/notices';

/**
 * The update of an old save to v3 (docs/design/v3/B-removals.md 3, 00-interfaces.md 1.2).
 * Called only by the server, once at start-up, between `records.enabled = true` and the first save (server/startup.ts).
 * Each step has its own mark, so a save from any version gets only the steps it still lacks, each exactly once.
 */

/** The steps already done, with the day each was done. Kept in world.sav (`SimState.upgrades`) */
export interface Upgrades {
  /** B2: refunds for acquired rivals */
  v3Rivals?: number;
  /** B3: refunds for monopoly rights */
  v3Rights?: number;
  /** B4: refund of the consulting fee */
  v3Consult?: number;
  /** J: goals already met at the update */
  v3Goals?: number;
  /** C: old stations replaced (the replacing itself is done in transitStore.restore) */
  v3Stations?: number;
  /** E: the one-off payment and the base day of the age multiplier */
  v3Money?: number;
  /** E: the fix of construction costs counted twice in net worth */
  v3Assets?: number;
}
export type UpgradeMark = keyof Upgrades;

/** Every mark. A new world sets all of them, since it has nothing to update */
export const UPGRADE_MARKS: readonly UpgradeMark[] = ['v3Rivals', 'v3Rights', 'v3Consult', 'v3Goals', 'v3Stations', 'v3Money', 'v3Assets'];

/** The items of one company's update notice while the steps run (a company whose draft stays empty gets no notice) */
export type V3Draft = Omit<V3UpgradeNotice, 'id' | 'kind' | 'day'>;

const REFUND_ENTRY: Record<V3Refund['reason'], EntryKind> = { rival: 'refund_rival', right: 'refund_rights', consult: 'refund_consult' };

export interface UpgradeCtx {
  sim: Simulation;
  /** The save as it was read (fields that v3 no longer keeps, such as rivals, are only here) */
  restore: SimState;
  /** The day of the update */
  day: number;
  /** A line for the server log (counts of things that could not be handled, and so on) */
  log(msg: string): void;
  /** The notice being built for a company (made on first use) */
  draft(companyId: number): V3Draft;
  /**
   * Pay a refund: `earn('refund', …)` (it is not counted as profit, sales or assets), one money entry, and a line in the notice.
   * Nothing is paid to a company that no longer exists
   */
  refund(companyId: number, reason: V3Refund['reason'], amount: number, name?: string, item?: Pick<V3Refund, 'town' | 'facility'>): void;
}

export interface UpgradeStep {
  mark: UpgradeMark;
  run(ctx: UpgradeCtx): void;
  /**
   * What the old save counted in a company's net worth that v3 no longer counts (the subsidiaries' valuation).
   * Added to the net worth measured before the update, so the weekly ranking's baseline also drops it
   */
  oldAssets?(restore: SimState, companyId: number): number;
}

/** A rival company as saves before v3 kept it (`SimState.rivals`). Only read by the update */
export interface OldRival {
  id: number;
  name: string;
  color?: number;
  /** Enterprise value (yen) */
  value: number;
  /** Operating profit per day (yen) */
  profit: number;
  passengers?: number;
  acquired: boolean;
  /** The acquiring company. Absent in saves from before multiplayer */
  acquiredBy?: number;
  stockHistory?: number[];
}
/** What was paid to acquire a rival (enterprise value x 1.15, rounded to 1,000 yen). The refund for it is the same */
export const acquirePrice = (r: Pick<OldRival, 'value'>): number => Math.round((r.value * 1.15) / 1000) * 1000;

/**
 * B2 (R-15): the rival companies are removed. Each acquired one is refunded to its buyer at today's acquisition price.
 * One acquired with no buyer recorded (an old single-player form) is paid to no one and only counted in the log.
 * Facilities a rival still owned become listed properties from today
 */
export const rivalsStep: UpgradeStep = {
  mark: 'v3Rivals',
  oldAssets: (restore, id) => (restore.rivals ?? []).reduce((a, r) => a + (r.acquired && r.acquiredBy === id ? r.value * 0.7 : 0), 0),
  run(ctx) {
    let orphan = 0;
    for (const r of ctx.restore.rivals ?? []) {
      if (!r.acquired) continue;
      if (r.acquiredBy === undefined) orphan++;
      else ctx.refund(r.acquiredBy, 'rival', acquirePrice(r), r.name);
    }
    if (orphan) ctx.log(`買収済みで買った会社のない競合会社 ${orphan}社(返金なし)`);
    let listed = 0;
    for (const f of ctx.sim.map.facilities) {
      if (f.owner !== 'city' || f.ownerId === undefined) continue;
      f.ownerId = undefined;
      f.listedDay = ctx.day;
      listed++;
    }
    if (listed) {
      ctx.sim.map.facilityVer++;
      ctx.log(`物件にした競合会社の施設 ${listed}件`);
    }
  },
};

/** An auction lot as saves before v3 kept it. Bids were only paid at the deadline, so an open lot owes no one anything */
export interface OldLot {
  id: number;
  townId: number;
  type: FacilityType;
  minBid: number;
  left: number;
  bid?: { who: number; amount: number };
}
/** A monopoly right as saves before v3 kept it */
export interface OldRight {
  townId: number;
  type: FacilityType;
  owner: number;
  /** The winning bid that was paid */
  paid: number;
}
/** The auctions and monopoly rights as saves before v3 kept them (`SimState.auctions`). Only read by the update */
export interface OldAuctions {
  lots?: OldLot[];
  rights?: OldRight[];
  nextId?: number;
}

/**
 * B3 (R-16): the auctions and monopoly rights are removed. Each right is refunded to its holder in full (what was paid for it).
 * Open lots are cancelled: their bids were never paid, so there is nothing to give back
 */
export const rightsStep: UpgradeStep = {
  mark: 'v3Rights',
  run(ctx) {
    const a = ctx.restore.auctions;
    for (const r of a?.rights ?? []) {
      const town = ctx.sim.map.towns.find((t) => t.id === r.townId);
      const kind = FACILITY_SPECS[r.type]?.name ?? r.type;
      ctx.refund(r.owner, 'right', r.paid, town ? `${town.name}の${kind}` : kind, town ? { town: town.name, facility: r.type } : { facility: r.type });
    }
    const bids = (a?.lots ?? []).filter((l) => l.bid).length;
    if (a?.lots?.length) ctx.log(`取り消した競売 ${a.lots.length}件(入札あり ${bids}件。返金なし)`);
  },
};

/** The consulting contract as saves before v3 kept it: a fee every `days` days. The refund is one fee */
export const CONSULT = { fee: 1_000_000, days: 30 } as const;

/**
 * B4 (R-17): the paid consultant is removed (the advice stays, free). A company with a contract gets one fee back.
 * The contract itself is dropped when the company is read (Company.from no longer keeps it)
 */
export const consultStep: UpgradeStep = {
  mark: 'v3Consult',
  run(ctx) {
    for (const [id, c] of ctx.restore.players ?? []) if (c.consult) ctx.refund(id, 'consult', CONSULT.fee);
  },
};

/**
 * How much of `infra` is taken off by the fix of construction costs counted twice (E-staff-money.md 2).
 * `held`: the construction cost of the depots, vehicle centers and facilities the company has now. Bought facilities cannot be told apart,
 * so what was paid for acquisitions is taken off `held` (the side that lowers net worth less). `infra` is the depreciated rest of `totalBuild`
 */
export function assetFixAmount(infra: number, totalBuild: number, held: number, totalAcquire: number): number {
  if (!(totalBuild > 0) || !(infra > 0)) return 0;
  return Math.max(0, Math.min(infra, Math.round((infra / totalBuild) * Math.max(0, held - totalAcquire))));
}

/**
 * E1: depots, vehicle centers (with their tracks) and facilities were booked as infrastructure and valued by assetValue as well, so their
 * construction cost counted twice in net worth. From v3 they are only valued; here the rest of what old saves booked for them is taken off `infra`
 * once, and a company whose net worth goes down is told in its notice. The training levels are gone too: a company that had one is told which
 */
export const assetsStep: UpgradeStep = {
  mark: 'v3Assets',
  run(ctx) {
    const { sim } = ctx;
    const held = new Map<number, number>();
    const add = (id: number | undefined, n: number) => {
      if (id !== undefined) held.set(id, (held.get(id) ?? 0) + n);
    };
    for (const d of sim.transit.depots.values())
      add(d.owner, d.center ? centerCost(d.center, !!d.under) : d.kind === 'road' ? PRICES.depotRoad : d.kind === 'rail' ? PRICES.depotRail : PRICES.depotAir);
    for (const f of sim.map.facilities) if ((f.owner ?? 'player') === 'player') add(f.playerId, facilityBuildCost(f));
    let fixed = 0;
    for (const [id, co] of sim.players) {
      const d = assetFixAmount(co.infra, co.total.build ?? 0, held.get(id) ?? 0, co.total.acquire ?? 0);
      if (!(d > 0)) continue;
      const before = Math.round(playerMetrics(sim, id).nw);
      co.infra -= d;
      ctx.draft(id).assetFix = { before, after: Math.round(playerMetrics(sim, id).nw) };
      fixed++;
    }
    if (fixed) ctx.log(`建設費の二重計上を直した会社 ${fixed}社`);
    for (const [id, c] of ctx.restore.players ?? []) if ((c.training ?? 0) > 0 && sim.players.has(id)) ctx.draft(id).training = c.training;
  },
};

/** The steps, in the order they run. C, E and J each add their own step here */
export const V3_STEPS: UpgradeStep[] = [rivalsStep, rightsStep, consultStep, assetsStep];

export interface UpgradeResult {
  /** Marks set by this call */
  done: UpgradeMark[];
  /** Companies that got an update notice */
  noticed: number[];
  /** Lines for the server log */
  log: string[];
}

/**
 * Update the world to v3. `restore` is the save the world was made from (undefined: a new world, which only gets every mark).
 * The weekly ranking's net-worth baseline is moved by each company's change, so the update does not count as this week's gain
 */
export function applyV3Upgrade(sim: Simulation, restore: SimState | undefined, steps: readonly UpgradeStep[] = V3_STEPS): UpgradeResult {
  const day = sim.day;
  if (!restore) {
    const done = UPGRADE_MARKS.filter((m) => sim.upgrades[m] === undefined);
    for (const m of done) sim.upgrades[m] = day;
    return { done, noticed: [], log: [] };
  }
  const todo = steps.filter((s) => sim.upgrades[s.mark] === undefined);
  if (!todo.length) return { done: [], noticed: [], log: [] };

  const ids = [...sim.players.keys()];
  const oldAssets = (id: number) => todo.reduce((a, s) => a + (s.oldAssets?.(restore, id) ?? 0), 0);
  const before = new Map(ids.map((id) => [id, playerMetrics(sim, id).nw + oldAssets(id)]));
  const log: string[] = [];
  const drafts = new Map<number, V3Draft>();
  const draft = (id: number): V3Draft => {
    let d = drafts.get(id);
    if (!d) drafts.set(id, (d = { refunds: [] }));
    return d;
  };
  const ctx: UpgradeCtx = {
    sim,
    restore,
    day,
    log: (m) => void log.push(m),
    draft,
    refund(id, reason, amount, name, item) {
      const co = sim.players.get(id);
      if (!co || !(amount > 0)) return;
      co.earn('refund', amount);
      co.detail(REFUND_ENTRY[reason], amount, name ? { note: name } : undefined);
      // The note of the money entry is the Japanese text; the notice keeps a right's town and facility apart for the screen
      if (item) draft(id).refunds.push({ reason, ...item, amount });
      else draft(id).refunds.push(name ? { reason, name, amount } : { reason, amount });
    },
  };
  const done: UpgradeMark[] = [];
  for (const s of todo) {
    s.run(ctx);
    sim.upgrades[s.mark] = day;
    done.push(s.mark);
  }

  for (const id of ids) {
    if (!sim.players.has(id)) continue;
    const d = playerMetrics(sim, id).nw - (before.get(id) ?? 0);
    if (d) sim.weekly.shiftBase(id, d);
  }
  const noticed: number[] = [];
  for (const [id, d] of drafts) {
    const co = sim.players.get(id);
    if (!co) continue;
    // One item in the company's own news for the refund total (no feature names; the reasons are only in the notice and the money entries)
    const total = d.refunds.reduce((a, r) => a + r.amount, 0);
    if (total > 0) sim.pushCompanyNews(id, { kind: 'v3-refund', amount: total });
    if (!v3NoticeHasItems(d)) continue;
    co.addNotice<V3UpgradeNotice>({ kind: 'v3-upgrade', day, ...d });
    noticed.push(id);
  }
  return { done, noticed, log };
}
