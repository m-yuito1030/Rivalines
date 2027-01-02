import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Simulation, TICKS_PER_DAY } from '../src/shared/sim/simulation';
import { makeWorldMap } from '../src/shared/world/bigTerrain';
import { openDataDb } from './db/open';
import { HISTORY_DAYS, HistoryDb, LEGACY, askCompany, askFiscal } from './history';
import type { CompanyHistoryData } from '../src/shared/protocol/history';
import type { FiscalReport } from '../src/shared/sim/economy/economy';
import type { DayClose, DayFiscal, DayRouteFigures, RecordEvent } from '../src/shared/sim/records';
import { openDatabase } from './sqlite';

let dir: string;
/** The server's database of `dir`: one connection, shared like the server shares it */
let data: DatabaseSync | undefined;
const opened: HistoryDb[] = [];
const open = (): HistoryDb => {
  data ??= openDataDb(dir);
  const h = HistoryDb.open(data)!;
  opened.push(h);
  return h;
};
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'rivalines-history-'))));
afterEach(() => {
  for (const h of opened.splice(0)) h.close();
  data?.close();
  data = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const world = (): Simulation => {
  const sim = new Simulation(makeWorldMap(1024, 1), undefined, { multi: true });
  for (const id of [1, 2, 3]) sim.playerCompany(id);
  sim.setOnline([1, 2]);
  sim.transit.routes.set(7, { id: 7, name: '本線', color: 0, mode: 'rail', modelId: '', period: 1, order: [], owner: 1, carried: 12, dayRevenue: 500, dayToll: 20 } as never);
  return sim;
};
/** The summary of a day close made by hand: the online companies with their cash as it is now */
const dayClose = (sim: Simulation, day: number, routes: DayRouteFigures[] = [], fiscal: DayFiscal[] = []): DayClose => ({
  day,
  routes,
  fiscal,
  towns: [],
  companies: [...sim.online].map((id) => {
    const c = sim.players.get(id)!;
    return { id, cash: c.cash, loan: c.loan, assets: 0, netWorth: c.cash - c.loan, pax: 0, profit: 0 };
  }),
});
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
      sim.onDayClosed!(dayClose(sim, d));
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
    sim.onDayClosed!(dayClose(sim, 0));
    expect(h.company(1)).toHaveLength(1);
    expect(h.company(1)[0].cash).toBe(777);
    expect(h.counts().worlds).toBe(1);
    const db = new DatabaseSync(join(dir, 'rivalines.db'));
    // Who made the row and when stays; the change is counted
    expect({ ...db.prepare('SELECT CREATED_BY, UPDATED_BY, UPDATE_COUNT, DELETE_FLAG, CREATED_AT <= UPDATED_AT AS later FROM COMPANY_DAY WHERE COMPANY_ID = 1').get() }).toEqual({
      CREATED_BY: 0,
      UPDATED_BY: 0,
      UPDATE_COUNT: 1,
      DELETE_FLAG: 0,
      later: 1,
    });
    db.close();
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
    for (const d of [0, 1, 19, 20, 21, 57]) sim.onDayClosed!(dayClose(sim, d, [r(1, 1), r(2, 1), r(3, 2)]));
    h.forget(1);
    while (h.step());
    expect(h.counts()).toMatchObject({ routes: 1, route_day: 6 });
  });

  it('v2 の前の形の history.db も、路線の記録を保ったまま新しい形で rivalines.db に入る', () => {
    const file = join(dir, 'history.db');
    openDatabase(file, LEGACY.slice(0, 1)).close();
    const old = new DatabaseSync(file);
    old.exec(
      "INSERT INTO worlds VALUES (1, 1, 1024, 1); INSERT INTO routes VALUES (1, 7, 1, 'a', 'bus'); INSERT INTO route_day VALUES (1, 7, 3, 10, 5, 1, 99), (1, 7, 4, 11, 6, 2, 100)",
    );
    old.close();
    open();
    expect(existsSync(file)).toBe(false);
    const db = new DatabaseSync(join(dir, 'rivalines.db'));
    const rows = (sql: string) =>
      db
        .prepare(sql)
        .all()
        .map((x) => ({ ...x }));
    const cols = 'WORLD_ID, GAME_DAY, ROUTE_ID, REVENUE, RUNNING_COST, TOLL_PAID, TOTAL_PASSENGERS, UPDATE_COUNT, DELETE_FLAG';
    const kept = { WORLD_ID: 1, ROUTE_ID: 7, UPDATE_COUNT: 0, DELETE_FLAG: 0 };
    expect(rows(`SELECT ${cols} FROM ROUTE_DAY`)).toEqual([
      { ...kept, GAME_DAY: 3, REVENUE: 10, RUNNING_COST: 5, TOLL_PAID: 1, TOTAL_PASSENGERS: 99 },
      { ...kept, GAME_DAY: 4, REVENUE: 11, RUNNING_COST: 6, TOLL_PAID: 2, TOTAL_PASSENGERS: 100 },
    ]);
    // Days from before are kept for the full time, counted from the change
    expect(rows(`SELECT count(*) AS n FROM RECORD_DAY WHERE RECORDED_AT > ${Date.now() - 60_000}`)).toEqual([{ n: 2 }]);
    // Every statement that runs during the game finds its rows by an index
    for (const q of [
      'SELECT * FROM COMPANY_DAY WHERE WORLD_ID = 1 AND COMPANY_ID = 1 ORDER BY GAME_DAY DESC LIMIT 30',
      'DELETE FROM COMPANY_DAY WHERE WORLD_ID = 1 AND COMPANY_ID = 1 AND GAME_DAY >= 1 AND GAME_DAY < 6',
      'DELETE FROM WEEKLY_RESULT WHERE COMPANY_ID = 1',
      'DELETE FROM ROUTE_DAY WHERE WORLD_ID = 1 AND GAME_DAY = 1 AND ROUTE_ID = 1',
      'SELECT ROUTE_ID FROM ROUTE WHERE COMPANY_ID = 1 AND WORLD_ID = 1',
      'SELECT WORLD_ID, GAME_DAY FROM RECORD_DAY WHERE RECORDED_AT < 1 ORDER BY RECORDED_AT LIMIT 1',
      'DELETE FROM WEEKLY_RESULT WHERE WORLD_ID = 1 AND RECORDED_GAME_DAY = 1',
      ...['ROUTE_DAY', 'COMPANY_DAY', 'RECORD_DAY'].map((t) => `DELETE FROM ${t} WHERE WORLD_ID = 1 AND GAME_DAY = 1`),
      'SELECT GAME_DAY, STOCK_PRICE FROM COMPANY_DAY WHERE WORLD_ID = 1 AND COMPANY_ID = 1 AND GAME_DAY >= 20 ORDER BY GAME_DAY LIMIT 180',
      'DELETE FROM TOWN_DAY WHERE WORLD_ID = 1 AND GAME_DAY <= 1',
      ...['TOWN_NEWS', 'MONEY_ENTRY'].map((t) => `DELETE FROM ${t} WHERE WORLD_ID = 1 AND GAME_TICK < 100`),
      'DELETE FROM MONEY_ENTRY WHERE COMPANY_ID = 1 AND WORLD_ID = 1 AND GAME_TICK >= 1 AND GAME_TICK < 100',
      ...['MONEY_ENTRY', 'GOAL_ACHIEVEMENT', 'SCENARIO_COMPLETION'].map((t) => `DELETE FROM ${t} WHERE COMPANY_ID = 1`),
    ]) {
      const plan = db
        .prepare(`EXPLAIN QUERY PLAN ${q}`)
        .all()
        .map((x) => String(x.detail));
      expect(
        plan.filter((d) => /^SCAN /.test(d)),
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
      sim.onDayClosed!(dayClose(sim, d, routes.map(route)));
    };
    close(1, 1, [1, 2]); // route 2 is gone after this day
    clock.mockReturnValue(now + 86_400_000);
    close(2, 2, [1]);
    const end = now + HISTORY_DAYS * 86_400_000;
    while (h.step(5, end));
    expect(h.counts()).toMatchObject({ company_day: 4, route_day: 3, routes: 2, weekly: 2 });
    while (h.step(5, end + 1));
    expect(h.counts()).toMatchObject({ company_day: 2, route_day: 1, routes: 1, weekly: 1 });
    expect(h.company(1).map((r) => r.day)).toEqual([2]);
    clock.mockRestore();
  });

  it('古い history.db が壊れていても、例外にせず、それを .broken にして空の記録で続ける', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    writeFileSync(join(dir, 'history.db'), 'this is not a database, only some text that is long enough to be read');
    expect(open().counts()).toMatchObject({ worlds: 0, company_day: 0 });
    expect(existsSync(join(dir, 'history.db.broken'))).toBe(true);
    expect(HistoryDb.open(null)).toBeNull();
    err.mockRestore();
  });
});

describe('PT-A-25: 決算の記録と古い決算の問い合わせ', () => {
  const report = (period: number) =>
    ({
      period,
      from: `${period}年4月`,
      to: `${period + 1}年3月`,
      revenue: period * 10,
      running: 1,
      upkeep: 2,
      depreciation: 3,
      opProfit: 4,
      interest: 5,
      special: 6,
      preTax: 7,
      tax: 8,
      netIncome: 9,
      dividend: 10,
      cash: 11,
      assets: 12,
      infra: 13,
      loan: 14,
      netWorth: 15,
      stock: 16,
    }) as FiscalReport;

  it('セーブの10期分を1度だけ入れ、決算のある日に1行増える。11期目より古い期が読め、10秒以内の2回目は limit', () => {
    const sim = world();
    sim.players.get(1)!.reports = Array.from({ length: 10 }, (_, i) => report(i + 3));
    const h = open();
    h.attach(sim, true);
    const count = () => (data!.prepare('SELECT count(*) AS n FROM FINANCIAL_REPORT').get() as { n: number }).n;
    expect(count()).toBe(10);
    // periods 1 and 2 only in the database (older than what world.sav keeps)
    for (const p of [1, 2]) {
      sim.onDayClosed!(dayClose(sim, p, [], [{ companyId: 1, report: report(p) }]));
    }
    expect(count()).toBe(12);
    h.attach(sim, false); // a restart: nothing is put in twice
    expect(count()).toBe(12);
    const asked = new Map<string, number>();
    const T = 1_000_000;
    const first = askFiscal(h, 1, 3, asked, T);
    expect(first).toEqual({ ok: true, data: { rows: [report(2), report(1)] } });
    expect(askFiscal(h, 1, 3, asked, T + 9_999)).toEqual({ ok: false, msg: 'limit', data: { rows: [] } });
    expect(askFiscal(h, 2, 100, asked, T + 10_000)).toEqual({ ok: true, data: { rows: [] } }); // another company's are not given
    expect((askFiscal(h, 1, 100, new Map(), T).data as { rows: FiscalReport[] }).rows.map((r) => r.period)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect(askFiscal(null, 1, 3, new Map(), T)).toEqual({ ok: true, data: { rows: [] } });
    h.forget(1);
    expect(count()).toBe(0);
  });
});

describe('A4: 記録のテーブルと1日の締め', () => {
  const q = (sql: string) =>
    data!
      .prepare(sql)
      .all()
      .map((x) => ({ ...x }));
  const n = (t: string) => (data!.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
  const events = (companyId: number, tick: number): RecordEvent[] => [
    { kind: 'money', companyId, tick, entryKind: 'gift_out', amount: 5000, counterpartId: 9, note: 'お祝い' },
    { kind: 'goal', companyId, goalId: 3, day: 4 },
    { kind: 'scenario', companyId, scenarioId: 2, day: 4 },
    { kind: 'townNews', newsId: 100 + companyId, tick, townId: 7, x: 10, y: 11, newsKind: 'tierUp', args: { to: 3 } },
  ];

  it('PT-A-26: records.enabled が true のとき、4種の出来事がまとめ書きで各テーブルに入る。false なら何も残らない', () => {
    const sim = world();
    const h = open();
    h.attach(sim, true);
    for (const e of events(1, 50)) sim.records.push(e);
    expect(sim.records.size).toBe(0); // off: nothing is kept
    sim.records.enabled = true;
    for (const e of events(1, 50)) sim.records.push(e);
    sim.playerCompany(2).detail('hire', -300);
    h.writeRecords(sim.records.drain(), 1234);
    const w = h.worldId;
    expect(q('SELECT WORLD_ID, COMPANY_ID, GAME_TICK, ENTRY_KIND, AMOUNT, COUNTERPART_ID, NOTE_TEXT, CREATED_AT FROM MONEY_ENTRY ORDER BY ENTRY_ID')).toEqual([
      { WORLD_ID: w, COMPANY_ID: 1, GAME_TICK: 50, ENTRY_KIND: 'gift_out', AMOUNT: 5000, COUNTERPART_ID: 9, NOTE_TEXT: 'お祝い', CREATED_AT: 1234 },
      { WORLD_ID: w, COMPANY_ID: 2, GAME_TICK: sim.tick, ENTRY_KIND: 'hire', AMOUNT: -300, COUNTERPART_ID: null, NOTE_TEXT: null, CREATED_AT: 1234 },
    ]);
    expect(q('SELECT WORLD_ID, COMPANY_ID, GOAL_ID, ACHIEVED_AT, GAME_DAY FROM GOAL_ACHIEVEMENT')).toEqual([
      { WORLD_ID: w, COMPANY_ID: 1, GOAL_ID: 3, ACHIEVED_AT: 1234, GAME_DAY: 4 },
    ]);
    expect(q('SELECT COMPANY_ID, SCENARIO_ID, COMPLETED_AT, GAME_DAY FROM SCENARIO_COMPLETION')).toEqual([{ COMPANY_ID: 1, SCENARIO_ID: 2, COMPLETED_AT: 1234, GAME_DAY: 4 }]);
    expect(q('SELECT NEWS_ID, GAME_TICK, TOWN_ID, TILE_X, TILE_Y, NEWS_KIND, NEWS_ARGS FROM TOWN_NEWS')).toEqual([
      { NEWS_ID: 101, GAME_TICK: 50, TOWN_ID: 7, TILE_X: 10, TILE_Y: 11, NEWS_KIND: 'tierUp', NEWS_ARGS: '{"to":3}' },
    ]);
    // The same goal written again (a restart from an older save) is not doubled
    h.writeRecords(events(1, 50).slice(1));
    expect([n('GOAL_ACHIEVEMENT'), n('SCENARIO_COMPLETION'), n('TOWN_NEWS')]).toEqual([1, 1, 1]);
  });

  it('PT-A-27: COMPANY_DAY の現金・借入・純資産・乗客は DayClose.companies の値。街の行は TOWN_DAY に入る', () => {
    const sim = world();
    const h = open();
    let seen: DayClose | undefined;
    sim.onDayClosed = (c) => void (seen = c); // a receiver set before the records is still called
    h.attach(sim, true);
    h.attach(sim, false); // attaching again does not record twice
    closeDay(sim);
    const f = seen!.companies.find((c) => c.id === 1)!;
    expect(h.company(1)[0]).toMatchObject({ cash: f.cash, loan: f.loan, net_worth: f.netWorth, passengers: f.pax });
    expect(q('SELECT UPDATE_COUNT FROM COMPANY_DAY WHERE COMPANY_ID = 1')).toEqual([{ UPDATE_COUNT: 0 }]);
    sim.onDayClosed!({ ...dayClose(sim, 1), towns: [{ townId: 4, pop: 1200, tier: 2 }] });
    expect(q('SELECT WORLD_ID, TOWN_ID, GAME_DAY, POPULATION, TOWN_TIER FROM TOWN_DAY WHERE TOWN_ID = 4')).toEqual([
      { WORLD_ID: h.worldId, TOWN_ID: 4, GAME_DAY: 1, POPULATION: 1200, TOWN_TIER: 2 },
    ]);
  });

  it('PT-A-29: アカウントを消すと、目標・シナリオ・明細・決算の行も消え、ほかの会社の行は残る', () => {
    const sim = world();
    const h = open();
    h.attach(sim, true);
    h.writeRecords([...events(1, 50), ...events(2, 60)]);
    sim.onDayClosed!(dayClose(sim, 0, [], [{ companyId: 1, report: { period: 1 } as FiscalReport }]));
    h.forget(1);
    while (h.step());
    for (const t of ['GOAL_ACHIEVEMENT', 'SCENARIO_COMPLETION', 'MONEY_ENTRY', 'FINANCIAL_REPORT'])
      expect(q(`SELECT COMPANY_ID FROM ${t}`), t).toEqual(t === 'FINANCIAL_REPORT' ? [] : [{ COMPANY_ID: 2 }]);
  });

  it(`${HISTORY_DAYS}日を過ぎた日の街の行・ニュース・明細が消え、あとの日の物は残る`, () => {
    const now = 1_800_000_000_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const sim = world();
    const h = open();
    h.attach(sim, true);
    const town = [{ townId: 1, pop: 1, tier: 0 }];
    sim.onDayClosed!({ ...dayClose(sim, 3), towns: town });
    h.writeRecords(events(1, 3 * TICKS_PER_DAY)); // day 3
    clock.mockReturnValue(now + 86_400_000);
    sim.onDayClosed!({ ...dayClose(sim, 4), towns: town });
    h.writeRecords([{ kind: 'money', companyId: 1, tick: 4 * TICKS_PER_DAY, entryKind: 'hire', amount: 1 }]); // day 4
    while (h.step(5, now + HISTORY_DAYS * 86_400_000 + 1));
    expect(q('SELECT GAME_DAY FROM TOWN_DAY')).toEqual([{ GAME_DAY: 4 }]);
    expect([n('TOWN_NEWS'), n('MONEY_ENTRY')]).toEqual([0, 1]);
    expect([n('GOAL_ACHIEVEMENT'), n('SCENARIO_COMPLETION')]).toEqual([1, 1]); // kept while the account is
    clock.mockRestore();
  });

  it('PT-A-30: companyHistory は 30・90・180 日の範囲の自社の行を返す。10秒以内の2回目は limit、fiscalHistory は別に数える', () => {
    const sim = world();
    const h = open();
    h.attach(sim, true);
    for (let d = 0; d < 200; d++) {
      for (const id of [1, 2]) sim.players.get(id)!.history.push({ day: d, revenue: d, cost: 1 });
      sim.onDayClosed!(dayClose(sim, d));
    }
    const rows = (r: ReturnType<typeof askCompany>) => (r.data as CompanyHistoryData).rows;
    const T = 1_000_000;
    for (const days of [30, 90, 180]) {
      const r = askCompany(h, 1, days, 200, new Map(), T);
      expect(r.ok).toBe(true);
      expect(rows(r).map((x) => x.day)).toEqual(Array.from({ length: days }, (_, i) => 200 - days + i));
      expect(rows(r)[0]).toEqual({ day: 200 - days, stock: sim.players.get(1)!.stock, revenue: 200 - days, cost: 1 });
    }
    expect(rows(askCompany(h, 3, 30, 200, new Map(), T))).toEqual([]); // offline company: no days, and never another's
    expect(rows(askCompany(h, 1, 365, 200, new Map(), T))).toEqual([]); // only the three ranges
    const asked = new Map<string, number>();
    expect(askCompany(h, 1, 30, 200, asked, T).ok).toBe(true);
    expect(askCompany(h, 1, 90, 200, asked, T + 9_999)).toEqual({ ok: false, msg: 'limit', data: { rows: [] } });
    expect(askFiscal(h, 1, 3, asked, T + 9_999).ok).toBe(true);
    expect(askCompany(h, 1, 90, 200, asked, T + 10_000).ok).toBe(true);
    expect(askCompany(null, 1, 30, 200, new Map(), T)).toEqual({ ok: true, data: { rows: [] } });
  });
});
