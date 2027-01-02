import { describe, expect, it } from 'vitest';
import { crossingAccidentNotice } from './crossingEvents';

const base = { kind: 'crossingAccident' as const, tick: 100, crossing: { x: 30, y: 20 }, counterpartId: 2, counterpartName: '青空交通', routeIds: [1], haltTicks: 1500 };

describe('踏切事故の知らせ', () => {
  it('押すと踏切へ移動する。バスの側は失ったものを、電車の側は止まる時間を書く', () => {
    const bus = crossingAccidentNotice({ ...base, role: 'bus', lostBuses: 2, lostPassengers: 8, lostFreight: 0 });
    expect(bus.action?.go).toEqual({ kind: 'tile', x: 30, y: 20 });
    expect(bus.body).toContain('バスを2台失いました');
    expect(bus.body).toContain('8人');
    expect(bus.body).not.toContain('貨物');
    const train = crossingAccidentNotice({ ...base, role: 'train', lostBuses: 0, lostPassengers: 0, lostFreight: 0 });
    expect(train.body).toContain('約2時間');
    expect(train.key).not.toBe(bus.key);
  });
});
