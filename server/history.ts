/**
 * Long-term records, kept in SQLite (<data>/history.db). The world itself stays in world.sav, which only holds the last 30-60 days of figures.
 *
 * Written once per game day, when the day closes: a row for each company that was online, a row for each of its routes, and the weekly results.
 * Only game figures, route names and account IDs are kept (no account names, addresses or chat). A company's rows go away with its account.
 * Every row belongs to a world (`worlds`), so starting a new world never mixes or erases older records.
 * A failure here must never stop the game: it is logged, and the day is skipped.
 */
import type { DatabaseSync } from 'node:sqlite';
import { playerMetrics } from '../src/shared/sim/economy/weekly';
import type { DayRouteFigures, Simulation } from '../src/shared/sim/simulation';
import { openDatabase, transaction } from './sqlite';

/** Schema steps, applied in order. Never edit one that was released: add another */
export const MIGRATIONS = [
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
  // `leaving`: companies whose route days are still being deleted, a few days at a time (see step)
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
];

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

export class HistoryDb {
  private world = 0;
  private constructor(private readonly db: DatabaseSync) {}

  /** Open (and create or upgrade) the database. Null when it cannot be used: the game then runs without long-term records */
  static open(file: string): HistoryDb | null {
    try {
      return new HistoryDb(openDatabase(file, MIGRATIONS, true));
    } catch (e) {
      console.error('[history] DBを開けません。履歴なしで続けます:', (e as Error).message);
      return null;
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
    transaction(this.db, () => {
      this.db.prepare('INSERT OR REPLACE INTO days VALUES (?, ?, ?)').run(w, day, Date.now());
      const company = this.db.prepare('INSERT OR REPLACE INTO company_day VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const id of sim.online) {
        const c = sim.players.get(id);
        const d = c?.history.at(-1);
        if (!c || d?.day !== day) continue;
        const m = playerMetrics(sim, id);
        company.run(w, id, day, d.revenue, d.cost, c.cash, c.loan, m.nw, c.stock, c.marketCap, c.credit, sim.ratingOf(id).score, m.pax, rank.get(id) ?? 0, order.length);
      }
      const route = this.db.prepare('INSERT OR REPLACE INTO routes VALUES (?, ?, ?, ?, ?, ?)');
      const routeDay = this.db.prepare('INSERT OR REPLACE INTO route_day VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const f of routes) {
        const r = f.route;
        if (!r.owner || !sim.online.has(r.owner)) continue;
        route.run(w, r.id, r.owner, r.name, r.mode, day);
        routeDay.run(w, day, r.id, f.revenue, f.running, f.toll, Math.floor(r.carried ?? 0));
      }
      const week = sim.weekly.last;
      if (week) {
        const row = this.db.prepare('INSERT OR IGNORE INTO weekly VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const r of week.rows) row.run(w, week.week, r.id, r.nw, r.pax, r.profit, day);
      }
    });
    this.sweep();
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

  /** Delete everything about a company (its account was deleted), in every world. The days of its routes go in the background: there can be very many */
  forget(id: number): void {
    try {
      transaction(this.db, () => {
        this.db.prepare('INSERT OR IGNORE INTO leaving VALUES (?)').run(id);
        // Naming the worlds lets the primary key (world, company, day) find the rows
        this.db.prepare('DELETE FROM company_day WHERE world IN (SELECT id FROM worlds) AND company = ?').run(id);
        this.db.prepare('DELETE FROM weekly WHERE company = ?').run(id);
      });
      this.sweep();
    } catch (e) {
      console.error(`[history] #${id} の履歴を消せませんでした:`, (e as Error).message);
    }
  }

  private timer: NodeJS.Timeout | null = null;
  private cursor: { company: number; todo: [world: number, day: number][] } | null = null;

  /** Delete in the background, a little at a time: days past HISTORY_DAYS, and the route days of companies that left. Runs at start and after each day */
  sweep(): void {
    this.timer ??= setInterval(() => {
      try {
        if (this.step()) return;
      } catch (e) {
        console.error('[history] 古い履歴を消せませんでした(あとで続けます):', (e as Error).message);
      }
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    }, 200).unref();
  }

  /** Delete the oldest day when it is past its time */
  private expire(now: number): boolean {
    const old = this.db.prepare('SELECT world, day FROM days WHERE at < ? ORDER BY at LIMIT 1').get(now - HISTORY_DAYS * 86_400_000) as { world: number; day: number } | undefined;
    if (!old) return false;
    transaction(this.db, () => {
      for (const t of ['route_day', 'company_day', 'weekly', 'days']) this.db.prepare(`DELETE FROM ${t} WHERE world = ? AND day = ?`).run(old.world, old.day);
      // Routes that have no days left (a small table: one row per route)
      this.db.prepare('DELETE FROM routes WHERE world = ? AND last_day = ?').run(old.world, old.day);
    });
    return true;
  }

  /** One small piece of deleting: a day past its time, else `days` days of routes of a company that left. False when nothing is left to do */
  step(days = 20, now = Date.now()): boolean {
    if (this.expire(now)) return true;
    if (!this.cursor) {
      const next = this.db.prepare('SELECT company FROM leaving LIMIT 1').get() as { company: number } | undefined;
      if (!next) return false;
      const todo: [number, number][] = [];
      for (const { world } of this.db.prepare('SELECT DISTINCT world FROM routes WHERE company = ?').all(next.company) as { world: number }[]) {
        const last = this.db.prepare('SELECT max(day) AS d FROM route_day WHERE world = ?').get(world) as { d: number | null };
        const first = this.db.prepare('SELECT min(day) AS d FROM route_day WHERE world = ?').get(world) as { d: number | null };
        if (last.d !== null && first.d !== null) for (let d = first.d; d <= last.d; d += days) todo.push([world, d]);
      }
      this.cursor = { company: next.company, todo };
    }
    const { company, todo } = this.cursor;
    const at = todo.pop();
    transaction(this.db, () => {
      if (at) {
        const [world, day] = at;
        const del = this.db.prepare('DELETE FROM route_day WHERE world = ? AND day = ? AND route = ?');
        const routes = this.db.prepare('SELECT route FROM routes WHERE company = ? AND world = ?').all(company, world) as { route: number }[];
        for (let d = day; d < day + days; d++) for (const { route } of routes) del.run(world, d, route);
      } else {
        // The routes themselves go last: they say what is still to be deleted
        this.db.prepare('DELETE FROM routes WHERE company = ?').run(company);
        this.db.prepare('DELETE FROM leaving WHERE company = ?').run(company);
      }
    });
    if (!at) this.cursor = null;
    return true;
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.db.close();
  }
}
