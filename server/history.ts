/**
 * Long-term records, kept in SQLite (<data>/history.db). The world itself stays in world.sav, which only holds the last 30-60 days of figures.
 *
 * Written once per game day, when the day closes: a row for each company that was online, a row for each of its routes, and the weekly results.
 * Only game figures, route names and account IDs are kept (no account names, addresses or chat). A company's rows go away with its account.
 * Every row belongs to a world (`worlds`), so starting a new world never mixes or erases older records.
 * A failure here must never stop the game: it is logged, and the day is skipped.
 */
import { DatabaseSync } from 'node:sqlite';
import { playerMetrics } from '../src/shared/sim/economy/weekly';
import type { DayRouteFigures, Simulation } from '../src/shared/sim/simulation';

/** Schema steps, applied in order. Never edit one that was released: add another */
const MIGRATIONS = [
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
];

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

export class HistoryDb {
  private world = 0;
  private constructor(private readonly db: DatabaseSync) {}

  /** Open (and create or upgrade) the database. Null when it cannot be used: the game then runs without long-term records */
  static open(file: string): HistoryDb | null {
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(file);
      // A single file at rest (no -wal beside it), so the nightly copy of the data folder is enough as a backup
      db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 1000;');
      const h = new HistoryDb(db);
      h.migrate();
      return h;
    } catch (e) {
      console.error('[history] DBを開けません。履歴なしで続けます:', (e as Error).message);
      db?.close();
      return null;
    }
  }

  private migrate(): void {
    const { user_version: at } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (at > MIGRATIONS.length) throw new Error(`このDBは新しい版のものです(${at})`);
    for (let v = at; v < MIGRATIONS.length; v++) this.transaction(() => this.db.exec(`${MIGRATIONS[v]} PRAGMA user_version = ${v + 1};`));
  }

  private transaction(fn: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Record into the world that is running now. `fresh` = it was just created (not resumed from a save) */
  attach(sim: Simulation, fresh: boolean): void {
    const { seed, size } = sim.map;
    const last = this.db.prepare('SELECT id, seed, size FROM worlds ORDER BY id DESC LIMIT 1').get() as { id: number; seed: number; size: number } | undefined;
    if (!last || fresh || last.seed !== seed || last.size !== size)
      this.world = Number(this.db.prepare('INSERT INTO worlds (seed, size, started_at) VALUES (?, ?, ?)').run(seed, size, Date.now()).lastInsertRowid);
    else this.world = last.id;
    sim.onDayClosed = (day, routes) => {
      try {
        this.record(sim, day, routes);
      } catch (e) {
        console.error(`[history] ${day}日目を記録できませんでした:`, (e as Error).message);
      }
    };
  }

  /** One closed day. After a restart from an older save the same day may close again: the later figures replace the earlier ones */
  private record(sim: Simulation, day: number, routes: DayRouteFigures[]): void {
    const w = this.world;
    const order = [...sim.players].sort((a, b) => b[1].marketCap - a[1].marketCap).map(([id]) => id);
    const rank = new Map(order.map((id, i) => [id, i + 1]));
    this.transaction(() => {
      const company = this.db.prepare('INSERT OR REPLACE INTO company_day VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const id of sim.online) {
        const c = sim.players.get(id);
        const d = c?.history.at(-1);
        if (!c || d?.day !== day) continue;
        const m = playerMetrics(sim, id);
        company.run(w, id, day, d.revenue, d.cost, c.cash, c.loan, m.nw, c.stock, c.marketCap, c.credit, sim.ratingOf(id).score, m.pax, rank.get(id) ?? 0, order.length);
      }
      const route = this.db.prepare('INSERT OR REPLACE INTO routes VALUES (?, ?, ?, ?, ?)');
      const routeDay = this.db.prepare('INSERT OR REPLACE INTO route_day VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const f of routes) {
        const r = f.route;
        if (!r.owner || !sim.online.has(r.owner)) continue;
        route.run(w, r.id, r.owner, r.name, r.mode);
        routeDay.run(w, r.id, day, f.revenue, f.running, f.toll, Math.floor(r.carried ?? 0));
      }
      const week = sim.weekly.last;
      if (week) {
        const row = this.db.prepare('INSERT OR IGNORE INTO weekly VALUES (?, ?, ?, ?, ?, ?)');
        for (const r of week.rows) row.run(w, week.week, r.id, r.nw, r.pax, r.profit);
      }
    });
  }

  /** The latest days of a company in this world, oldest first */
  company(id: number, days = 30): CompanyDay[] {
    return (this.db.prepare('SELECT * FROM company_day WHERE world = ? AND company = ? ORDER BY day DESC LIMIT ?').all(this.world, id, days) as unknown as CompanyDay[]).reverse();
  }

  /** How much is kept, for the operator */
  counts(): Record<string, number> {
    return Object.fromEntries(
      ['worlds', 'company_day', 'routes', 'route_day', 'weekly'].map((t) => [t, (this.db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n]),
    );
  }

  /** Delete everything about a company (its account was deleted), in every world */
  forget(id: number): void {
    try {
      this.transaction(() => {
        this.db.prepare('DELETE FROM route_day WHERE (world, route) IN (SELECT world, route FROM routes WHERE company = ?)').run(id);
        for (const t of ['routes', 'company_day', 'weekly']) this.db.prepare(`DELETE FROM ${t} WHERE company = ?`).run(id);
      });
    } catch (e) {
      console.error(`[history] #${id} の履歴を消せませんでした:`, (e as Error).message);
    }
  }

  close(): void {
    this.db.close();
  }
}
