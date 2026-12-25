import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Simulation, TICKS_PER_DAY } from '../src/shared/sim/simulation';
import { makeWorldMap } from '../src/shared/world/bigTerrain';
import { HISTORY_DAYS, HistoryDb, MIGRATIONS } from './history';
import { openDatabase } from './sqlite';

let dir: string;
const opened: HistoryDb[] = [];
const open = (): HistoryDb => {
  const h = HistoryDb.open(join(dir, 'history.db'))!;
  opened.push(h);
  return h;
};
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'rivalines-history-'))));
afterEach(() => {
  for (const h of opened.splice(0)) h.close();
  rmSync(dir, { recursive: true, force: true });
});

const world = (): Simulation => {
  const sim = new Simulation(makeWorldMap(1024, 1), undefined, { multi: true });
  for (const id of [1, 2, 3]) sim.playerCompany(id);
  sim.setOnline([1, 2]);
  sim.transit.routes.set(7, { id: 7, name: '本線', color: 0, mode: 'rail', modelId: '', period: 1, order: [], owner: 1, carried: 12, dayRevenue: 500, dayToll: 20 } as never);
  return sim;
};
/** Run up to the next day close */
const closeDay = (sim: Simulation): void => {
  const day = sim.day;
  for (let i = 0; i <= TICKS_PER_DAY && sim.day === day; i++) sim.step();
};

describe('長期の記録', () => {
  it('日の締めで、接続中の会社と路線を記録し、30日を過ぎても残る', () => {
    const sim = world();
    const h = open();
    h.attach(sim, true);
    closeDay(sim);
    const rows = h.company(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ day: 0, passengers: 12, companies: 3 });
    expect(rows[0].revenue).toBe(sim.players.get(1)!.history[0].revenue);
    expect(h.company(3)).toHaveLength(0); // offline: frozen
    expect(h.counts()).toMatchObject({ company_day: 2, routes: 1, route_day: 1 });
    // Same path without simulating 40 days: the close is called with later days
    for (let d = 1; d <= 40; d++) {
      for (const id of [1, 2]) {
        const c = sim.players.get(id)!;
        c.history.push({ day: d, revenue: d, cost: 0 });
        if (c.history.length > 30) c.history.shift();
      }
      sim.onDayClosed!(d, []);
    }
    expect(h.company(1, 100)).toHaveLength(41);
    expect(h.company(1, 5).map((r) => r.day)).toEqual([36, 37, 38, 39, 40]);
  });

  it('同じ日をやり直しても二重にならない。開き直しても続きに書く', () => {
    const sim = world();
    open().attach(sim, true);
    closeDay(sim);
    opened.pop()!.close();
    const h = open();
    h.attach(sim, false);
    sim.players.get(1)!.cash = 777;
    sim.onDayClosed!(0, []);
    expect(h.company(1)).toHaveLength(1);
    expect(h.company(1)[0].cash).toBe(777);
    expect(h.counts().worlds).toBe(1);
  });

  it('新しいワールドを始めても、前の記録は消えず、混ざらない', () => {
    const h = open();
    const old = world();
    h.attach(old, true);
    closeDay(old);
    h.attach(world(), true);
    expect(h.company(1)).toHaveLength(0);
    expect(h.counts()).toMatchObject({ worlds: 2, company_day: 2 });
  });

  it('退会した会社の記録だけを消す', () => {
    const sim = world();
    const h = open();
    h.attach(sim, true);
    closeDay(sim);
    h.forget(1);
    expect(h.company(1)).toHaveLength(0);
    expect(h.company(2)).toHaveLength(1);
    // The route days go in the background, and go on after a restart
    opened.pop()!.close();
    const again = open();
    while (again.step());
    expect(again.counts()).toMatchObject({ routes: 0, route_day: 0, company_day: 1 });
  });

  it('路線の多い会社の退会: ほかの会社の路線は残り、離れた日の記録も残らず消える', () => {
    const h = open();
    const sim = world();
    h.attach(sim, true);
    const r = (id: number, owner: number) => ({ route: { id, name: 'r', mode: 'bus', owner, carried: 1 }, revenue: 1, running: 1, toll: 0 }) as never;
    for (const d of [0, 1, 19, 20, 21, 57]) sim.onDayClosed!(d, [r(1, 1), r(2, 1), r(3, 2)]);
    h.forget(1);
    while (h.step());
    expect(h.counts()).toMatchObject({ routes: 1, route_day: 6 });
  });

  it('前の形のDBを開くと、路線の記録を保ったまま新しい形に変わる', () => {
    const file = join(dir, 'history.db');
    openDatabase(file, MIGRATIONS.slice(0, 1)).close();
    const old = new DatabaseSync(file);
    old.exec(
      "INSERT INTO worlds VALUES (1, 1, 1024, 1); INSERT INTO routes VALUES (1, 7, 1, 'a', 'bus'); INSERT INTO route_day VALUES (1, 7, 3, 10, 5, 1, 99), (1, 7, 4, 11, 6, 2, 100)",
    );
    old.close();
    open();
    const db = new DatabaseSync(file);
    expect(
      db
        .prepare('SELECT * FROM route_day')
        .all()
        .map((x) => ({ ...x })),
    ).toEqual([
      { world: 1, day: 3, route: 7, revenue: 10, running: 5, toll: 1, passengers: 99 },
      { world: 1, day: 4, route: 7, revenue: 11, running: 6, toll: 2, passengers: 100 },
    ]);
    // Days from before are kept for the full time, counted from the change
    expect(db.prepare('SELECT count(*) AS n FROM days WHERE at > ?').get(Date.now() - 60_000)!.n).toBe(2);
    // Every statement that runs during the game finds its rows by an index
    for (const q of [
      'SELECT * FROM company_day WHERE world = 1 AND company = 1 ORDER BY day DESC LIMIT 30',
      'DELETE FROM company_day WHERE world IN (SELECT id FROM worlds) AND company = 1',
      'DELETE FROM weekly WHERE company = 1',
      'DELETE FROM route_day WHERE world = 1 AND day = 1 AND route = 1',
      'SELECT route FROM routes WHERE company = 1 AND world = 1',
      'SELECT world, day FROM days WHERE at < 1 ORDER BY at LIMIT 1',
      ...['route_day', 'company_day', 'weekly', 'days'].map((t) => `DELETE FROM ${t} WHERE world = 1 AND day = 1`),
    ]) {
      const plan = db
        .prepare(`EXPLAIN QUERY PLAN ${q}`)
        .all()
        .map((x) => String(x.detail));
      expect(
        plan.filter((d) => /^SCAN (?!worlds)/.test(d)),
        q,
      ).toEqual([]);
    }
    db.close();
  });

  it(`${HISTORY_DAYS}日を過ぎた記録は、会社・路線・週の順位とも消え、新しい記録は残る`, () => {
    const now = 1_800_000_000_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const h = open();
    const sim = world();
    h.attach(sim, true);
    const route = (id: number) => ({ route: { id, name: 'r', mode: 'bus', owner: 1, carried: 1 }, revenue: 1, running: 1, toll: 0 }) as never;
    const close = (d: number, week: number, routes: number[]) => {
      for (const id of [1, 2]) sim.players.get(id)!.history.push({ day: d, revenue: d, cost: 0 });
      sim.weekly.last = { week, rows: [{ id: 1, nw: 1, pax: 1, profit: 1 }] } as never;
      sim.onDayClosed!(d, routes.map(route));
    };
    close(1, 1, [1, 2]); // route 2 is gone after this day
    clock.mockReturnValue(now + 86_400_000);
    close(2, 2, [1]);
    const end = now + HISTORY_DAYS * 86_400_000;
    while (h.step(20, end));
    expect(h.counts()).toMatchObject({ company_day: 4, route_day: 3, routes: 2, weekly: 2 });
    while (h.step(20, end + 1));
    expect(h.counts()).toMatchObject({ company_day: 2, route_day: 1, routes: 1, weekly: 1 });
    expect(h.company(1).map((r) => r.day)).toEqual([2]);
    clock.mockRestore();
  });

  it('DBが壊れていても、例外にせず履歴なしで続ける', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    writeFileSync(join(dir, 'history.db'), 'this is not a database, only some text that is long enough to be read');
    expect(HistoryDb.open(join(dir, 'history.db'))).toBeNull();
    err.mockRestore();
  });
});
