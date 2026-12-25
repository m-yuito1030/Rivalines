import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Simulation, TICKS_PER_DAY } from '../src/shared/sim/simulation';
import { makeWorldMap } from '../src/shared/world/bigTerrain';
import { HistoryDb } from './history';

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
    expect(h.counts()).toMatchObject({ routes: 0, route_day: 0 });
  });

  it('DBが壊れていても、例外にせず履歴なしで続ける', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    writeFileSync(join(dir, 'history.db'), 'this is not a database, only some text that is long enough to be read');
    expect(HistoryDb.open(join(dir, 'history.db'))).toBeNull();
    err.mockRestore();
  });
});
