import { describe, expect, it } from 'vitest';
import type { Facility } from '../src/shared/world/facilities';
import { FacilitySync } from './facilitySync';

const fac = (id: number, over: Partial<Facility> = {}): Facility => ({ id, type: 'cinema', x0: id, y0: id, w: 1, h: 1, name: `f${id}`, ...over }) as Facility;

describe('FacilitySync', () => {
  it('最初の1回と、1つ前より古い版の相手には、全件を送る', () => {
    const s = new FacilitySync();
    s.update(1, [fac(1), fac(2)]);
    const m = s.messageFor(-1);
    expect(m.diff).toBe(false);
    expect(JSON.parse(m.msg).facilities.map((f: Facility) => f.id)).toEqual([1, 2]);
    s.update(2, [fac(1), fac(2, { grade: 2 })]);
    s.update(3, [fac(1), fac(2, { grade: 2 })]);
    expect(s.messageFor(1).diff).toBe(false); // 版1の相手は、2を飛ばしているので全件
  });

  it('1つ前の版の相手には、変わった施設となくなった施設だけを送る', () => {
    const s = new FacilitySync();
    s.update(1, [fac(1), fac(2), fac(3)]);
    s.update(2, [fac(1), fac(2, { grade: 4 }), fac(4)]);
    const m = s.messageFor(1);
    expect(m.diff).toBe(true);
    const d = JSON.parse(m.msg);
    expect(d.type).toBe('facd');
    expect(d.up.map((f: Facility) => f.id)).toEqual([2, 4]);
    expect(d.del).toEqual([3]);
    expect(m.msg.length).toBeLessThan(s.messageFor(-1).msg.length);
  });

  it('同じ版で何度呼んでも作り直さない。見せ方の関数(観戦者向け)が使われる', () => {
    const s = new FacilitySync(({ income: _i, ...rest }) => rest as Facility);
    s.update(1, [fac(1, { income: 999 })]);
    expect(s.messageFor(-1).msg).not.toContain('999');
    const a = s.messageFor(-1).msg;
    s.update(1, [fac(1, { income: 5 })]);
    expect(s.messageFor(-1).msg).toBe(a);
  });
});
