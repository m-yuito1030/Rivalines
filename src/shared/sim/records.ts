import type { Route } from './network/types';
import type { FiscalReport } from './economy/economy';

/**
 * Kinds of money entries (MONEY_ENTRY.ENTRY_KIND). The list is docs/design/v3/00-interfaces.md 2.3: change that table first.
 * `daily_*` and `reserve_in` are written once per company at the day close; the rest once per event.
 */
export type EntryKind =
  | 'daily_fare'
  | 'daily_freight'
  | 'daily_facility'
  | 'daily_toll_in'
  | 'daily_realestate'
  | 'daily_running'
  | 'daily_wage'
  | 'daily_upkeep'
  | 'daily_repair'
  | 'daily_ad'
  | 'daily_interest'
  | 'daily_toll_out'
  | 'reserve_in'
  | 'major_repair'
  | 'rebuild_vehicle'
  | 'rebuild_structure'
  | 'hire'
  | 'training'
  | 'property_buy'
  | 'property_sell'
  | 'loan_borrow'
  | 'loan_repay'
  | 'gift_in'
  | 'gift_out'
  | 'corporate_tax'
  | 'dividend'
  | 'gov_levy'
  | 'gov_redistribution'
  | 'subsidy_tender'
  | 'subsidy_rural'
  | 'terraform'
  | 'demolish'
  | 'refund_rival'
  | 'refund_rights'
  | 'refund_consult'
  | 'goal_reward'
  | 'scenario_reward'
  | 'donation'
  | 'hq_build'
  | 'hq_rebuild'
  | 'hq_move'
  | 'landmark_build'
  | 'invest_redevelopment'
  | 'invest_industry'
  | 'crossing_accident';

/** What a company passes to its ledger hook (Company.detail). The simulation adds the company ID and the tick */
export interface MoneyDetail {
  entryKind: EntryKind;
  amount: number;
  /** The other company (gifts and the like) */
  counterpartId?: number;
  note?: string;
}

/** One event to be written to the database (00-interfaces.md 1.2). Daily figures and fiscal closes go through DayClose instead */
export type RecordEvent =
  | ({ kind: 'money'; companyId: number; tick: number } & MoneyDetail)
  | { kind: 'goal'; companyId: number; goalId: number; day: number }
  | { kind: 'scenario'; companyId: number; scenarioId: number; day: number }
  | { kind: 'townNews'; newsId: number; tick: number; townId: number; x: number; y: number; newsKind: string; args: Record<string, unknown> };

/** Events kept at most; past this the oldest are dropped (only when nobody drains, i.e. something is broken) */
export const RECORDS_CAP = 50_000;

/**
 * Events waiting to be written to the database. Only the server turns it on (the game in the browser, the watch page and tests leave it off).
 * The server takes everything out with drain() every few seconds
 */
export class Records {
  enabled = false;
  private items: RecordEvent[] = [];
  /** Events dropped because the cap was passed (for the log) */
  dropped = 0;

  constructor(private readonly cap = RECORDS_CAP) {}

  push(e: RecordEvent): void {
    if (!this.enabled) return;
    this.items.push(e);
    if (this.items.length > this.cap) {
      const over = this.items.length - this.cap;
      this.items.splice(0, over);
      if (this.dropped === 0) console.error(`[records] 記録が ${this.cap} 件を超えたので、古いものから捨てました`);
      this.dropped += over;
    }
  }

  /** Take out all waiting events (oldest first) */
  drain(): RecordEvent[] {
    const out = this.items;
    this.items = [];
    return out;
  }

  get size(): number {
    return this.items.length;
  }
}

/** One route's figures for the day just closed (yen) */
export interface DayRouteFigures {
  route: Route;
  revenue: number;
  running: number;
  toll: number;
}

/** One company's figures for the day just closed (step 11 of the day close; COMPANY_DAY) */
export interface DayCompanyFigures {
  id: number;
  cash: number;
  loan: number;
  /** Value of the company's assets (assetValue) */
  assets: number;
  netWorth: number;
  /** Passengers carried (cumulative) */
  pax: number;
  /** Cumulative sales - expenses */
  profit: number;
}

/** One town's figures for the day just closed (TOWN_DAY; filled by bundle H) */
export interface DayTownFigures {
  townId: number;
  pop: number;
  tier: number;
}

/** A fiscal close made on that day */
export interface DayFiscal {
  companyId: number;
  report: FiscalReport;
}

/** The summary of one day close (00-interfaces.md 1.4) */
export interface DayClose {
  day: number;
  routes: DayRouteFigures[];
  companies: DayCompanyFigures[];
  towns: DayTownFigures[];
  fiscal: DayFiscal[];
}
