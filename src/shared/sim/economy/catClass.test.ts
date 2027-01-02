import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { Simulation, TICKS_PER_DAY } from '../simulation';
import { CAT_CLASS, COST_CATS, Company, REVENUE_CATS, SLOTS_PER_DAY, isSlotTick, slotIndex, slotPart } from './economy';

/** The lists and the fiscal lines as v2 had them written out (economy.ts before v3), to check CAT_CLASS gives the same values */
const V2_REVENUE = ['fare-road', 'fare-rail', 'fare-air', 'facility', 'subsidiary', 'sale', 'toll-in', 'gift-in', 'realestate', 'subsidy'];
const V2_COST = ['build', 'vehicle', 'running', 'upkeep', 'interest', 'acquire', 'tax', 'dividend', 'toll-out', 'gift-out', 'ad', 'training', 'levy', 'wage', 'recruit'];
const V2_FISCAL_REV = ['fare-road', 'fare-rail', 'fare-air', 'facility', 'subsidiary', 'toll-in', 'realestate', 'subsidy'];
const V2_UPKEEP = ['upkeep', 'toll-out', 'ad', 'training', 'levy', 'wage', 'recruit', 'consult'];

const flat = (): GameMap => new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 10));

describe('お金の分類の表(CAT_CLASS)', () => {
  it('2.1 と 2.2 の全部の分類が表にある', () => {
    for (const k of [...V2_REVENUE, ...V2_COST, 'consult', 'refund', 'freight-road', 'freight-rail', 'repair', 'reserve', 'reward', 'donation', 'hq', 'landmark', 'invest'])
      expect(CAT_CLASS[k], k).toBeDefined();
  });

  it('今の全分類で、1日の損益・history・決算・infra が v2 と同じ値になる', () => {
    const cats = [...new Set([...V2_REVENUE, ...V2_COST, 'consult'])];
    const amount = (i: number) => 1000 * (i + 1) + 7;
    const c = new Company();
    c.cash = 1e12;
    cats.forEach((k, i) => (V2_REVENUE.includes(k) ? c.earn(k, amount(i)) : c.pay(k, amount(i))));
    const sum = (list: string[]) => list.reduce((a, k) => a + amount(cats.indexOf(k)), 0);
    expect([...REVENUE_CATS].filter((k) => cats.includes(k))).toEqual(V2_REVENUE);
    expect([...COST_CATS].filter((k) => cats.includes(k))).toEqual(V2_COST);
    expect(c.infra).toBe(amount(cats.indexOf('build')));
    const m = flat();
    const sim = new Simulation(m);
    c.endOfDay(0, m, sim.transit, 50, undefined, 0);
    const totalOf = (list: string[]) => list.reduce((a, k) => a + (c.total[k] ?? 0), 0);
    expect(c.history[0]).toMatchObject({ revenue: sum(V2_REVENUE), cost: totalOf(V2_COST) });
    const infra = c.infra;
    const rep = c.closeFiscalYear(1, 0);
    expect(rep.revenue).toBe(sum(V2_FISCAL_REV));
    // The period's figures are everything paid so far (the day close paid running costs, upkeep and wages too)
    expect(rep.running).toBe(c.total.running);
    expect(rep.upkeep).toBe(V2_UPKEEP.reduce((a, k) => a + (c.total[k] ?? 0), 0));
    expect(rep.interest).toBe(c.total.interest ?? 0);
    expect(rep.special).toBe(sum(['sale']));
    expect(rep.depreciation).toBe(Math.round(infra * 0.1));
  });

  it('新しい分類: 修繕費は決算の費用、積立は純資産を変えず利益にも入らない、本社は値下がりしない資産、大型建設は倍率を掛けず減価償却', () => {
    const c = new Company();
    const nw = c.netWorth(0);
    c.pay('repair', 30_000);
    expect(c.today.repair).toBe(30_000);
    expect(COST_CATS).toContain('repair');
    c.pay('reserve', 100_000);
    expect(c.reserve).toBe(100_000);
    expect(c.netWorth(0)).toBe(nw - 30_000);
    c.payFromReserve('repair', 40_000);
    expect(c.reserve).toBe(60_000);
    expect(c.today.repair).toBe(70_000);
    c.pay('hq', 5_000_000);
    expect(c.hqAsset).toBe(5_000_000);
    c.buildMul = 1.2;
    expect(c.payExact('landmark', 1_000_000)).toBe(true);
    expect(c.infra).toBe(1_000_000);
    expect(c.netWorth(0)).toBe(nw - 70_000);
    const rep = c.closeFiscalYear(1, 0);
    expect(rep.upkeep).toBe(70_000);
    expect(c.hqAsset).toBe(5_000_000); // not depreciated
    expect(c.infra).toBe(900_000);
    // The transfer to the reserve is neither sales nor cost of the day
    expect(REVENUE_CATS).not.toContain('reserve');
    expect(COST_CATS).not.toContain('reserve');
  });

  it('infra: false の払いは infra に入らない(分類は build のまま)', () => {
    const c = new Company();
    c.buildMul = 1.2;
    expect(c.spend('build', 150_000, { infra: false })).toBe(true);
    expect(c.infra).toBe(0);
    expect(c.today.build).toBe(180_000);
    expect(c.cash).toBe(50_000_000 - 180_000);
  });

  it('保存と復元で積立金と本社の額が残る。古いセーブは0', () => {
    const c = new Company();
    c.reserve = 12;
    c.hqAsset = 34;
    const r = Company.from(JSON.parse(JSON.stringify(c.toJSON())));
    expect([r.reserve, r.hqAsset]).toEqual([12, 34]);
    const old = Company.from({ cash: 1, loan: 0, today: {}, total: {}, history: [], lastDay: 0 });
    expect([old.reserve, old.hqAsset]).toEqual([0, 0]);
  });
});

describe('10分ごとの区切り', () => {
  it('どの会社 ID(0・125 の倍数を含む)でも、締めから次の締めまでにちょうど144回で、番号は0〜143', () => {
    const close = (TICKS_PER_DAY * 3) / 4; // the first day close
    for (const id of [0, 1, 124, 125, 250, 1001]) {
      const ks: number[] = [];
      for (let t = close + 1; t <= close + TICKS_PER_DAY; t++) if (isSlotTick(t, id)) ks.push(slotIndex(t));
      expect(ks, String(id)).toEqual([...Array(SLOTS_PER_DAY).keys()]);
    }
  });

  it('1日の額が変わらなければ、区切りの合計はちょうど floor(日額)', () => {
    for (const d of [0, 1, 143, 50_000, 123_456.78]) {
      let s = 0;
      for (let k = 0; k < SLOTS_PER_DAY; k++) s += slotPart(d, k);
      expect(s).toBe(Math.floor(d));
    }
  });

  it('区切りと締めが同じ tick の会社(ID 0・125)も、区切りが先に行われる', () => {
    const sim = new Simulation(flat(), undefined, { multi: true });
    const order: string[] = [];
    for (const id of [125, 7]) {
      const c = sim.playerCompany(id);
      const slot = c.staffSlot.bind(c);
      const end = c.endOfDay.bind(c);
      c.staffSlot = (k) => {
        order.push(`${id}:slot${k}`);
        slot(k);
      };
      c.endOfDay = (...a) => {
        order.push(`${id}:close`);
        end(...a);
      };
    }
    sim.setOnline([125, 7]);
    // From the first day close to the second: one whole day
    const close = (TICKS_PER_DAY * 3) / 4;
    while (sim.tick < close) sim.step();
    order.length = 0;
    while (sim.tick < close + TICKS_PER_DAY) sim.step();
    expect(order.filter((o) => o.startsWith('125:'))).toHaveLength(SLOTS_PER_DAY + 1);
    expect(order.filter((o) => o.startsWith('125:')).slice(-2)).toEqual(['125:slot143', '125:close']);
    expect(order.filter((o) => o.startsWith('7:')).slice(-2)).toEqual(['7:slot143', '7:close']);
  });

  it('つないでいない会社は区切りを飛ばす', () => {
    const sim = new Simulation(flat(), undefined, { multi: true });
    const c = sim.playerCompany(3);
    sim.setOnline([]);
    for (let i = 0; i < 1000; i++) sim.step();
    expect(c.applicants).toBe(0);
    sim.setOnline([3]);
    for (let i = 0; i < 1000; i++) sim.step();
    expect(c.applicants).toBeGreaterThan(0);
  });

  it('締めで、その日の合計を明細(daily_*)に1件ずつ書く', () => {
    const sim = new Simulation(flat(), undefined, { multi: true });
    sim.records.enabled = true;
    const c = sim.playerCompany(2);
    sim.setOnline([2]);
    c.earn('fare-road', 1000);
    c.earn('fare-rail', 500);
    c.pay('toll-out', 300);
    const close = (TICKS_PER_DAY * 3) / 4;
    while (sim.tick < close) sim.step();
    const money = sim.records.drain().filter((e) => e.kind === 'money' && e.companyId === 2);
    const of = (k: string) => money.filter((e) => e.kind === 'money' && e.entryKind === k).map((e) => e.kind === 'money' && e.amount);
    expect(of('daily_fare')).toEqual([1500]);
    expect(of('daily_toll_out')).toEqual([300]);
    expect(of('daily_wage')).toHaveLength(1);
  });
});
