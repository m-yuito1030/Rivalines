import { stationTileCount } from '../../world/stations';
import { centerCost } from '../../world/vehicleCenter';
import { formatMoney } from '../../i18n/currency';
import { demandMul, elasticity, priceMul } from '../facility/pricing';
import { gradeOf as facilityGrade, gradeSpendMul, repMul, repOf } from '../../world/facilityQuality';
import { type VehicleModel, modelOf } from '../../data/models';
import { FACILITY_SPECS, type Facility, facilityAttract, facilityBuildCost, facilityUpkeep, hourFactor } from '../../world/facilities';
import type { GameMap } from '../../world/gameMap';
import type { Mode } from '../../data/models';
import { DAY_TICKS, type Stop, type Transit, todOf } from '../network/transit';
import { fiscalRange } from '../world/calendar';
import { devIncome } from './development';
import type { EntryKind, MoneyDetail } from '../records';
import type { CompanyNotice } from '../../protocol/notices';
import { DEFAULT_BUDGET, STAFF, type StaffBudget, requiredStaff, staffMulOf, staffRatio } from './staff';

/** A company's management (funds, sales, costs, loans, acquisitions). Amounts in yen. */
export const START_CASH = 50_000_000;
/** Multiplayer: toll for passing one tile of another company's track or road */
export const TOLL = { rail: 300, road: 80 } as const;

/** Construction and placement costs */
export const PRICES = {
  road: 2_000, // one road edge (tile)
  rail: 4_000, // one rail edge
  bridge: 30_000, // bridge, per tile
  tunnel: 50_000, // tunnel, per tile
  stop: 10_000,
  stationBase: 50_000,
  stationTile: 15_000, // per platform tile
  waypoint: 500,
  signal: 8_000,
  depotRoad: 100_000,
  depotRail: 150_000,
  depotAir: 400_000,
  terraform: 800, // per tile per level
} as const;

/** Airport prices by size (S / M / L / Hub), with one working hangar (PRICES.depotAir). Bigger ones have more runways and stands and take bigger aircraft */
export const AIRPORT_PRICES = { S: 6_400_000, M: 20_400_000, L: 70_400_000, H: 250_400_000 } as const;

/** Vehicle prices: per vehicle for road and air, per car for rail (multiplied by the car count) */
export function vehiclePrice(model: VehicleModel, cars = 1): number {
  const per = model.mode === 'road' ? model.cap * 3000 : model.mode === 'rail' ? model.cap * 2500 * (0.8 + model.speed * 0.4) : model.cap * 20000;
  return Math.round((per * (model.mode === 'rail' ? cars : 1) * (model.linear ? LINEAR_PRICE_MUL : 1)) / 1000) * 1000;
}
/** Maglev: dearer to buy, and dearer to run (the daily running cost is a share of the price, and it is multiplied again) */
export const LINEAR_PRICE_MUL = 1.6;
export const LINEAR_RUNNING_MUL = 1.5;
/** Vehicle running cost (per day): 3% of the price */
export const RUNNING_RATE = 0.03;
/** A vehicle's running cost for a day on the line (before training and national policy) */
export const runningCost = (v: { modelId: string; cars: number }): number =>
  vehiclePrice(modelOf(v.modelId), v.cars) * RUNNING_RATE * (modelOf(v.modelId).linear ? LINEAR_RUNNING_MUL : 1);
/** Share of the running cost that is saved for the time a vehicle spends in the depot */
export const REST_SAVING = 0.5;
/** What is left of a vehicle's running cost for a day, given the ticks it spent in the depot */
export const restFactor = (rested = 0): number => 1 - REST_SAVING * Math.min(1, rested / DAY_TICKS);

/** Stock: number of issued shares (fixed) */
export const SHARES = 100_000;

/** Credit rating: score -> grade. The annual interest rate and the loan-limit multiplier per grade */
export const GRADES = ['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'CCC', 'D'] as const;
const GRADE_MIN = [85, 75, 65, 55, 45, 30, 15, 0];
const GRADE_RATE = [0.03, 0.04, 0.05, 0.065, 0.08, 0.105, 0.13, 0.16];
const GRADE_MULT = [1.5, 1.3, 1.1, 1.0, 0.7, 0.4, 0.15, 0];
export const gradeIndex = (score: number): number => GRADE_MIN.findIndex((m) => score >= m);
export const gradeOf = (score: number): string => GRADES[gradeIndex(score)];

/** Fiscal year-end: corporate tax rate, yearly depreciation rate of infrastructure (construction costs capitalized), and the dividend payout options */
export const TAX_RATE = 0.3;
export const DEPRECIATION_RATE = 0.1;
export const PAYOUT_OPTIONS = [0, 0.2, 0.4] as const;

/** Loans */
export const LOAN_STEP = 1_000_000;
export const LOAN_MAX_CAP = 500_000_000;

/** What a category counts as (00-interfaces.md 2.1). `day`: the day's sales or costs (history, the weekly profit); `fiscal`: the line of the fiscal statement; `asset`: `infra` is booked as infrastructure (depreciated), `hq` as the head office (not depreciated) */
export interface CatClass {
  day?: 'rev' | 'cost';
  fiscal?: 'rev' | 'running' | 'upkeep' | 'nonop' | 'special';
  asset?: 'infra' | 'hq';
}
/**
 * Every money category and what it counts as (00-interfaces.md 2.1 and 2.2). The day's figures, the fiscal close, the weekly profit and the assets are all worked out from this one table.
 * Other bundles only pay and earn with their own category: the table is not changed after E1. The order is the order of the finance screen's lists
 */
export const CAT_CLASS: Readonly<Record<string, CatClass>> = {
  'fare-road': { day: 'rev', fiscal: 'rev' },
  'fare-rail': { day: 'rev', fiscal: 'rev' },
  'fare-air': { day: 'rev', fiscal: 'rev' },
  facility: { day: 'rev', fiscal: 'rev' },
  subsidiary: { day: 'rev', fiscal: 'rev' },
  sale: { day: 'rev', fiscal: 'special' },
  'toll-in': { day: 'rev', fiscal: 'rev' },
  'gift-in': { day: 'rev' },
  realestate: { day: 'rev', fiscal: 'rev' },
  subsidy: { day: 'rev', fiscal: 'rev' },
  'freight-road': { day: 'rev', fiscal: 'rev' },
  'freight-rail': { day: 'rev', fiscal: 'rev' },
  build: { day: 'cost', asset: 'infra' },
  vehicle: { day: 'cost' },
  running: { day: 'cost', fiscal: 'running' },
  upkeep: { day: 'cost', fiscal: 'upkeep' },
  interest: { day: 'cost', fiscal: 'nonop' },
  acquire: { day: 'cost' },
  tax: { day: 'cost' },
  dividend: { day: 'cost' },
  'toll-out': { day: 'cost', fiscal: 'upkeep' },
  'gift-out': { day: 'cost' },
  ad: { day: 'cost', fiscal: 'upkeep' },
  training: { day: 'cost', fiscal: 'upkeep' },
  levy: { day: 'cost', fiscal: 'upkeep' },
  wage: { day: 'cost', fiscal: 'upkeep' },
  recruit: { day: 'cost', fiscal: 'upkeep' },
  repair: { day: 'cost', fiscal: 'upkeep' },
  consult: { fiscal: 'upkeep' },
  /** Not counted as profit, sales or assets: the weekly net worth drops them with shiftBase */
  refund: {},
  reward: {},
  /** The fiscal close takes part of the year's donations off the pre-tax profit (bundle J) */
  donation: {},
  hq: { asset: 'hq' },
  landmark: { asset: 'infra' },
  invest: {},
  /** A transfer from cash to the repair reserve (net worth does not change) */
  reserve: {},
};
const catsOf = (pick: (c: CatClass) => boolean): string[] => Object.keys(CAT_CLASS).filter((k) => pick(CAT_CLASS[k]));
/** The categories of the day's sales and costs (history, the weekly profit, the finance screen's lists) */
export const REVENUE_CATS: readonly string[] = catsOf((c) => c.day === 'rev');
export const COST_CATS: readonly string[] = catsOf((c) => c.day === 'cost');
/** The sum of a ledger over the categories whose fiscal line is `line` */
const fiscalSum = (l: Ledger, line: NonNullable<CatClass['fiscal']>): number => catsOf((c) => c.fiscal === line).reduce((a, k) => a + (l[k] ?? 0), 0);

/** The money entries written once a day per company from the day's totals (00-interfaces.md 2.3). `daily_repair` and `reserve_in` come with the repairs (E5) */
const DAILY_ENTRIES: readonly [EntryKind, readonly string[]][] = [
  ['daily_fare', ['fare-road', 'fare-rail', 'fare-air']],
  ['daily_freight', ['freight-road', 'freight-rail']],
  ['daily_facility', ['facility']],
  ['daily_toll_in', ['toll-in']],
  ['daily_realestate', ['realestate']],
  ['daily_running', ['running']],
  ['daily_wage', ['wage']],
  ['daily_upkeep', ['upkeep']],
  ['daily_ad', ['ad']],
  ['daily_interest', ['interest']],
  ['daily_toll_out', ['toll-out']],
];

/** The money slots: every company pays some things in 144 parts a day, one every 10 in-game minutes (E-staff-money.md 5) */
export const SLOTS_PER_DAY = 144;
export const SLOT_TICKS = DAY_TICKS / SLOTS_PER_DAY;
/** Whether company `id` (0 for the single-player company) has a slot at `tick` */
export const isSlotTick = (tick: number, id: number): boolean => (tick + id) % SLOT_TICKS === 0;
/** The slot number 0..143 within the day of a slot at `tick`. A slot on the tick of the day close is the last slot of the day being closed */
export const slotIndex = (tick: number): number => Math.floor(((((tick + DAY_TICKS / 4) % DAY_TICKS) + DAY_TICKS - 1) % DAY_TICKS) / SLOT_TICKS);
/** The part of a daily amount paid at slot k: the parts of one day add up to exactly floor(daily) */
export const slotPart = (daily: number, k: number): number => Math.floor((daily * (k + 1)) / SLOTS_PER_DAY) - Math.floor((daily * k) / SLOTS_PER_DAY);

export const CAT_LABEL: Record<string, string> = {
  'fare-road': '運賃(バス)',
  'fare-rail': '運賃(鉄道)',
  'fare-air': '運賃(航空)',
  facility: '施設の売上',
  subsidiary: '子会社の利益',
  sale: '資産の売却',
  build: '建設費',
  vehicle: '車両購入',
  running: '車両の運行費',
  upkeep: '施設・駅の維持費',
  interest: '利払い',
  acquire: '買収',
  tax: '法人税',
  dividend: '配当',
  'toll-in': '通行料(受取)',
  realestate: '不動産収入(沿線開発)',
  'toll-out': '通行料(支払)',
  'gift-in': '資金支援(受取)',
  'gift-out': '資金支援(送金)',
  ad: '広告費',
  training: '従業員の研修費',
  subsidy: '政府の補助金',
  levy: '大企業への課税',
  wage: '従業員の給料',
  recruit: '採用費',
  consult: 'コンサル料',
  /** Not a sale: not in REVENUE_CATS, so it is kept out of profit, the day's sales, history and the fiscal year */
  refund: '返金(v3 への更新)',
  'freight-road': '貨物の運賃(貨物バス)',
  'freight-rail': '貨物の運賃(貨物列車)',
  repair: '修繕費',
};

export interface DayRecord {
  day: number;
  revenue: number;
  cost: number;
}

type Ledger = Record<string, number>;

/** Financial statement (profit and loss of one fiscal year, and the position at year end) */
export interface FiscalReport {
  period: number;
  from: string;
  to: string;
  /** Revenue (fares + facilities + subsidiaries) */
  revenue: number;
  running: number;
  upkeep: number;
  /** Depreciation (10% of infrastructure) */
  depreciation: number;
  /** Operating profit = revenue - running costs - upkeep - depreciation */
  opProfit: number;
  interest: number;
  /** Extraordinary gains (sale of assets) */
  special: number;
  preTax: number;
  tax: number;
  netIncome: number;
  dividend: number;
  cash: number;
  assets: number;
  infra: number;
  loan: number;
  netWorth: number;
  stock: number;
}

export interface CompanyState {
  cash: number;
  loan: number;
  today: Ledger;
  total: Ledger;
  history: DayRecord[];
  lastDay: number;
  credit?: number;
  stock?: number;
  stockHistory?: number[];
  fy?: Ledger;
  infra?: number;
  loss?: number;
  period?: number;
  payout?: number;
  reports?: FiscalReport[];
  /** Before v3 only: the training level and training in progress (read once by the v3 update for its notice, then no longer saved) */
  training?: number;
  trainingPending?: { to: number; left: number };
  staff?: number;
  skill?: number;
  /** `hire` and `edu` are only in saves before v3 (read once, then dropped) */
  staffBudget?: StaffBudget & { hire?: number; edu?: number };
  staffReady?: boolean;
  staffReq?: number;
  staffMul?: number;
  /** Applicants waiting (a fraction is fine), and whether the company fills its shortage of staff by itself (v3) */
  applicants?: number;
  autoHire?: boolean;
  /** The repair reserve's balance and the head office's value (v3; both counted in net worth) */
  reserve?: number;
  hqAsset?: number;
  /** Before v3 only: the consulting contract (read once by the v3 update, then no longer saved) */
  consult?: { next: number };
  /** Notices kept until the player closes them, and the last notice number (v3) */
  notices?: CompanyNotice[];
  noticeSeq?: number;
}

/** Omit over each member of a union (so a notice keeps its own fields) */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Notices kept at most per company (the oldest go first; a safety net for a company that never logs in) */
export const MAX_NOTICES = 50;

/** Multiplayer: so facilities' daily earnings update only once, the Simulation sets the ID of the first company that does the close */
export const FIRST_OWNER = { id: 0 };

export class Company {
  cash = START_CASH;
  /** Borrowings (principal) */
  loan = 0;
  /** Today's sales and costs (by category) */
  today: Ledger = {};
  /** Cumulative since the start */
  total: Ledger = {};
  /** Records of the last 30 days (newest at the end) */
  history: DayRecord[] = [];
  lastDay = 0;
  /** Credit score (0-100), share price, and price history */
  credit = 60;
  stock = 300;
  stockHistory: number[] = [];
  /** This fiscal period's sales and costs (by category). Closed at year end */
  fy: Ledger = {};
  /** Book value of infrastructure whose construction cost was capitalized (depreciated 10% per period) */
  infra = 0;
  /** Loss carried forward (a loss offsets later profits to reduce tax) */
  loss = 0;
  /** Current period (period N) */
  period = 1;
  /** Dividend payout ratio (share of net profit paid as dividends). Chosen by the player */
  payout = 0;
  /** Past financial statements (newest last; the latest 10 periods) */
  reports: FiscalReport[] = [];
  /** Employees (hired people; a fraction is fine), their skill 0..100, the daily advertising budget, and whether the first-day free staff has been given */
  staff = 0;
  skill = 100;
  staffBudget: StaffBudget = { ...DEFAULT_BUDGET };
  staffReady = false;
  /** Worked out every day (not by the screen): the staff needed, and the multiplier on speed / passengers / facility sales that follows from the shortage */
  staffReq = 0;
  staffMul = 1;
  /** Applicants who can be hired now (a fraction is fine: they come in at every slot), and whether the slots hire the shortage by themselves */
  applicants = 0;
  autoHire = true;
  /** The repair reserve's balance (moved from cash with the category `reserve`; counted in net worth, not in profit) */
  reserve = 0;
  /** What was paid for the head office (the category `hq`; counted in net worth and never depreciated) */
  hqAsset = 0;
  /** Notices kept until the player closes them (00-interfaces.md 3). Saved with the company */
  notices: CompanyNotice[] = [];
  /** The last notice number given (numbers are never reused, so a late ack cannot close a newer notice) */
  noticeSeq = 0;
  /** Set by the government each day (not saved; it is derived from the date): construction cost multiplier, running cost multiplier, and the corporate tax rate for the next fiscal close */
  buildMul = 1;
  govRunMul = 1;
  taxRate = TAX_RATE;
  /** Where this company's money entries go. Set by the simulation when it makes or loads the company (not saved) */
  ledger?: (e: MoneyDetail) => void;

  /** Write one money entry (00-interfaces.md 1.3 and 2.3). It does not move any money: pay or earn as well */
  detail(entryKind: EntryKind, amount: number, opts?: { counterpartId?: number; note?: string }): void {
    this.ledger?.({ entryKind, amount, ...opts });
  }

  /** Keep a notice for the player. Returns it with its number */
  addNotice<N extends CompanyNotice>(n: DistributiveOmit<N, 'id'>): N {
    const full = { ...n, id: ++this.noticeSeq } as unknown as N;
    this.notices.push(full);
    if (this.notices.length > MAX_NOTICES) this.notices.splice(0, this.notices.length - MAX_NOTICES);
    return full;
  }

  /** The player closed a notice. Returns whether it was there */
  ackNotice(id: number): boolean {
    const at = this.notices.findIndex((n) => n.id === id);
    if (at < 0) return false;
    this.notices.splice(at, 1);
    return true;
  }

  /** Multiplier on running costs (skill above a new hire's lowers them) */
  get costMul(): number {
    return 1 - STAFF.skillCostCut * Math.max(0, (this.skill - STAFF.newSkill) / (100 - STAFF.newSkill));
  }

  /** Multiplier on passenger generation at stops (service quality; raised by skill) */
  get serviceMul(): number {
    // Skill above a new hire's level lifts demand (and below it lowers it a little), so training money comes back as passengers
    const skillGain = (STAFF.skillDemand * (this.skill - STAFF.newSkill)) / (100 - STAFF.newSkill);
    return (1 + skillGain) * this.staffMul;
  }

  /** The cost of one training of the whole staff (in proportion to the people) */
  get trainCost(): number {
    return Math.max(1, Math.ceil(this.staff)) * STAFF.trainPerHead;
  }

  /** Hire n people now (the caller checks n against the applicants and the cash): the hiring fee, the skill mixed with the new hires', one money entry */
  hire(n: number): void {
    const cost = n * STAFF.hireFee;
    this.pay('recruit', cost);
    this.detail('hire', cost);
    this.skill = (this.skill * this.staff + STAFF.newSkill * n) / Math.max(1, this.staff + n);
    this.staff += n;
    this.applicants = Math.max(0, this.applicants - n);
  }

  /** Train the whole staff now (the caller checks the cash and the skill): the skill rises by TRAIN_STEP, up to 100 */
  train(): void {
    const cost = this.trainCost;
    this.pay('training', cost);
    this.detail('training', cost);
    this.skill = Math.min(100, this.skill + STAFF.trainStep);
  }

  /** Whether the staff is short of what the company needs (the same condition as hiring used to have): auto hire fills it, and only then advertises */
  get staffShort(): boolean {
    return this.staff < this.staffReq * STAFF.hireUntil + 5;
  }

  /**
   * Staffing at one money slot (k = 0..143 within the day). Applicants come in 1/144 of the day's number. A company with auto hire that is short of staff
   * pays 1/144 of its advertising budget (and the advertising brings more applicants), then hires the shortage as far as the applicants and the cash go
   */
  staffSlot(k: number): void {
    const short = this.autoHire && this.staffShort;
    let perDay: number = STAFF.baseApplicants;
    if (short) {
      const ad = slotPart(this.staffBudget.ad, k);
      if (ad > 0 && this.afford(ad)) {
        this.pay('ad', ad);
        perDay += this.staffBudget.ad / STAFF.adPerApplicant;
      }
    }
    const cap = perDay * STAFF.applicantDays;
    if (this.applicants < cap) this.applicants = Math.min(cap, this.applicants + perDay / SLOTS_PER_DAY);
    if (!short) return;
    const n = Math.min(Math.floor(this.applicants), Math.ceil(this.staffReq * STAFF.hireUntil + 5 - this.staff), Math.floor(this.cash / STAFF.hireFee));
    if (n > 0) this.hire(n);
  }

  afford(cost: number): boolean {
    return this.cash >= cost;
  }

  earn(cat: string, amount: number): void {
    if (!(amount > 0)) return;
    this.cash += amount;
    this.today[cat] = (this.today[cat] ?? 0) + amount;
    this.total[cat] = (this.total[cat] ?? 0) + amount;
    this.fy[cat] = (this.fy[cat] ?? 0) + amount;
  }

  /**
   * Pay if funds suffice and return true. Do nothing if they do not. Construction (`build`) is multiplied by the national policy.
   * `infra: false`: not booked as infrastructure, for things that assetValue already values (depots, vehicle centers and their tracks, facilities)
   */
  spend(cat: string, amount: number, opts?: { infra?: false }): boolean {
    // A national policy can make construction cheaper (or dearer)
    const real = cat === 'build' ? Math.round(amount * this.buildMul) : amount;
    if (!this.afford(real)) return false;
    this.pay(cat, real, opts);
    return true;
  }

  /** Pay the exact amount if funds suffice (no multiplier of the national policy or the new-company help; large construction projects) */
  payExact(cat: string, amount: number): boolean {
    if (!this.afford(amount)) return false;
    this.pay(cat, amount);
    return true;
  }

  /** Pay regardless of funds (running costs, interest, etc.; the balance may go negative). What the category counts as comes from CAT_CLASS */
  pay(cat: string, amount: number, opts?: { infra?: false }): void {
    if (!(amount > 0)) return;
    this.cash -= amount;
    this.book(cat, amount);
    const asset = CAT_CLASS[cat]?.asset;
    if (asset === 'infra' && opts?.infra !== false)
      this.infra += amount; // construction cost is booked as an asset
    else if (asset === 'hq') this.hqAsset += amount;
    if (cat === 'reserve') this.reserve += amount;
  }

  /** Pay from the repair reserve instead of cash (counted as a cost of the category all the same). The caller checks the balance */
  payFromReserve(cat: string, amount: number): void {
    if (!(amount > 0)) return;
    this.reserve -= amount;
    this.book(cat, amount);
  }

  private book(cat: string, amount: number): void {
    this.today[cat] = (this.today[cat] ?? 0) + amount;
    this.total[cat] = (this.total[cat] ?? 0) + amount;
    this.fy[cat] = (this.fy[cat] ?? 0) + amount;
  }

  /** Net assets = cash + assets (valuation of facilities, vehicles, depots) + infrastructure book value + head office + repair reserve - borrowings */
  netWorth(assets: number): number {
    return this.cash + assets + this.infra + this.hqAsset + this.reserve - this.loan;
  }

  /** Loan limit (depends on net assets and rating). Cannot borrow at rating D */
  maxLoan(credit: number, assets: number): number {
    const base = 10_000_000 + Math.max(0, this.netWorth(assets)) * 0.5;
    return Math.min(LOAN_MAX_CAP, Math.floor((base * GRADE_MULT[gradeIndex(credit)]) / LOAN_STEP) * LOAN_STEP);
  }

  /** Annual interest rate (the higher the rating, the lower: 3% to 16%) */
  interestRate(credit: number): number {
    return GRADE_RATE[gradeIndex(credit)];
  }

  /** Borrow. Returns the reason if it cannot be borrowed */
  borrow(amount: number, credit: number, assets: number): string | null {
    if (!(amount > 0) || !Number.isFinite(amount)) return '金額を指定してください';
    const limit = this.maxLoan(credit, assets);
    // Written as "not within the limit" so that a broken number is refused, not let through
    if (!(this.loan + amount <= limit)) return `融資の上限(${limit.toLocaleString()}円)を超えます`;
    this.loan += amount;
    this.cash += amount;
    this.detail('loan_borrow', amount);
    return null;
  }

  /** Repay (within cash; amount=Infinity for all). Returns the amount repaid */
  repay(amount: number): number {
    if (!(amount > 0)) return 0;
    const pay = Math.max(0, Math.min(amount, this.loan, this.cash));
    this.loan -= pay;
    this.cash -= pay;
    if (pay > 0) this.detail('loan_repay', pay);
    return pay;
  }

  /**
   * Day close: pay running costs, upkeep, and interest, update rating and share price, and record.
   * `assets`: the valuation worked out at the previous day close (00-interfaces.md 6); left out, it is counted now
   */
  endOfDay(day: number, map: GameMap, transit: Transit, rating: number, ownerId?: number, assets?: number): void {
    // Vehicle running costs (in multiplayer, only vehicles on the company's own routes)
    let running = 0;
    const mine = (routeId: number) => ownerId === undefined || transit.routes.get(routeId)?.owner === ownerId;
    for (const v of transit.fleet()) if (mine(v.routeId)) running += runningCost(v) * restFactor(v.rested);
    this.pay('running', Math.round(running * this.costMul * this.govRunMul));
    // Upkeep of stations, stops, depots, and facilities
    let upkeep = 0;
    for (const s of transit.stops.values()) if (ownerId === undefined || s.owner === ownerId) upkeep += stopUpkeep(s);
    for (const d of transit.depots.values()) if (ownerId === undefined || d.owner === ownerId) upkeep += 500;
    for (const f of map.facilities) if ((f.owner ?? 'player') === 'player' && (ownerId === undefined || f.playerId === ownerId)) upkeep += facilityUpkeep(f);
    this.pay('upkeep', Math.round(upkeep));
    this.staffDay(map, transit, ownerId);
    // Interest (prorated daily)
    this.pay('interest', Math.round((this.loan * this.interestRate(this.credit)) / 360));
    // Real-estate income from line development
    let dev = 0;
    for (const s of transit.stops.values()) if (s.dev && !s.waypoint && (ownerId === undefined || s.owner === ownerId)) dev += devIncome(s);
    this.earn('realestate', dev);
    // Update facilities' daily earnings (a guide for acquisition prices). In multiplayer, the first company's close updates everyone's once
    if (ownerId === undefined || ownerId === FIRST_OWNER.id)
      for (const f of map.facilities) {
        f.income = (f.income ?? 0) * 0.8 + (f.dayIncome ?? 0) * 0.2;
        f.dayIncome = 0;
      }
    const revenue = REVENUE_CATS.reduce((a, c) => a + (this.today[c] ?? 0), 0);
    const cost = COST_CATS.reduce((a, c) => a + (this.today[c] ?? 0), 0);
    this.history.push({ day, revenue, cost });
    if (this.history.length > 30) this.history.shift();
    for (const [kind, cats] of DAILY_ENTRIES) {
      const sum = Math.round(cats.reduce((a, c) => a + (this.today[c] ?? 0), 0));
      if (sum > 0) this.detail(kind, sum);
    }
    this.today = {};
    this.lastDay = day;
    this.updateCreditAndStock(rating, assets ?? assetValue(map, transit, ownerId));
  }

  /** Staff for one day: quits, wages, the fall of the skill, and the effect of any shortage. Hiring and training happen when the player chooses (and at the slots with auto hire) */
  private staffDay(map: GameMap, transit: Transit, ownerId?: number): void {
    const req = requiredStaff(map, transit, ownerId);
    this.staff -= this.staff * STAFF.quit;
    if (!this.staffReady) {
      // The first day: everything the company already has comes with exactly the staff it needs (free), so nothing suddenly stops
      this.staff = Math.max(this.staff, req, STAFF.minStart);
      this.skill = 100;
      this.staffReady = true;
    }
    this.pay('wage', Math.round(this.staff * STAFF.wage));
    this.skill = Math.max(0, Math.min(100, this.skill - STAFF.skillDecay));
    this.staffReq = req;
    this.staffMul = staffMulOf(staffRatio(this.staff, this.skill, req));
  }

  /** Average profit per day recently, and the profit margin on sales (-1 to 1) */
  profitStats(days = 7): { avg: number; margin: number } {
    const h = this.history.slice(-days);
    if (!h.length) return { avg: 0, margin: 0 };
    const rev = h.reduce((a, d) => a + d.revenue, 0);
    const cost = h.reduce((a, d) => a + d.cost, 0);
    return { avg: (rev - cost) / h.length, margin: rev > 0 ? Math.max(-1, Math.min(1, (rev - cost) / rev)) : cost > 0 ? -1 : 0 };
  }

  /** Update the rating score and share price from that day's situation */
  updateCreditAndStock(rating: number, assets: number): void {
    const nw = this.netWorth(assets);
    const lev = 100 * (1 - Math.max(0, Math.min(1, this.loan / Math.max(1, nw))));
    const { avg, margin } = this.profitStats();
    const prof = this.history.length ? 50 + 50 * Math.max(-1, Math.min(1, margin * 2)) : 60;
    const s = 0.4 * rating + 0.3 * lev + 0.3 * prof - (this.cash < 0 ? 15 : 0);
    this.credit = Math.max(0, Math.min(100, this.credit * 0.7 + s * 0.3));
    // Share price = (net assets + 120 days of profit) / shares x credit adjustment. Smoothed so it does not jump
    const target = Math.max(10, ((nw + 120 * Math.max(0, avg)) / SHARES) * (0.8 + 0.4 * (this.credit / 100)));
    this.stock = this.stock * 0.7 + target * 0.3;
    this.stockHistory.push(this.stock);
    if (this.stockHistory.length > 60) this.stockHistory.shift();
  }

  get marketCap(): number {
    return this.stock * SHARES;
  }

  /**
   * Fiscal close: finalize period `period`'s profit and loss, pay corporate tax (offset by the loss carried forward) and dividends, and record the statement.
   * Revenue - running costs - upkeep - depreciation = operating profit; - interest paid + extraordinary gains (asset sales) = pre-tax profit.
   */
  closeFiscalYear(period: number, assets: number): FiscalReport {
    const f = this.fy;
    const revenue = fiscalSum(f, 'rev');
    const running = fiscalSum(f, 'running');
    const upkeep = fiscalSum(f, 'upkeep');
    const depreciation = Math.round(this.infra * DEPRECIATION_RATE);
    this.infra -= depreciation;
    const opProfit = revenue - running - upkeep - depreciation;
    const interest = fiscalSum(f, 'nonop');
    const special = fiscalSum(f, 'special');
    const preTax = opProfit - interest + special;
    let tax = 0;
    if (preTax > 0) {
      const used = Math.min(this.loss, preTax);
      this.loss -= used;
      tax = Math.round((preTax - used) * this.taxRate);
    } else this.loss += -preTax;
    const nwBefore = this.netWorth(assets);
    this.pay('tax', tax);
    if (tax > 0) this.detail('corporate_tax', tax);
    const netIncome = preTax - tax;
    const dividend = netIncome > 0 && this.payout > 0 ? Math.round(Math.min(Math.max(0, this.cash), netIncome * this.payout)) : 0;
    this.pay('dividend', dividend);
    if (dividend > 0) this.detail('dividend', dividend);
    // The share price moves with the results (good results raise it, a loss lowers it; a dividend adds a little)
    const reaction = Math.max(-0.1, Math.min(0.1, (netIncome / Math.max(1_000_000, nwBefore)) * 0.5)) + this.payout * 0.04;
    this.stock = Math.max(10, this.stock * (1 + reaction));
    if (this.stockHistory.length) this.stockHistory[this.stockHistory.length - 1] = this.stock;
    const r = fiscalRange(period);
    const rep: FiscalReport = {
      period,
      from: r.from,
      to: r.to,
      revenue,
      running,
      upkeep,
      depreciation,
      opProfit,
      interest,
      special,
      preTax,
      tax,
      netIncome,
      dividend,
      cash: this.cash,
      assets,
      infra: this.infra,
      loan: this.loan,
      netWorth: this.netWorth(assets),
      stock: this.stock,
    };
    this.reports.push(rep);
    if (this.reports.length > 10) this.reports.shift();
    this.fy = {};
    this.period = period + 1;
    return rep;
  }

  /** A passenger paid a fare */
  fare(mode: Mode, amount: number): void {
    this.earn(`fare-${mode}`, amount);
  }

  /** n passengers arrived: they become sales of the company's own facilities in the stop's catchment (not of other companies' facilities) */
  visits(map: GameMap, stop: Stop, n: number, tick: number, payee?: (f: Facility) => Company | null): void {
    if (!stop.facs || !stop.facs.length) return;
    const hour = (todOf(tick) / DAY_TICKS) * 24;
    const fs = stop.facs.map((id) => map.facilities.find((f) => f.id === id)).filter((f): f is Facility => !!f);
    const w = fs.map((f) => facilityAttract(f) * hourFactor(FACILITY_SPECS[f.type], hour));
    const sum = w.reduce((a, b) => a + b, 0);
    if (sum <= 0) return;
    fs.forEach((f, i) => {
      const spec = FACILITY_SPECS[f.type];
      const share = (n * w[i]) / sum;
      f.visits = (f.visits ?? 0) + share;
      if ((f.owner ?? 'player') !== 'player') return;
      const to = payee ? payee(f) : this;
      if (!to) return;
      // Visitors from the station also buy more or less depending on price (price sensitivity is the value computed at the day close)
      const amount =
        share * spec.conversion * spec.spend * priceMul(f) * demandMul(priceMul(f), f.elast ?? elasticity(f.type, 0, true)) * gradeSpendMul(facilityGrade(f)) * repMul(repOf(f));
      const sold = amount * to.staffMul;
      if (sold > 0) {
        to.earn('facility', sold);
        f.dayIncome = (f.dayIncome ?? 0) + sold;
      }
    });
  }

  toJSON(): CompanyState {
    return {
      cash: this.cash,
      loan: this.loan,
      today: this.today,
      total: this.total,
      history: this.history,
      lastDay: this.lastDay,
      credit: this.credit,
      stock: this.stock,
      stockHistory: this.stockHistory,
      fy: this.fy,
      infra: this.infra,
      loss: this.loss,
      period: this.period,
      payout: this.payout,
      reports: this.reports,
      staff: this.staff,
      skill: this.skill,
      staffBudget: this.staffBudget,
      staffReady: this.staffReady,
      staffReq: this.staffReq,
      staffMul: this.staffMul,
      applicants: this.applicants,
      autoHire: this.autoHire,
      reserve: this.reserve,
      hqAsset: this.hqAsset,
      notices: this.notices,
      noticeSeq: this.noticeSeq,
    };
  }

  static from(s: CompanyState): Company {
    const c = new Company();
    // A save where these were broken (NaN is stored as null) is repaired to zero, so the company can operate again
    c.cash = Number.isFinite(s.cash) ? s.cash : 0;
    c.loan = Number.isFinite(s.loan) ? s.loan : 0;
    c.today = s.today ?? {};
    c.total = s.total ?? {};
    c.history = s.history ?? [];
    c.lastDay = s.lastDay ?? 0;
    c.credit = s.credit ?? 60;
    c.stock = s.stock ?? 300;
    c.stockHistory = s.stockHistory ?? [];
    c.fy = s.fy ?? {};
    c.infra = s.infra ?? 0;
    c.loss = s.loss ?? 0;
    c.period = s.period ?? 1;
    c.payout = s.payout ?? 0;
    c.reports = s.reports ?? [];
    c.staff = s.staff ?? 0;
    c.skill = s.skill ?? 100;
    // v3: the hiring and education budgets are gone. A company that had a hiring budget starts with auto hire on (E-staff-money.md 3)
    c.staffBudget = { ad: s.staffBudget?.ad ?? DEFAULT_BUDGET.ad };
    c.autoHire = s.autoHire ?? (s.staffBudget?.hire ?? 1) !== 0;
    c.applicants = Number.isFinite(s.applicants) ? s.applicants! : 0;
    c.reserve = Number.isFinite(s.reserve) ? s.reserve! : 0;
    c.hqAsset = Number.isFinite(s.hqAsset) ? s.hqAsset! : 0;
    c.staffReady = s.staffReady ?? false;
    c.staffReq = s.staffReq ?? 0;
    c.staffMul = s.staffMul ?? 1;
    c.notices = s.notices ?? [];
    c.noticeSeq = s.noticeSeq ?? c.notices.reduce((a, n) => Math.max(a, n.id), 0);
    return c;
  }
}

/** Upkeep of stops and stations (per day) */
export function stopUpkeep(s: Stop): number {
  if (s.waypoint) return 0;
  if (s.kind === 'road') return 300;
  if (s.kind === 'air') return 20_000;
  return s.station ? 2000 + stationTileCount(s) * 300 : 1500;
}

/** Facility valuation (a guide for acquisition and sale): 90% of construction cost + 60 days of the latest daily earnings */
export function facilityValue(f: Facility): number {
  return Math.round((facilityBuildCost(f) * 0.9 + (f.income ?? 0) * 60) / 1000) * 1000;
}

/** Total valuation of assets (facilities, vehicles, depots). Used for net assets and the loan limit */
export function assetValue(map: GameMap, transit: Transit, ownerId?: number): number {
  let a = 0;
  const all = ownerId === undefined;
  for (const f of map.facilities) if ((f.owner ?? 'player') === 'player' && (all || f.playerId === ownerId)) a += facilityValue(f) * 0.7;
  for (const v of transit.fleet()) if (all || transit.routes.get(v.routeId)?.owner === ownerId) a += vehiclePrice(modelOf(v.modelId), v.cars) * 0.5;
  for (const d of transit.depots.values())
    if (all || d.owner === ownerId)
      a += (d.center ? centerCost(d.center, !!d.under) : d.kind === 'road' ? PRICES.depotRoad : d.kind === 'rail' ? PRICES.depotRail : PRICES.depotAir) * 0.5;
  return Math.round(a);
}

/** An amount for display. Always yen inside the game; the screen shows it in the player's chosen currency (src/shared/i18n/currency.ts). On the server this stays yen. */
export const yen = (n: number): string => formatMoney(n);
