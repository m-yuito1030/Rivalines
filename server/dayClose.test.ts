import { describe, expect, it } from 'vitest';
import { generateTerrain } from '../src/shared/world/terrain';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation, TICKS_PER_DAY } from '../src/shared/sim/simulation';
import { type Metrics, playerMetrics } from '../src/shared/sim/economy/weekly';
import type { DayClose } from '../src/shared/sim/records';
import type { Route } from '../src/shared/sim/network/types';

const map = () => new GameMap(256, 7, generateTerrain({ size: 256, seed: 7 }));

/**
 * A small multiplayer world with three online companies (one with an ID that is a multiple of 125) and one offline.
 * Company 1 owns a facility and a route with fares, company 2 owns an acquired rival, 125 has a loan
 */
function world(): Simulation {
  const sim = new Simulation(map(), undefined, { multi: true, industry: true });
  for (const id of [1, 2, 125, 9]) sim.playerCompany(id);
  sim.setOnline([1, 2, 125]);
  const f = sim.map.facilities.find((x) => x.owner === 'city');
  if (f) {
    f.owner = 'player';
    f.playerId = 1;
  }
  sim.rivals[0].acquired = true;
  sim.rivals[0].acquiredBy = 2;
  sim.players.get(125)!.loan = 5_000_000;
  sim.transit.routes.set(900, { id: 900, owner: 1, orders: [], name: 'r', mode: 'road' } as unknown as Route);
  return sim;
}

const steps = (sim: Simulation, n: number) => {
  for (let i = 0; i < n; i++) {
    if (i % 500 === 0) sim.transit.onFare!('road', 1000 + (sim.tick % 7) * 100, 900, undefined);
    sim.step();
  }
};
/** Jump to just before the close of `day` and run through it */
const closeOf = (sim: Simulation, day: number) => {
  sim.tick = (day + 1) * TICKS_PER_DAY - TICKS_PER_DAY / 4 - 600;
  steps(sim, 1200);
};

/** Record the steps and the summaries of the day closes */
function watch(sim: Simulation) {
  const trace: number[] = [];
  const closes: DayClose[] = [];
  const checked = new Map<number, Map<number, Metrics>>();
  sim.onCloseStep = (n) => {
    trace.push(n);
    // At step 11, what the calculation before A0 gives (playerMetrics), to compare with the step's own figures
    if (n === 11 && sim.multi) checked.set(sim.day - 1, new Map([...sim.online].map((id) => [id, playerMetrics(sim, id)])));
  };
  sim.onDayClose = (c) => closes.push(c);
  return { trace, closes, checked };
}

const ALL = Array.from({ length: 15 }, (_, i) => i + 1);

describe('1日の締めの15段(A0)', () => {
  it('PT-A-33: 1〜15番が、この順に1回ずつ呼ばれる。10分ごとの区切り(1番)は会社ごとの締め(3番)より先', () => {
    const sim = world();
    const { trace, closes } = watch(sim);
    steps(sim, 2 * TICKS_PER_DAY);
    expect(closes.map((c) => c.day)).toEqual([0, 1]);
    expect(trace).toEqual([...ALL, ...ALL]);
    // Company 125 (a multiple of 125, whose 10-minute mark falls on the close) is closed like the others
    expect(closes[0].companies.map((c) => c.id).sort((a, b) => a - b)).toEqual([1, 2, 125]);
  });

  it('PT-A-33: 1人用のゲームでも同じ順番で、会社は ID 0 の1社', () => {
    const sim = new Simulation(map());
    const { trace, closes } = watch(sim);
    for (let i = 0; i < TICKS_PER_DAY; i++) sim.step();
    expect(trace).toEqual(ALL);
    expect(closes).toHaveLength(1);
    expect(closes[0].companies.map((c) => c.id)).toEqual([0]);
    expect(closes[0].companies[0].cash).toBe(sim.company.cash);
  });

  it('PT-A-33: 11番の値は今の計算と同じで、週間ランキングと DayClose.companies が同じ値を使う', () => {
    const sim = world();
    const { closes, checked } = watch(sim);
    closeOf(sim, 6); // the end of the first week
    const close = closes.find((c) => c.day === 6)!;
    const before = checked.get(6)!;
    const base = new Map(sim.weekly.toJSON().base);
    expect(close.companies).toHaveLength(3);
    for (const c of close.companies) {
      const m = before.get(c.id)!;
      expect({ nw: c.netWorth, pax: c.pax, profit: c.profit }).toEqual(m);
      expect(base.get(c.id)).toEqual(m);
    }
    // Company 2's acquired rival counts in its assets
    expect(close.companies.find((c) => c.id === 2)!.assets).toBeGreaterThan(0);
  });

  it('PT-A-33: 決算の日は DayClose.fiscal に、つないでいる会社の決算が入る。DayClose は締めごとに1回', () => {
    const sim = world();
    const { closes } = watch(sim);
    closeOf(sim, 364);
    expect(closes).toHaveLength(1);
    const [close] = closes;
    expect(close.day).toBe(364);
    expect(close.fiscal.map((f) => f.companyId).sort((a, b) => a - b)).toEqual([1, 2, 125]);
    expect(close.fiscal.find((f) => f.companyId === 1)!.report).toBe(sim.players.get(1)!.reports.at(-1));
    // One row per town (TOWN_DAY, filled by bundle H)
    expect(close.towns.length).toBeGreaterThanOrEqual(1);
    expect(close.towns.map((t) => t.townId)).toEqual(sim.map.towns.map((t) => t.id));
    expect(close.routes.map((r) => r.route.id)).toEqual([900]);
  });

  it('今の onDayClosed と onFiscalClose は、そのまま呼ばれる', () => {
    const sim = new Simulation(map());
    const days: number[] = [];
    let fiscal = 0;
    sim.onDayClosed = (day) => days.push(day);
    sim.onFiscalClose = () => fiscal++;
    closeOf(sim, 364);
    expect(days).toEqual([364]);
    expect(fiscal).toBe(1);
  });
});
