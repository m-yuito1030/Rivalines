/**
 * Long-term records, kept in the server's database (rivalines.db, see db/open.ts). The world itself stays in world.sav, which only holds the last 30-60 days of figures.
 *
 * Written once per game day, when the day closes: a row for each company that was online, a row for each of its routes, and the weekly results.
 * Only game figures, route names and account IDs are kept (no account names, addresses or chat). A company's rows go away with its account.
 * Every row belongs to a world (`WORLD`), so starting a new world never mixes or erases older records.
 * A failure here must never stop the game: it is logged, and the day is skipped.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { CmdResult } from '../src/shared/protocol';
import { type CompanyHistoryRow, HISTORY_ASK_SEC, HISTORY_RANGES } from '../src/shared/protocol/history';
import type { FiscalReport } from '../src/shared/sim/economy/economy';
import type { DayClose, DayFiscal, RecordEvent } from '../src/shared/sim/records';
import { type Simulation, TICKS_PER_DAY } from '../src/shared/sim/simulation';
import { writeRecords } from './db/records';
import { AUDIT, SYSTEM, transaction, upsert } from './sqlite';

/** The steps of the v2 file history.db, kept only to bring an old file to its last form before it is copied into rivalines.db (db/open.ts). Add nothing here: new steps go to db/schema.ts */
export const LEGACY = [
  `CREATE TABLE worlds (id INTEGER PRIMARY KEY, seed INTEGER NOT NULL, size INTEGER NOT NULL, started_at INTEGER NOT NULL);
   CREATE TABLE company_day (
     world INTEGER NOT NULL, company INTEGER NOT NULL, day INTEGER NOT NULL,
     revenue REAL NOT NULL, cost REAL NOT NULL, cash REAL NOT NULL, loan REAL NOT NULL, net_worth REAL NOT NULL,
     stock REAL NOT NULL, market_cap REAL NOT NULL, credit REAL NOT NULL, rating REAL NOT NULL,
     passengers INTEGER NOT NULL, rank INTEGER NOT NULL, companies INTEGER NOT NULL,
     PRIMARY KEY (world, company, day)) WITHOUT ROWID;
   CREATE TABLE routes (
     world INTEGER NOT NULL, route INTEGER NOT NULL, company INTEGER NOT NULL, name TEXT NOT NULL, mode TEXT NOT NULL,
     PRIMARY KEY (world, route)) WITHOUT ROWID;
   CREATE INDEX routes_company ON routes (company);
   CREATE TABLE route_day (
     world INTEGER NOT NULL, route INTEGER NOT NULL, day INTEGER NOT NULL,
     revenue REAL NOT NULL, running REAL NOT NULL, toll REAL NOT NULL, passengers INTEGER NOT NULL,
     PRIMARY KEY (world, route, day)) WITHOUT ROWID;
   CREATE TABLE weekly (
     world INTEGER NOT NULL, week INTEGER NOT NULL, company INTEGER NOT NULL,
     net_worth REAL NOT NULL, passengers INTEGER NOT NULL, profit REAL NOT NULL,
     PRIMARY KEY (world, week, company)) WITHOUT ROWID;`,
  // The rows of one day now sit together, so closing a day writes a few pages and not one page per route.
  // `leaving`: companies whose days are still being deleted, a few days at a time (see step)
  `ALTER TABLE route_day RENAME TO route_day_old;
   CREATE TABLE route_day (
     world INTEGER NOT NULL, day INTEGER NOT NULL, route INTEGER NOT NULL,
     revenue REAL NOT NULL, running REAL NOT NULL, toll REAL NOT NULL, passengers INTEGER NOT NULL,
     PRIMARY KEY (world, day, route)) WITHOUT ROWID;
   INSERT INTO route_day SELECT world, day, route, revenue, running, toll, passengers FROM route_day_old ORDER BY world, day, route;
   DROP TABLE route_day_old;
   CREATE INDEX weekly_company ON weekly (company);
   CREATE TABLE leaving (company INTEGER PRIMARY KEY);
   -- When each day was recorded, in real time (ms): it decides when the day is deleted. Days from before this table count from now
   CREATE TABLE days (world INTEGER NOT NULL, day INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (world, day)) WITHOUT ROWID;
   CREATE INDEX days_at ON days (at);
   INSERT INTO days SELECT world, day, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM (SELECT world, day FROM company_day UNION SELECT world, day FROM route_day);
   CREATE INDEX company_day_day ON company_day (world, day);
   ALTER TABLE weekly ADD COLUMN day INTEGER NOT NULL DEFAULT 0;
   UPDATE weekly SET day = coalesce((SELECT max(day) FROM days d WHERE d.world = weekly.world), 0);
   CREATE INDEX weekly_day ON weekly (world, day);
   ALTER TABLE routes ADD COLUMN last_day INTEGER NOT NULL DEFAULT 0;
   UPDATE routes SET last_day = coalesce((SELECT max(day) FROM days d WHERE d.world = routes.world), 0);`,
  // UPPER_SNAKE names and the audit columns. A row counts as made when its day was recorded (a world: when it started). The rows are copied in key order
  `CREATE TABLE WORLD (WORLD_ID INTEGER PRIMARY KEY, SEED INTEGER NOT NULL, MAP_SIZE INTEGER NOT NULL, ${AUDIT});
   INSERT INTO WORLD SELECT id, seed, size, 0, started_at, 0, started_at, 0, 0 FROM worlds;
   CREATE TABLE RECORD_DAY (WORLD_ID INTEGER NOT NULL, GAME_DAY INTEGER NOT NULL, RECORDED_AT INTEGER NOT NULL, ${AUDIT}, PRIMARY KEY (WORLD_ID, GAME_DAY)) WITHOUT ROWID;
   INSERT INTO RECORD_DAY SELECT world, day, at, 0, at, 0, at, 0, 0 FROM days ORDER BY world, day;
   ALTER TABLE company_day RENAME TO COMPANY_DAY_OLD;
   CREATE TABLE COMPANY_DAY (
     WORLD_ID INTEGER NOT NULL, COMPANY_ID INTEGER NOT NULL, GAME_DAY INTEGER NOT NULL,
     REVENUE REAL NOT NULL, COST REAL NOT NULL, CASH REAL NOT NULL, LOAN REAL NOT NULL, NET_WORTH REAL NOT NULL,
     STOCK_PRICE REAL NOT NULL, MARKET_CAP REAL NOT NULL, CREDIT_SCORE REAL NOT NULL, RATING_SCORE REAL NOT NULL,
     TOTAL_PASSENGERS INTEGER NOT NULL, MARKET_CAP_RANK INTEGER NOT NULL, COMPANY_COUNT INTEGER NOT NULL, ${AUDIT},
     PRIMARY KEY (WORLD_ID, COMPANY_ID, GAME_DAY)) WITHOUT ROWID;
   INSERT INTO COMPANY_DAY SELECT c.world, c.company, c.day, revenue, cost, cash, loan, net_worth, stock, market_cap, credit, rating, passengers, rank, companies,
     0, coalesce(d.at, 0), 0, coalesce(d.at, 0), 0, 0 FROM COMPANY_DAY_OLD c LEFT JOIN days d ON d.world = c.world AND d.day = c.day ORDER BY c.world, c.company, c.day;
   DROP TABLE COMPANY_DAY_OLD;
   CREATE TABLE ROUTE (
     WORLD_ID INTEGER NOT NULL, ROUTE_ID INTEGER NOT NULL, COMPANY_ID INTEGER NOT NULL, ROUTE_NAME TEXT NOT NULL, TRANSPORT_MODE TEXT NOT NULL,
     LAST_GAME_DAY INTEGER NOT NULL, ${AUDIT}, PRIMARY KEY (WORLD_ID, ROUTE_ID)) WITHOUT ROWID;
   INSERT INTO ROUTE SELECT r.world, route, company, name, mode, last_day, 0, coalesce(d.at, 0), 0, coalesce(d.at, 0), 0, 0
     FROM routes r LEFT JOIN days d ON d.world = r.world AND d.day = r.last_day ORDER BY r.world, route;
   ALTER TABLE route_day RENAME TO ROUTE_DAY_OLD;
   CREATE TABLE ROUTE_DAY (
     WORLD_ID INTEGER NOT NULL, GAME_DAY INTEGER NOT NULL, ROUTE_ID INTEGER NOT NULL,
     REVENUE REAL NOT NULL, RUNNING_COST REAL NOT NULL, TOLL_PAID REAL NOT NULL, TOTAL_PASSENGERS INTEGER NOT NULL, ${AUDIT},
     PRIMARY KEY (WORLD_ID, GAME_DAY, ROUTE_ID)) WITHOUT ROWID;
   INSERT INTO ROUTE_DAY SELECT r.world, r.day, route, revenue, running, toll, passengers, 0, coalesce(d.at, 0), 0, coalesce(d.at, 0), 0, 0
     FROM ROUTE_DAY_OLD r LEFT JOIN days d ON d.world = r.world AND d.day = r.day ORDER BY r.world, r.day, route;
   DROP TABLE ROUTE_DAY_OLD;
   CREATE TABLE WEEKLY_RESULT (
     WORLD_ID INTEGER NOT NULL, GAME_WEEK INTEGER NOT NULL, COMPANY_ID INTEGER NOT NULL,
     NET_WORTH_GAIN REAL NOT NULL, WEEKLY_PASSENGERS INTEGER NOT NULL, WEEKLY_PROFIT REAL NOT NULL, RECORDED_GAME_DAY INTEGER NOT NULL, ${AUDIT},
     PRIMARY KEY (WORLD_ID, GAME_WEEK, COMPANY_ID)) WITHOUT ROWID;
   INSERT INTO WEEKLY_RESULT SELECT w.world, week, company, net_worth, passengers, profit, w.day, 0, coalesce(d.at, 0), 0, coalesce(d.at, 0), 0, 0
     FROM weekly w LEFT JOIN days d ON d.world = w.world AND d.day = w.day ORDER BY w.world, week, company;
   CREATE TABLE LEAVING_COMPANY (COMPANY_ID INTEGER PRIMARY KEY, ${AUDIT});
   INSERT INTO LEAVING_COMPANY SELECT company, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, 0, 0 FROM leaving;
   DROP TABLE worlds;
   DROP TABLE days;
   DROP TABLE routes;
   DROP TABLE weekly;
   DROP TABLE leaving;
   CREATE INDEX IX_RECORD_DAY_RECORDED_AT ON RECORD_DAY (RECORDED_AT);
   CREATE INDEX IX_COMPANY_DAY_GAME_DAY ON COMPANY_DAY (WORLD_ID, GAME_DAY);
   CREATE INDEX IX_ROUTE_COMPANY_ID ON ROUTE (COMPANY_ID);
   CREATE INDEX IX_WEEKLY_RESULT_COMPANY_ID ON WEEKLY_RESULT (COMPANY_ID);
   CREATE INDEX IX_WEEKLY_RESULT_GAME_DAY ON WEEKLY_RESULT (WORLD_ID, RECORDED_GAME_DAY);`,
];

/** The columns of COMPANY_DAY after its key, in the order they are written, and their names in CompanyDay */
const COMPANY_DAY_COLUMNS = {
  REVENUE: 'revenue',
  COST: 'cost',
  CASH: 'cash',
  LOAN: 'loan',
  NET_WORTH: 'net_worth',
  STOCK_PRICE: 'stock',
  MARKET_CAP: 'market_cap',
  CREDIT_SCORE: 'credit',
  RATING_SCORE: 'rating',
  TOTAL_PASSENGERS: 'passengers',
  MARKET_CAP_RANK: 'rank',
  COMPANY_COUNT: 'companies',
};
/** The columns of FINANCIAL_REPORT after its key, and their names in FiscalReport */
const FISCAL_COLUMNS: Record<string, keyof FiscalReport> = {
  PERIOD_FROM: 'from',
  PERIOD_TO: 'to',
  REVENUE: 'revenue',
  RUNNING_COST: 'running',
  UPKEEP_COST: 'upkeep',
  DEPRECIATION: 'depreciation',
  OPERATING_PROFIT: 'opProfit',
  INTEREST: 'interest',
  SPECIAL_GAIN: 'special',
  PRE_TAX_PROFIT: 'preTax',
  TAX: 'tax',
  NET_INCOME: 'netIncome',
  DIVIDEND: 'dividend',
  CASH: 'cash',
  ASSETS: 'assets',
  INFRA_VALUE: 'infra',
  LOAN: 'loan',
  NET_WORTH: 'netWorth',
  STOCK_PRICE: 'stock',
};
/** Most fiscal periods returned at once (fiscalHistory) */
export const FISCAL_PAGE = 10;
/** Names in counts(), for the operator */
const COUNTED = { worlds: 'WORLD', company_day: 'COMPANY_DAY', routes: 'ROUTE', route_day: 'ROUTE_DAY', weekly: 'WEEKLY_RESULT' };

/** Records are deleted this many real days after they were made (written in the privacy policy: change both) */
export const HISTORY_DAYS = 180;

export interface CompanyDay {
  day: number;
  revenue: number;
  cost: number;
  cash: number;
  loan: number;
  net_worth: number;
  stock: number;
  market_cap: number;
  credit: number;
  rating: number;
  /** Cumulative */
  passengers: number;
  /** Place by market cap among all companies (1 = top), and how many there were */
  rank: number;
  companies: number;
}

/** The day-close receivers HistoryDb.attach made, and what each simulation had before the first of them */
const RECORDERS = new WeakSet<(close: DayClose) => void>();
const OTHERS = new WeakMap<Simulation, ((close: DayClose) => void) | undefined>();

export class HistoryDb {
  private world = 0;
  private constructor(private readonly db: DatabaseSync) {}

  /** Records in the server's database (shared: this class never closes it). Null without one: the game then runs without long-term records */
  static open(db: DatabaseSync | null | undefined): HistoryDb | null {
    return db ? new HistoryDb(db) : null;
  }

  /** Record into the world that is running now. `fresh` = it was just created (not resumed from a save) */
  attach(sim: Simulation, fresh: boolean): void {
    const { seed, size } = sim.map;
    const last = this.db.prepare('SELECT WORLD_ID AS id, SEED AS seed, MAP_SIZE AS size FROM WORLD ORDER BY WORLD_ID DESC LIMIT 1').get() as
      { id: number; seed: number; size: number } | undefined;
    if (!last || fresh || last.seed !== seed || last.size !== size) {
      this.world = (last?.id ?? 0) + 1;
      upsert(this.db, 'WORLD', ['WORLD_ID'], ['SEED', 'MAP_SIZE'])([this.world, seed, size], SYSTEM, Date.now());
    } else this.world = last.id;
    this.keepFiscal(sim);
    // A receiver set before the records still gets the day close (it is not replaced). Attaching again replaces only the earlier records
    const current = sim.onDayClosed;
    const before = current && RECORDERS.has(current) ? OTHERS.get(sim) : current;
    OTHERS.set(sim, before);
    const recorder = (close: DayClose) => {
      before?.(close);
      try {
        this.record(sim, close);
      } catch (e) {
        console.error(`[history] ${close.day}日目を記録できませんでした:`, (e as Error).message);
      }
    };
    RECORDERS.add(recorder);
    sim.onDayClosed = recorder;
  }

  /** The world being recorded (0 until attach) */
  get worldId(): number {
    return this.world;
  }

  /** Write what the game handed over in sim.records (one transaction; see db/records.ts). Throws when the database fails */
  writeRecords(events: readonly RecordEvent[], now = Date.now()): void {
    writeRecords(this.db, this.world, events, now);
  }

  private putFiscal(rows: DayFiscal[], now: number): void {
    const put = upsert(this.db, 'FINANCIAL_REPORT', ['WORLD_ID', 'COMPANY_ID', 'FISCAL_PERIOD'], Object.keys(FISCAL_COLUMNS));
    for (const { companyId, report } of rows) put([this.world, companyId, report.period, ...Object.values(FISCAL_COLUMNS).map((k) => report[k])], SYSTEM, now);
  }

  /** Once: the fiscal reports world.sav keeps (the last 10 of each company) go in for the companies that have none in this world yet */
  private keepFiscal(sim: Simulation): void {
    try {
      const has = this.db.prepare('SELECT 1 FROM FINANCIAL_REPORT WHERE WORLD_ID = ? AND COMPANY_ID = ? LIMIT 1');
      const rows: DayFiscal[] = [];
      for (const [id, c] of sim.players) if (c.reports.length && !has.get(this.world, id)) rows.push(...c.reports.map((report) => ({ companyId: id, report })));
      if (rows.length) transaction(this.db, () => this.putFiscal(rows, Date.now()));
    } catch (e) {
      console.error('[history] セーブの決算を記録できませんでした:', (e as Error).message);
    }
  }

  /** A company's fiscal reports older than period `before`, newest first (at most FISCAL_PAGE) */
  fiscal(id: number, before: number, n = FISCAL_PAGE): FiscalReport[] {
    const columns = Object.entries(FISCAL_COLUMNS).map(([column, name]) => `${column} AS "${name}"`);
    return (
      this.db
        .prepare(
          `SELECT FISCAL_PERIOD AS period, ${columns.join(', ')} FROM FINANCIAL_REPORT WHERE WORLD_ID = ? AND COMPANY_ID = ? AND FISCAL_PERIOD < ? AND DELETE_FLAG = 0
           ORDER BY FISCAL_PERIOD DESC LIMIT ?`,
        )
        .all(this.world, id, before, Math.min(n, FISCAL_PAGE)) as unknown as FiscalReport[]
    ).map((r) => ({ ...r }));
  }

  /**
   * One closed day, in one transaction. After a restart from an older save the same day may close again: the later figures replace the earlier ones.
   * Cash, loan, net worth and passengers are the day close's own figures (step 11), so the screen, the rankings and the database agree
   */
  private record(sim: Simulation, close: DayClose): void {
    const { day, routes, fiscal } = close;
    const w = this.world;
    const order = [...sim.players].sort((a, b) => b[1].marketCap - a[1].marketCap).map(([id]) => id);
    const rank = new Map(order.map((id, i) => [id, i + 1]));
    transaction(this.db, () => {
      const now = Date.now();
      upsert(this.db, 'RECORD_DAY', ['WORLD_ID', 'GAME_DAY'], ['RECORDED_AT'])([w, day, now], SYSTEM, now);
      const company = upsert(this.db, 'COMPANY_DAY', ['WORLD_ID', 'COMPANY_ID', 'GAME_DAY'], Object.keys(COMPANY_DAY_COLUMNS));
      for (const f of close.companies) {
        const id = f.id;
        const c = sim.players.get(id);
        const d = c?.history.at(-1);
        if (!c || d?.day !== day) continue;
        const figures = [d.revenue, d.cost, f.cash, f.loan, f.netWorth, c.stock, c.marketCap, c.credit, sim.ratingOf(id).score, f.pax, rank.get(id) ?? 0, order.length];
        company([w, id, day, ...figures], SYSTEM, now);
      }
      const town = upsert(this.db, 'TOWN_DAY', ['WORLD_ID', 'TOWN_ID', 'GAME_DAY'], ['POPULATION', 'TOWN_TIER']);
      for (const t of close.towns) town([w, t.townId, day, t.pop, t.tier], SYSTEM, now);
      const route = upsert(this.db, 'ROUTE', ['WORLD_ID', 'ROUTE_ID'], ['COMPANY_ID', 'ROUTE_NAME', 'TRANSPORT_MODE', 'LAST_GAME_DAY']);
      const routeDay = upsert(this.db, 'ROUTE_DAY', ['WORLD_ID', 'GAME_DAY', 'ROUTE_ID'], ['REVENUE', 'RUNNING_COST', 'TOLL_PAID', 'TOTAL_PASSENGERS']);
      for (const f of routes) {
        const r = f.route;
        if (!r.owner || !sim.online.has(r.owner)) continue;
        route([w, r.id, r.owner, r.name, r.mode, day], SYSTEM, now);
        routeDay([w, day, r.id, f.revenue, f.running, f.toll, Math.floor(r.carried ?? 0)], SYSTEM, now);
      }
      const week = sim.weekly.last;
      if (week) {
        const row = this.db.prepare(
          `INSERT INTO WEEKLY_RESULT (WORLD_ID, GAME_WEEK, COMPANY_ID, NET_WORTH_GAIN, WEEKLY_PASSENGERS, WEEKLY_PROFIT, RECORDED_GAME_DAY, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        );
        for (const r of week.rows) row.run(w, week.week, r.id, r.nw, r.pax, r.profit, day, SYSTEM, now, SYSTEM, now);
      }
      this.putFiscal(fiscal, now);
    });
  }

  /** The latest days of a company in this world, oldest first */
  company(id: number, days = 30): CompanyDay[] {
    const figures = Object.entries(COMPANY_DAY_COLUMNS).map(([column, name]) => `${column} AS ${name}`);
    return (
      this.db
        .prepare(
          `SELECT GAME_DAY AS day, ${figures.join(', ')} FROM COMPANY_DAY WHERE WORLD_ID = ? AND COMPANY_ID = ? AND DELETE_FLAG = 0
           AND COMPANY_ID NOT IN (SELECT COMPANY_ID FROM LEAVING_COMPANY) ORDER BY GAME_DAY DESC LIMIT ?`,
        )
        .all(this.world, id, days) as unknown as CompanyDay[]
    ).reverse();
  }

  /** A company's days in this world from day `from` on, oldest first: what the graphs of the management screen need (companyHistory) */
  range(id: number, from: number): CompanyHistoryRow[] {
    return (
      this.db
        .prepare(
          `SELECT GAME_DAY AS day, STOCK_PRICE AS stock, REVENUE AS revenue, COST AS cost FROM COMPANY_DAY
           WHERE WORLD_ID = ? AND COMPANY_ID = ? AND GAME_DAY >= ? AND DELETE_FLAG = 0 ORDER BY GAME_DAY LIMIT ?`,
        )
        .all(this.world, id, from, Math.max(...HISTORY_RANGES)) as unknown as CompanyHistoryRow[]
    ).map((r) => ({ ...r }));
  }

  /** How much is kept, for the operator */
  counts(): Record<string, number> {
    return Object.fromEntries(Object.entries(COUNTED).map(([name, t]) => [name, (this.db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n]));
  }

  /** Delete everything about a company (its account was deleted), in every world. Its days go in the background: there can be very many */
  forget(id: number, by = SYSTEM): void {
    try {
      transaction(this.db, () => {
        upsert(this.db, 'LEAVING_COMPANY', ['COMPANY_ID'], [])([id], by, Date.now());
        this.db.prepare('DELETE FROM WEEKLY_RESULT WHERE COMPANY_ID = ?').run(id);
        this.db.prepare('DELETE FROM FINANCIAL_REPORT WHERE COMPANY_ID = ?').run(id); // one row per game year: few
        for (const t of ['GOAL_ACHIEVEMENT', 'SCENARIO_COMPLETION']) this.db.prepare(`DELETE FROM ${t} WHERE COMPANY_ID = ?`).run(id); // a few dozen at most
      });
      this.sweep();
    } catch (e) {
      console.error(`[history] #${id} の履歴を消せませんでした:`, (e as Error).message);
    }
  }

  private timer: NodeJS.Timeout | null = null;
  private cursor: { company: number; todo: [world: number, day: number][] } | null = null;

  /** Delete in the background, a little at a time: days past HISTORY_DAYS, and the days of companies that left. Started by the daily cleanup (db/open.ts) and when a company leaves */
  sweep(): void {
    this.timer ??= setInterval(() => {
      try {
        if (this.step()) return;
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); // empty the -wal file too, so that what was deleted is really gone
      } catch (e) {
        console.error('[history] 古い履歴を消せませんでした(あとで続けます):', (e as Error).message);
      }
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    }, 200).unref();
  }

  /** Delete the oldest day when it is past its time */
  private expire(now: number): boolean {
    const old = this.db
      .prepare('SELECT WORLD_ID AS world, GAME_DAY AS day FROM RECORD_DAY WHERE RECORDED_AT < ? ORDER BY RECORDED_AT LIMIT 1')
      .get(now - HISTORY_DAYS * 86_400_000) as { world: number; day: number } | undefined;
    if (!old) return false;
    transaction(this.db, () => {
      for (const t of ['ROUTE_DAY', 'COMPANY_DAY', 'RECORD_DAY']) this.db.prepare(`DELETE FROM ${t} WHERE WORLD_ID = ? AND GAME_DAY = ?`).run(old.world, old.day);
      this.db.prepare('DELETE FROM WEEKLY_RESULT WHERE WORLD_ID = ? AND RECORDED_GAME_DAY = ?').run(old.world, old.day);
      // Routes that have no days left (a small table: one row per route)
      this.db.prepare('DELETE FROM ROUTE WHERE WORLD_ID = ? AND LAST_GAME_DAY = ?').run(old.world, old.day);
      // The towns' days and what happened up to the end of that day (the oldest day goes first, so nothing older is left)
      this.db.prepare('DELETE FROM TOWN_DAY WHERE WORLD_ID = ? AND GAME_DAY <= ?').run(old.world, old.day);
      const end = endTickOf(old.day);
      for (const t of ['TOWN_NEWS', 'MONEY_ENTRY']) this.db.prepare(`DELETE FROM ${t} WHERE WORLD_ID = ? AND GAME_TICK < ?`).run(old.world, end);
    });
    return true;
  }

  /** One small piece of deleting: a day past its time, else `days` days of a company that left. False when nothing is left to do */
  step(days = 5, now = Date.now()): boolean {
    if (this.expire(now)) return true;
    if (!this.cursor) {
      const next = this.db.prepare('SELECT COMPANY_ID AS company FROM LEAVING_COMPANY LIMIT 1').get() as { company: number } | undefined;
      if (!next) return false;
      const todo: [number, number][] = [];
      const range = this.db.prepare('SELECT WORLD_ID AS world, min(GAME_DAY) AS first, max(GAME_DAY) AS last FROM RECORD_DAY GROUP BY WORLD_ID').all() as {
        world: number;
        first: number;
        last: number;
      }[];
      for (const { world, first, last } of range) for (let d = first; d <= last; d += days) todo.push([world, d]);
      this.cursor = { company: next.company, todo };
    }
    const { company, todo } = this.cursor;
    const at = todo.pop();
    transaction(this.db, () => {
      if (at) {
        const [world, day] = at;
        const del = this.db.prepare('DELETE FROM ROUTE_DAY WHERE WORLD_ID = ? AND GAME_DAY = ? AND ROUTE_ID = ?');
        this.db.prepare('DELETE FROM COMPANY_DAY WHERE WORLD_ID = ? AND COMPANY_ID = ? AND GAME_DAY >= ? AND GAME_DAY < ?').run(world, company, day, day + days);
        const routes = this.db.prepare('SELECT ROUTE_ID AS route FROM ROUTE WHERE COMPANY_ID = ? AND WORLD_ID = ?').all(company, world) as { route: number }[];
        for (let d = day; d < day + days; d++) for (const { route } of routes) del.run(world, d, route);
        this.db
          .prepare('DELETE FROM MONEY_ENTRY WHERE COMPANY_ID = ? AND WORLD_ID = ? AND GAME_TICK >= ? AND GAME_TICK < ?')
          .run(company, world, endTickOf(day - 1), endTickOf(day + days - 1));
      } else {
        // The routes themselves go last: they say what is still to be deleted. Money entries outside the recorded days go here too
        this.db.prepare('DELETE FROM MONEY_ENTRY WHERE COMPANY_ID = ?').run(company);
        this.db.prepare('DELETE FROM ROUTE WHERE COMPANY_ID = ?').run(company);
        this.db.prepare('DELETE FROM LEAVING_COMPANY WHERE COMPANY_ID = ?').run(company);
      }
    });
    if (!at) this.cursor = null;
    return true;
  }

  /** Stop deleting in the background. The database stays open: it belongs to the server (db/open.ts) */
  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** The first tick of the next day: day `day` ends just before it (Simulation.day counts from 06:00 of the first day) */
const endTickOf = (day: number): number => (day + 1) * TICKS_PER_DAY - TICKS_PER_DAY / 4;

/**
 * The answer to `companyHistory` (protocol/history.ts): the company's own days of the last `days` game days (30, 90 or 180), oldest first.
 * Limited like fiscalHistory, and counted apart from it
 */
export function askCompany(history: HistoryDb | null, id: number, days: unknown, today: number, asked: Map<string, number>, now = Date.now()): CmdResult {
  const last = asked.get('companyHistory');
  if (last !== undefined && now - last < HISTORY_ASK_SEC * 1000) return { ok: false, msg: 'limit', data: { rows: [] } };
  asked.set('companyHistory', now);
  let rows: CompanyHistoryRow[] = [];
  if (history && HISTORY_RANGES.includes(days as never))
    try {
      rows = history.range(id, today - (days as number));
    } catch (e) {
      console.error('[history] 会社の推移を読めませんでした:', (e as Error).message);
    }
  return { ok: true, data: { rows } };
}

/**
 * The answer to `fiscalHistory` (protocol/history.ts): the company's own fiscal reports older than `before`. `asked` is the connection's own:
 * when each kind of question was last answered. One asked again within HISTORY_ASK_SEC gets 'limit' and no rows
 */
export function askFiscal(history: HistoryDb | null, id: number, before: unknown, asked: Map<string, number>, now = Date.now()): CmdResult {
  const last = asked.get('fiscalHistory');
  if (last !== undefined && now - last < HISTORY_ASK_SEC * 1000) return { ok: false, msg: 'limit', data: { rows: [] } };
  asked.set('fiscalHistory', now);
  let rows: FiscalReport[] = [];
  if (history && typeof before === 'number' && Number.isFinite(before))
    try {
      rows = history.fiscal(id, before);
    } catch (e) {
      console.error('[history] 決算を読めませんでした:', (e as Error).message);
    }
  return { ok: true, data: { rows } };
}
