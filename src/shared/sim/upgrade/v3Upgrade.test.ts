import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { Simulation, type SimState } from '../simulation';
import { profitTotalOf, standings } from '../economy/weekly';
import {
  type OldAuctions,
  type OldRival,
  UPGRADE_MARKS,
  type UpgradeStep,
  V3_STEPS,
  acquirePrice,
  applyV3Upgrade,
  assetFixAmount,
  assetsStep,
  rightsStep,
  rivalsStep,
  consultStep,
  CONSULT,
} from './v3Upgrade';
import { playerMetrics } from '../economy/weekly';
import { assetValue, facilityValue } from '../economy/economy';
import { placeFacility, planFacility } from '../../world/facilities';
import { TICKS_PER_DAY } from '../simulation';
import type { V3UpgradeNotice } from '../../protocol/notices';

const flat = (size = 64) => new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));

/** A save as v2 wrote it: no `upgrades`, no notices on the companies (R-57) */
function v2Save(): SimState {
  const sim = new Simulation(flat(), undefined, { multi: true });
  sim.tick = 30 * 18000 + 100;
  for (const id of [1, 2, 3]) sim.playerCompany(id).earn('fare-road', 1_000_000 * id);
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

  it('R-57: v2 の古いセーブを読める。段階がなければ、印も知らせも立たず、お金も変わらない', () => {
    const save = v2Save();
    const sim = load(save);
    const cash = [...sim.players].map(([id, c]) => [id, c.cash]);
    const r = applyV3Upgrade(sim, save, []);
    expect(r).toEqual({ done: [], noticed: [], log: [] });
    expect(sim.upgrades).toEqual({});
    expect([...sim.players].map(([id, c]) => [id, c.cash])).toEqual(cash);
    for (const c of sim.players.values()) expect(c.notices).toEqual([]);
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
    expect(again.addNotice({ kind: 'event', day: 1, ev: { kind: 'majorRepairDue', tick: 0, target: { kind: 'stop', id: 1 }, due: 1, cost: 1 } }).id).toBeGreaterThan(id);
  });
});

/** A v2 save with rivals: 1 bought A and C, 2 bought B, D was bought with no buyer recorded, E is free and owns a facility */
function v2WithRivals(): SimState {
  const s = v2Save();
  const rv = (id: number, name: string, value: number, acquiredBy?: number, acquired = acquiredBy !== undefined): OldRival => ({
    id,
    name,
    color: 0,
    value,
    profit: value * 0.0009,
    passengers: 0,
    acquired,
    acquiredBy,
    stockHistory: [value / 100_000],
  });
  s.rivals = [
    rv(1, 'あおば', 10_000_000, 1),
    rv(2, 'つきみ', 20_000_000, 2),
    rv(3, 'ひなた', 3_333_333, 1),
    rv(4, 'しおかぜ', 5_000_000, undefined, true),
    rv(5, 'ほしぞら', 7_000_000),
  ];
  s.rivalRng = 12345;
  const map = flat();
  const city = placeFacility(
    map,
    planFacility(map, 20, 20, 'hotel', () => false),
    'hotel',
    'city',
  );
  city.ownerId = 5;
  const mine = placeFacility(
    map,
    planFacility(map, 40, 40, 'hotel', () => false),
    'hotel',
    'player',
  );
  mine.playerId = 1;
  s.facilities = JSON.parse(JSON.stringify(map.facilities));
  // The weekly baseline as v2 measured it: the subsidiaries' valuation (x0.7) was in the net worth
  const w = s.weekly!;
  w.base = w.base.map(([id, m]) => [id, { ...m, nw: m.nw + (id === 1 ? 13_333_333 * 0.7 : id === 2 ? 20_000_000 * 0.7 : 0) }]);
  return s;
}

describe('v3 への更新(B2: 競合会社と買収)', () => {
  it('PT1・PT12: 買った会社に、更新の時点の企業価値 × 1.15 を払う。買っていない会社と、買い手のない競合会社には払わない', () => {
    const save = v2WithRivals();
    const keep = JSON.stringify(save);
    const sim = load(save);
    sim.records.enabled = true;
    const cash = [1, 2, 3].map((id) => sim.playerCompany(id).cash);
    const r = applyV3Upgrade(sim, save);
    expect(r.done).toEqual(['v3Rivals', 'v3Rights', 'v3Consult', 'v3Assets']);
    expect(V3_STEPS).toContain(rivalsStep);
    expect(acquirePrice({ value: 3_333_333 })).toBe(3_833_000);
    expect(sim.playerCompany(1).cash - cash[0]).toBe(11_500_000 + 3_833_000);
    expect(sim.playerCompany(2).cash - cash[1]).toBe(23_000_000);
    expect(sim.playerCompany(3).cash).toBe(cash[2]);
    expect(sim.playerCompany(1).total.refund).toBe(15_333_000);
    expect(r.log.some((m) => m.includes('1社'))).toBe(true);
    expect(sim.records.drain().map((e) => (e.kind === 'money' ? [e.companyId, e.entryKind, e.amount, e.note] : null))).toEqual([
      [1, 'refund_rival', 11_500_000, 'あおば'],
      [2, 'refund_rival', 23_000_000, 'つきみ'],
      [1, 'refund_rival', 3_833_000, 'ひなた'],
    ]);
    expect(sim.playerCompany(1).notices[0]).toMatchObject({
      kind: 'v3-upgrade',
      refunds: [
        { reason: 'rival', name: 'あおば' },
        { reason: 'rival', name: 'ひなた' },
      ],
    });
    expect(sim.playerCompany(3).notices).toEqual([]);
    expect(r.noticed.sort()).toEqual([1, 2]);
    expect(JSON.stringify(save)).toBe(keep); // the save that was read is not changed
  });

  it('自社のニュースに返金の合計が1件ずつ入り、保存して読み直しても残る', () => {
    const save = v2WithRivals();
    const sim = load(save);
    applyV3Upgrade(sim, save);
    const mine = (s: Simulation, id: number) => s.companyNews.filter((n) => n.companyId === id).map((n) => [n.kind, n.amount]);
    expect(mine(sim, 1)).toEqual([['v3-refund', 15_333_000]]);
    expect(mine(sim, 2)).toEqual([['v3-refund', 23_000_000]]);
    expect(mine(sim, 3)).toEqual([]);
    expect(mine(reload(sim), 1)).toEqual([['v3-refund', 15_333_000]]);
  });

  it('PT4: 更新のあとのセーブに競合会社はなく、読み直して更新しても二重に払わない', () => {
    const save = v2WithRivals();
    const sim = load(save);
    applyV3Upgrade(sim, save);
    const st = sim.state();
    expect(st.rivals).toBeUndefined();
    expect(st.rivalRng).toBeUndefined();
    const again = load(st);
    const cash = again.playerCompany(1).cash;
    expect(applyV3Upgrade(again, st).done).toEqual([]);
    expect(again.playerCompany(1).cash).toBe(cash);
    expect(again.companyNews).toHaveLength(2);
  });

  it('PT6: 返金と子会社の評価がなくなった分は、週間ランキングの今週の伸びに入らない。利益も変わらない', () => {
    const save = v2WithRivals();
    const sim = load(save);
    const gain = (id: number) => playerMetrics(sim, id).nw - new Map(sim.weekly.toJSON().base).get(id)!.nw;
    const profit = [1, 2, 3].map((id) => profitTotalOf(sim.playerCompany(id)));
    // v2 counted the subsidiaries in the net worth: this week's gain was 0 for everyone
    const v2Gain = (id: number) => gain(id) + (id === 1 ? 13_333_333 * 0.7 : id === 2 ? 14_000_000 : 0);
    const before = [1, 2, 3].map(v2Gain);
    applyV3Upgrade(sim, save);
    expect([1, 2, 3].map((id) => Math.round(gain(id)))).toEqual(before.map(Math.round));
    expect([1, 2, 3].map((id) => profitTotalOf(sim.playerCompany(id)))).toEqual(profit);
  });

  it('PT7: 更新のあとの1日の締めで、子会社の利益は入らず、資産に子会社の評価は入らない', () => {
    const save = v2WithRivals();
    const sim = load(save);
    applyV3Upgrade(sim, save);
    sim.setOnline([1, 2, 3]);
    const sub = sim.playerCompany(1).total.subsidiary ?? 0;
    const close = sim.tick + TICKS_PER_DAY - ((sim.tick + TICKS_PER_DAY / 4) % TICKS_PER_DAY);
    while (sim.tick < close) sim.step();
    expect(sim.playerCompany(1).history.at(-1)).toBeDefined();
    expect(sim.playerCompany(1).total.subsidiary ?? 0).toBe(sub);
    // Only its own hotel counts (no vehicles or depots in this world)
    expect(assetValue(sim.map, sim.transit, 1)).toBe(Math.round(facilityValue(sim.map.facilities[1]) * 0.7));
  });

  it('PT11: 競合会社の施設は、更新の日から物件になる。プレイヤーの施設は変わらない', () => {
    const save = v2WithRivals();
    const sim = load(save);
    sim.tick += 7 * TICKS_PER_DAY;
    applyV3Upgrade(sim, save);
    const [city, mine] = sim.map.facilities;
    expect(city).toMatchObject({ owner: 'city', ownerId: undefined, listedDay: sim.day });
    expect(mine).toMatchObject({ owner: 'player', playerId: 1 });
    expect(mine.listedDay).toBeUndefined();
  });

  it('PT5: v3Rivals が立っているセーブでは、競合会社の分は払わない', () => {
    const save = { ...v2WithRivals(), upgrades: { v3Rivals: 2 } };
    const sim = load(save);
    const cash = sim.playerCompany(1).cash;
    expect(applyV3Upgrade(sim, save).done).toEqual(['v3Rights', 'v3Consult', 'v3Assets']);
    expect(sim.playerCompany(1).cash).toBe(cash);
  });

  it('PT8: 削除された会社が買っていた分は払わない', () => {
    const save = v2WithRivals();
    save.players = save.players!.filter(([id]) => id !== 2);
    const sim = load(save);
    const r = applyV3Upgrade(sim, save);
    expect(sim.players.has(2)).toBe(false);
    expect(r.noticed).toEqual([1]);
    expect(sim.companyNews.map((n) => n.companyId)).toEqual([1]);
  });
});

/** A v2 save with an open auction and monopoly rights: company 1 holds two rights, company 2 one, company 3 none */
function v2WithRights(): SimState {
  const s = v2Save();
  s.towns = [{ id: 1, name: 'みなと', x: 30, y: 30, pop: 5000, houses: 0, roads: [], nextGrowth: 1e12, pax: 0 }];
  const auctions: OldAuctions = {
    lots: [{ id: 9, townId: 1, type: 'zoo', minBid: 1_000_000, left: 2, bid: { who: 3, amount: 4_000_000 } }],
    rights: [
      { townId: 1, type: 'mall', owner: 1, paid: 2_500_000 },
      { townId: 7, type: 'hotel', owner: 1, paid: 1_200_000 },
      { townId: 1, type: 'stadium', owner: 2, paid: 3_000_000 },
    ],
    nextId: 10,
  };
  s.auctions = auctions;
  return s;
}

describe('v3 への更新(B3: 競売と独占権)', () => {
  it('PT2: 独占権を持つ会社に、払った額の合計を返す。受付中の競売は消え、入札した会社にも払わない', () => {
    const save = v2WithRights();
    const sim = load(save);
    sim.records.enabled = true;
    const cash = [1, 2, 3].map((id) => sim.playerCompany(id).cash);
    const r = applyV3Upgrade(sim, save);
    expect(r.done).toEqual(['v3Rivals', 'v3Rights', 'v3Consult', 'v3Assets']);
    expect(V3_STEPS).toContain(rightsStep);
    expect(sim.playerCompany(1).cash - cash[0]).toBe(3_700_000);
    expect(sim.playerCompany(2).cash - cash[1]).toBe(3_000_000);
    expect(sim.playerCompany(3).cash).toBe(cash[2]);
    expect(sim.playerCompany(1).total.refund).toBe(3_700_000);
    expect(r.log.some((m) => m.includes('1件'))).toBe(true);
    expect(sim.records.drain().map((e) => (e.kind === 'money' ? [e.companyId, e.entryKind, e.amount, e.note] : null))).toEqual([
      [1, 'refund_rights', 2_500_000, 'みなとのショッピングモール'],
      [1, 'refund_rights', 1_200_000, 'ホテル'],
      [2, 'refund_rights', 3_000_000, 'みなとのスタジアム'],
    ]);
    expect(sim.playerCompany(1).notices[0]).toMatchObject({
      kind: 'v3-upgrade',
      refunds: [
        { reason: 'right', town: 'みなと', facility: 'mall', amount: 2_500_000 },
        { reason: 'right', facility: 'hotel', amount: 1_200_000 },
      ],
    });
    for (const r of (sim.playerCompany(1).notices[0] as V3UpgradeNotice).refunds) expect(r.name).toBeUndefined();
    expect(sim.playerCompany(3).notices).toEqual([]);
    expect(r.noticed.sort()).toEqual([1, 2]);
    const st = sim.state();
    expect(st.auctions).toBeUndefined();
  });

  it('競合会社と独占権の返金は、自社のニュースで1件に合わさる', () => {
    const save = { ...v2WithRights(), rivals: [{ id: 1, name: 'あおば', value: 10_000_000, profit: 0, acquired: true, acquiredBy: 1 }] };
    const sim = load(save);
    applyV3Upgrade(sim, save);
    expect(sim.companyNews.filter((n) => n.companyId === 1).map((n) => [n.kind, n.amount])).toEqual([['v3-refund', 11_500_000 + 3_700_000]]);
    expect(sim.playerCompany(1).notices).toHaveLength(1);
  });

  it('PT4: 読み直して更新しても二重に払わない', () => {
    const save = v2WithRights();
    const sim = load(save);
    applyV3Upgrade(sim, save);
    const st = sim.state();
    const again = load(st);
    const cash = again.playerCompany(1).cash;
    expect(applyV3Upgrade(again, st).done).toEqual([]);
    expect(again.playerCompany(1).cash).toBe(cash);
  });

  it('PT5: v3Rivals だけが立っているセーブでは、独占権の分だけを払う', () => {
    const save = { ...v2WithRights(), rivals: [{ id: 1, name: 'あおば', value: 10_000_000, profit: 0, acquired: true, acquiredBy: 1 }], upgrades: { v3Rivals: 2 } };
    const sim = load(save);
    const cash = sim.playerCompany(1).cash;
    expect(applyV3Upgrade(sim, save).done).toEqual(['v3Rights', 'v3Consult', 'v3Assets']);
    expect(sim.playerCompany(1).cash - cash).toBe(3_700_000);
  });

  it('PT6: 返金は週間ランキングの今週の伸びと利益に入らない', () => {
    const save = v2WithRights();
    const sim = load(save);
    const gain = (id: number) => playerMetrics(sim, id).nw - new Map(sim.weekly.toJSON().base).get(id)!.nw;
    const before = [1, 2, 3].map(gain);
    const profit = [1, 2, 3].map((id) => profitTotalOf(sim.playerCompany(id)));
    const rows = () => [1, 2, 3].map((id) => ({ id, name: '', netWorth: playerMetrics(sim, id).nw, passengers: 0, profitTotal: profitTotalOf(sim.playerCompany(id)) }));
    const order = standings(sim.weekly.toJSON(), rows());
    applyV3Upgrade(sim, save);
    expect([1, 2, 3].map(gain)).toEqual(before);
    expect([1, 2, 3].map((id) => profitTotalOf(sim.playerCompany(id)))).toEqual(profit);
    expect(standings(sim.weekly.toJSON(), rows())).toEqual(order);
  });

  it('PT8: 削除された会社の独占権の分は払わない', () => {
    const save = v2WithRights();
    save.players = save.players!.filter(([id]) => id !== 2);
    const sim = load(save);
    const r = applyV3Upgrade(sim, save);
    expect(r.noticed).toEqual([1]);
  });
});

/** A v2 save where company 2 has a consulting contract (and also a monopoly right), company 3 has none */
function v2WithConsult(): SimState {
  const s = v2Save();
  for (const [id, c] of s.players!) if (id === 2) c.consult = { next: 40 };
  s.auctions = { lots: [], rights: [{ townId: 1, type: 'mall', owner: 2, paid: 2_000_000 }], nextId: 1 };
  return s;
}

describe('v3 への更新(B4: コンサル)', () => {
  it('PT3: コンサルと契約中の会社に100万円を返し、契約はなくなる。契約のない会社には払わない', () => {
    const save = v2WithConsult();
    const keep = JSON.stringify(save);
    const sim = load(save);
    sim.records.enabled = true;
    const cash = [1, 2, 3].map((id) => sim.playerCompany(id).cash);
    const r = applyV3Upgrade(sim, save);
    expect(V3_STEPS).toContain(consultStep);
    expect(CONSULT.fee).toBe(1_000_000);
    expect(r.done).toEqual(['v3Rivals', 'v3Rights', 'v3Consult', 'v3Assets']);
    expect(sim.playerCompany(2).cash - cash[1]).toBe(2_000_000 + 1_000_000);
    expect(sim.playerCompany(1).cash).toBe(cash[0]);
    expect(sim.playerCompany(3).cash).toBe(cash[2]);
    expect(sim.records.drain().map((e) => (e.kind === 'money' ? [e.companyId, e.entryKind, e.amount] : null))).toEqual([
      [2, 'refund_rights', 2_000_000],
      [2, 'refund_consult', 1_000_000],
    ]);
    expect(sim.playerCompany(2).notices).toHaveLength(1);
    expect((sim.playerCompany(2).notices[0] as V3UpgradeNotice).refunds.map((x) => x.reason)).toEqual(['right', 'consult']);
    // One item in the company's own news for the total of both refunds
    expect(sim.companyNews.filter((n) => n.companyId === 2).map((n) => n.amount)).toEqual([3_000_000]);
    expect(r.noticed).toEqual([2]);
    const st = sim.state();
    expect(new Map(st.players).get(2)!.consult).toBeUndefined();
    expect(JSON.stringify(save)).toBe(keep);
  });

  it('PT4: 読み直して更新しても二重に払わない。次の締めで料金は引かれない', () => {
    const save = v2WithConsult();
    const sim = load(save);
    applyV3Upgrade(sim, save);
    const st = sim.state();
    const again = load(st);
    const cash = again.playerCompany(2).cash;
    expect(applyV3Upgrade(again, st).done).toEqual([]);
    expect(again.playerCompany(2).cash).toBe(cash);
    again.setOnline([1, 2, 3]);
    const close = again.tick + TICKS_PER_DAY - ((again.tick + TICKS_PER_DAY / 4) % TICKS_PER_DAY);
    while (again.tick < close) again.step();
    expect(again.playerCompany(2).total.consult ?? 0).toBe(0);
  });

  it('PT5: v3Rivals と v3Rights が立っているセーブでは、コンサルの分だけを払う', () => {
    const save = { ...v2WithConsult(), upgrades: { v3Rivals: 2, v3Rights: 2 } };
    const sim = load(save);
    const cash = sim.playerCompany(2).cash;
    expect(applyV3Upgrade(sim, save).done).toEqual(['v3Consult', 'v3Assets']);
    expect(sim.playerCompany(2).cash - cash).toBe(1_000_000);
  });

  it('PT6: 返金は週間ランキングの今週の伸びと利益に入らない', () => {
    const save = v2WithConsult();
    const sim = load(save);
    const gain = (id: number) => playerMetrics(sim, id).nw - new Map(sim.weekly.toJSON().base).get(id)!.nw;
    const before = [1, 2, 3].map(gain);
    const profit = [1, 2, 3].map((id) => profitTotalOf(sim.playerCompany(id)));
    applyV3Upgrade(sim, save);
    expect([1, 2, 3].map(gain)).toEqual(before);
    expect([1, 2, 3].map((id) => profitTotalOf(sim.playerCompany(id)))).toEqual(profit);
  });

  it('PT8: 削除された会社の契約の分は払わない', () => {
    const save = v2WithConsult();
    const players = save.players!;
    save.players = players.filter(([id]) => id !== 2);
    const sim = load(save);
    // The removed company's contract is still in the save that was read (as if the company was deleted later)
    const r = applyV3Upgrade(sim, { ...save, players });
    expect(r.noticed).toEqual([]);
  });
});

describe('建設費の二重計上の直しと研修の段階(E1、v3Assets)', () => {
  it('差分 D = min(infra, round(r × max(0, S − 買収額)))', () => {
    const held = 150_000 + 440_000 + 6_000_000;
    expect(assetFixAmount(30_000_000, 50_000_000, held, 0)).toBe(3_954_000);
    expect(assetFixAmount(30_000_000, 50_000_000, held, 7_000_000)).toBe(0);
    expect(assetFixAmount(30_000_000, 0, held, 0)).toBe(0);
    expect(assetFixAmount(1_000, 1_000, held, 0)).toBe(1_000); // never more than infra
  });

  /** A v2 save where company 1 has a rail depot, a vehicle center (8 cars x 2 tracks) and a stadium, and booked 50M of construction (30M left) */
  function withAssets(): { save: SimState; sim: Simulation } {
    const save = v2Save();
    save.players!.find(([id]) => id === 1)![1].training = 3;
    const sim = load(save);
    const map = sim.map;
    map.rail.set(map.idx(10, 10), 5);
    map.rail.set(map.idx(12, 10), 5);
    const a = sim.transit.addDepot(10, 10, 'rail').depot!;
    const b = sim.transit.addDepot(12, 10, 'rail').depot!;
    a.owner = 1;
    b.owner = 1;
    b.center = { rot: 0, tracks: 2, cars: 8 };
    const f = placeFacility(
      map,
      planFacility(map, 40, 40, 'stadium', () => false),
      'stadium',
      'player',
    );
    f.playerId = 1;
    const co = sim.playerCompany(1);
    co.infra = 30_000_000;
    co.total.build = 50_000_000;
    return { save, sim };
  }

  it('持っている物の分だけ infra から1度だけ引き、下がった会社にだけお知らせを出す。週間の純資産の伸びは変わらない', () => {
    const { save, sim } = withAssets();
    const co = sim.playerCompany(1);
    const nw = playerMetrics(sim, 1).nw;
    const rows = () =>
      [1, 2, 3].map((id) => {
        const m = playerMetrics(sim, id);
        return { id, name: '', netWorth: m.nw, passengers: m.pax, profitTotal: m.profit };
      });
    const week = standings(sim.weekly.toJSON(), rows());
    const r = applyV3Upgrade(sim, save, [assetsStep]);
    expect(co.infra).toBe(26_046_000);
    expect(r.noticed).toEqual([1]);
    const n = co.notices[0] as V3UpgradeNotice;
    expect(n.assetFix).toEqual({ before: Math.round(nw), after: Math.round(nw - 3_954_000) });
    expect(n.training).toBe(3);
    // Companies with nothing to fix and no training level get no notice
    expect(sim.playerCompany(2).notices).toEqual([]);
    expect(standings(sim.weekly.toJSON(), rows())).toEqual(week);
    // Only once: the mark is saved
    const again = reload(sim);
    expect(applyV3Upgrade(again, save, [assetsStep]).done).toEqual([]);
    expect(again.playerCompany(1).infra).toBe(26_046_000);
  });

  it('新しいワールドでは何も引かない', () => {
    const { sim } = withAssets();
    applyV3Upgrade(sim, undefined, [assetsStep]);
    expect(sim.playerCompany(1).infra).toBe(30_000_000);
  });

  it('V3_STEPS に入っている', () => {
    expect(V3_STEPS).toContain(assetsStep);
  });
});
