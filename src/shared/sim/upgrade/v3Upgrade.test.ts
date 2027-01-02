import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { Simulation, type SimState } from '../simulation';
import { profitTotalOf, standings } from '../economy/weekly';
import { UPGRADE_MARKS, type UpgradeStep, applyV3Upgrade } from './v3Upgrade';
import type { V3UpgradeNotice } from '../../protocol/notices';

const flat = (size = 64) => new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));

/** A save as v2 wrote it: no `upgrades`, no notices on the companies (R-57) */
function v2Save(): SimState {
  const sim = new Simulation(flat(), undefined, { multi: true });
  sim.tick = 30 * 18000 + 100;
  for (const id of [1, 2, 3]) sim.playerCompany(id).earn('fare-road', 1_000_000 * id);
  sim.playerCompany(2).consult = { next: 40 };
  sim.weekly.onDay(sim.day, [1, 2, 3], (id) => ({ nw: sim.playerCompany(id).cash, pax: 0, profit: profitTotalOf(sim.playerCompany(id)) }));
  const s = JSON.parse(JSON.stringify(sim.state())) as SimState & { upgrades?: unknown };
  delete s.upgrades;
  for (const [, c] of s.players!) {
    delete (c as { notices?: unknown }).notices;
    delete (c as { noticeSeq?: unknown }).noticeSeq;
  }
  return s;
}
const load = (s: SimState) => new Simulation(flat(), JSON.parse(JSON.stringify(s)) as SimState, { multi: true });
const reload = (sim: Simulation) => load(sim.state());

/** Test steps in the shape B2-B4, C and J will use */
const refundStep = (mark: 'v3Rivals' | 'v3Rights' | 'v3Consult', reason: 'rival' | 'right' | 'consult', to: number[], amount: number): UpgradeStep => ({
  mark,
  run: (ctx) => {
    for (const id of to) ctx.refund(id, reason, amount, `${reason}-${id}`);
  },
});
const stationStep: UpgradeStep = { mark: 'v3Stations', run: (ctx) => void (ctx.draft(3).stations = 2) };

describe('v3 への更新(B1)', () => {
  it('新しいワールドは、すべての印(v3Money・v3Assets を含む)を立てるだけ', () => {
    const sim = new Simulation(flat(), undefined, { multi: true });
    const r = applyV3Upgrade(sim, undefined, [refundStep('v3Rivals', 'rival', [1], 100)]);
    expect(Object.keys(sim.upgrades).sort()).toEqual([...UPGRADE_MARKS].sort());
    expect(r.noticed).toEqual([]);
    expect(reload(sim).upgrades).toEqual(sim.upgrades);
  });

  it('R-57: v2 の古いセーブを読める。B1 には段階がないので、印も知らせも立たず、お金も変わらない', () => {
    const save = v2Save();
    const sim = load(save);
    const cash = [...sim.players].map(([id, c]) => [id, c.cash]);
    const r = applyV3Upgrade(sim, save);
    expect(r).toEqual({ done: [], noticed: [] });
    expect(sim.upgrades).toEqual({});
    expect([...sim.players].map(([id, c]) => [id, c.cash])).toEqual(cash);
    for (const c of sim.players.values()) expect(c.notices).toEqual([]);
    expect(sim.playerCompany(2).consult).toEqual({ next: 40 }); // nothing is removed before B4
  });

  it('PT4・PT5: 段階ごとの印。済んだ段階は二度と行わず、残りだけを1度ずつ行う', () => {
    const save = v2Save();
    const steps = [refundStep('v3Rivals', 'rival', [1], 500), refundStep('v3Consult', 'consult', [2], 1_000_000)];
    const sim = load({ ...save, upgrades: { v3Rivals: 3 } });
    const c1 = sim.playerCompany(1).cash;
    const c2 = sim.playerCompany(2).cash;
    expect(applyV3Upgrade(sim, save, steps).done).toEqual(['v3Consult']);
    expect(sim.playerCompany(1).cash).toBe(c1);
    expect(sim.playerCompany(2).cash).toBe(c2 + 1_000_000);
    expect(sim.upgrades).toEqual({ v3Rivals: 3, v3Consult: sim.day });
    // Saved and read again: nothing is paid twice
    const again = reload(sim);
    expect(applyV3Upgrade(again, again.state(), steps).done).toEqual([]);
    expect(again.playerCompany(2).cash).toBe(c2 + 1_000_000);
  });

  it('PT6: 返金は利益・1日の売上・週間ランキングの伸びに入らない', () => {
    const save = v2Save();
    const sim = load(save);
    const rows = () =>
      [1, 2, 3].map((id) => {
        const c = sim.playerCompany(id);
        return { id, name: '', netWorth: c.netWorth(0), passengers: 0, profitTotal: profitTotalOf(c) };
      });
    const before = standings(sim.weekly.toJSON(), rows());
    const profit = [1, 2, 3].map((id) => profitTotalOf(sim.playerCompany(id)));
    const dayRev = sim.playerCompany(1).history.length;
    applyV3Upgrade(sim, save, [refundStep('v3Rivals', 'rival', [1, 2], 7_000_000)]);
    expect(sim.playerCompany(1).total.refund).toBe(7_000_000);
    expect([1, 2, 3].map((id) => profitTotalOf(sim.playerCompany(id)))).toEqual(profit);
    expect(standings(sim.weekly.toJSON(), rows())).toEqual(before);
    expect(sim.playerCompany(1).history.length).toBe(dayRev);
  });

  it('PT8: 今いない会社には払わない', () => {
    const save = v2Save();
    const sim = load(save);
    const r = applyV3Upgrade(sim, save, [refundStep('v3Rights', 'right', [9], 100)]);
    expect(sim.players.has(9)).toBe(false);
    expect(r.noticed).toEqual([]);
  });

  it('PT9: 明細は records が有効なときだけ、返金1件につき1件で、note に名前が入る', () => {
    const save = v2Save();
    const sim = load(save);
    sim.records.enabled = true;
    applyV3Upgrade(sim, save, [refundStep('v3Rivals', 'rival', [1, 2], 300)]);
    expect(sim.records.drain().map((e) => (e.kind === 'money' ? [e.companyId, e.entryKind, e.amount, e.note] : null))).toEqual([
      [1, 'refund_rival', 300, 'rival-1'],
      [2, 'refund_rival', 300, 'rival-2'],
    ]);
    const off = load(save);
    applyV3Upgrade(off, save, [refundStep('v3Rivals', 'rival', [1], 300)]);
    expect(off.records.drain()).toEqual([]);
    expect(off.playerCompany(1).total.refund).toBe(300);
  });

  it('PT9b・PT10: 項目のある会社にだけ知らせができる。返金0で駅の置き換えだけでもできる', () => {
    const save = v2Save();
    const sim = load(save);
    const r = applyV3Upgrade(sim, save, [refundStep('v3Rivals', 'rival', [1], 300), stationStep]);
    expect(r.noticed.sort()).toEqual([1, 3]);
    expect(sim.playerCompany(2).notices).toEqual([]);
    const n1 = sim.playerCompany(1).notices[0] as V3UpgradeNotice;
    expect(n1).toMatchObject({ kind: 'v3-upgrade', day: sim.day, refunds: [{ reason: 'rival', name: 'rival-1', amount: 300 }] });
    expect(sim.playerCompany(3).notices[0]).toMatchObject({ kind: 'v3-upgrade', refunds: [], stations: 2 });
  });

  it('PT10: notice-ack で消え、保存して読み直しても戻らない。番号は使い回さない', () => {
    const save = v2Save();
    const sim = load(save);
    applyV3Upgrade(sim, save, [refundStep('v3Rivals', 'rival', [1], 300)]);
    const co = sim.playerCompany(1);
    const id = co.notices[0].id;
    expect(co.ackNotice(id)).toBe(true);
    expect(co.ackNotice(id)).toBe(false);
    const again = reload(sim).playerCompany(1);
    expect(again.notices).toEqual([]);
    expect(again.addNotice({ kind: 'event', day: 1, ev: { kind: 'x' } }).id).toBeGreaterThan(id);
  });
});
