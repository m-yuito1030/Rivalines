import { describe, expect, it, vi } from 'vitest';
import { Records, type RecordEvent } from '../src/shared/sim/records';
import { DRAIN_EVERY_MS, drainRecords } from './recordsDrain';

const filled = () => {
  const records = new Records();
  records.enabled = true;
  records.push({ kind: 'goal', companyId: 1, goalId: 1, day: 1 });
  records.push({ kind: 'townNews', newsId: 1, tick: 5, townId: 2, x: 3, y: 4, newsKind: 'pop', args: { n: 1000 } });
  return { records };
};

describe('記録の取り出し(A0)', () => {
  it('PT-A-32: DB がないサーバーでは、drain() で取り出して捨てるだけ', () => {
    const sim = filled();
    expect(drainRecords(sim)).toBe(2);
    expect(sim.records.size).toBe(0);
  });

  it('書き手があれば全部を渡す。書き手が失敗してもゲームに例外が出ない', () => {
    const sim = filled();
    const got: RecordEvent[][] = [];
    drainRecords(sim, (e) => got.push(e));
    expect(got[0].map((e) => e.kind)).toEqual(['goal', 'townNews']);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const again = filled();
    expect(() =>
      drainRecords(again, () => {
        throw new Error('disk');
      }),
    ).not.toThrow();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('2秒ごとに取り出す', () => {
    expect(DRAIN_EVERY_MS).toBe(2000);
  });
});
