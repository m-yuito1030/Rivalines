import { describe, expect, it, vi } from 'vitest';
import { SEA_LEVEL } from '../world/constants';
import { GameMap } from '../world/gameMap';
import { NULL_BUS, SimBus } from './events';
import { RECORDS_CAP, Records } from './records';
import { Simulation } from './simulation';
import { Company } from './economy/economy';

const flat = (size = 64) => new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));

describe('sim.bus(A0)', () => {
  it('PT-A-32: new SimBus() で on した受け手に、emit が登録順に届く', () => {
    const bus = new SimBus();
    const got: string[] = [];
    bus.on('townTierUp', (e) => got.push(`a${e.townId}:${e.to}`));
    bus.on('townTierUp', (e) => got.push(`b${e.townId}`));
    bus.on('crossingAdded', () => got.push('x'));
    bus.emit('townTierUp', { townId: 3, from: 1, to: 2, day: 10 });
    expect(got).toEqual(['a3:2', 'b3']);
    bus.emit('landmarkDone', { structureId: 1, companyId: 1, type: 'stadium', day: 1 }); // nobody listens: nothing happens
  });

  it('PT-A-32: NULL_BUS を渡した部品は、何も起きずに動く', () => {
    const fn = vi.fn();
    NULL_BUS.on('crossingAdded', fn);
    NULL_BUS.emit('crossingAdded', { x: 1, y: 2 });
    expect(fn).not.toHaveBeenCalled();
  });

  it('シミュレーションは自分の bus を持つ', () => {
    const sim = new Simulation(flat());
    expect(sim.bus).toBeInstanceOf(SimBus);
    expect(sim.bus).not.toBe(NULL_BUS);
  });
});

describe('sim.records(A0)', () => {
  it('PT-A-32: enabled が false のとき push は何もしない(既定は false)', () => {
    const r = new Records();
    r.push({ kind: 'goal', companyId: 1, goalId: 3, day: 5 });
    expect(r.size).toBe(0);
    expect(r.drain()).toEqual([]);
    expect(new Simulation(flat()).records.enabled).toBe(false);
  });

  it('PT-A-32: drain() で古い順に全部取り出し、空になる', () => {
    const r = new Records();
    r.enabled = true;
    r.push({ kind: 'goal', companyId: 1, goalId: 3, day: 5 });
    r.push({ kind: 'scenario', companyId: 1, scenarioId: 2, day: 6 });
    expect(r.drain().map((e) => e.kind)).toEqual(['goal', 'scenario']);
    expect(r.size).toBe(0);
  });

  it('PT-A-32: 上限は 50,000 件。超えるとログに出して古い物から捨てる', () => {
    expect(RECORDS_CAP).toBe(50_000);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = new Records();
    r.enabled = true;
    for (let i = 0; i < RECORDS_CAP + 3; i++) r.push({ kind: 'goal', companyId: 1, goalId: i, day: 0 });
    expect(r.size).toBe(RECORDS_CAP);
    expect(r.dropped).toBe(3);
    const out = r.drain();
    expect(out[0]).toMatchObject({ goalId: 3 });
    expect(out.at(-1)).toMatchObject({ goalId: RECORDS_CAP + 2 });
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});

describe('Company.detail(A0)', () => {
  it('PT-A-32: detail は ledger を通して records に money を積む(会社 ID と tick 付き)', () => {
    const sim = new Simulation(flat(), undefined, { multi: true });
    sim.records.enabled = true;
    sim.tick = 1234;
    const c = sim.playerCompany(7);
    const cash = c.cash;
    c.detail('gift_out', 5000, { counterpartId: 8, note: 'x' });
    expect(sim.records.drain()).toEqual([{ kind: 'money', companyId: 7, tick: 1234, entryKind: 'gift_out', amount: 5000, counterpartId: 8, note: 'x' }]);
    expect(c.cash).toBe(cash); // a detail does not move money
  });

  it('PT-A-32: 読み込んだ会社と1人用の会社(ID 0)にも ledger が付く。records が無効なら何も残らない', () => {
    const a = new Simulation(flat(), undefined, { multi: true });
    a.playerCompany(3);
    const b = new Simulation(flat(), a.state(), { multi: true });
    b.records.enabled = true;
    b.players.get(3)!.detail('hire', 100);
    b.company.detail('loan_borrow', 200);
    expect(b.records.drain().map((e) => (e.kind === 'money' ? [e.companyId, e.entryKind] : null))).toEqual([
      [3, 'hire'],
      [0, 'loan_borrow'],
    ]);
    const off = new Simulation(flat());
    off.company.detail('hire', 1);
    expect(off.records.size).toBe(0);
  });

  it('ledger の付いていない会社の detail は何もしない', () => {
    expect(() => new Company().detail('hire', 1)).not.toThrow();
  });
});
