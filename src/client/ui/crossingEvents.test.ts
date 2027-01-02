import { describe, expect, it } from 'vitest';
import { bigDelayNotice, crossingAccidentNotice } from './crossingEvents';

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

describe('同じ会社の踏切事故と、大幅な遅れの知らせ', () => {
  it('自社どうしの事故は、失ったバスと電車の止まる時間を1件に書く', () => {
    const n = crossingAccidentNotice({ ...base, counterpartId: 0, counterpartName: '', role: 'bus', lostBuses: 1, lostPassengers: 0, lostFreight: 0 });
    expect(n.body).toContain('自社の電車と自社のバス');
    expect(n.body).toContain('約2時間');
  });

  it('大幅な遅れは路線と停留所の名前と原因を書き、押すと停留所へ移動する', () => {
    const n = bigDelayNotice(
      { kind: 'bigDelay', tick: 5, routeId: 3, stopId: 7, lateMin: 42, mainReason: 'crossing' },
      { route: () => '駅前線', stop: () => ({ name: '中央駅' }) },
    );
    expect(n.body).toContain('駅前線は、中央駅でダイヤより42分遅れています。');
    expect(n.body).toContain('遅延の原因: 踏切');
    expect(n.action?.go).toEqual({ kind: 'stop', id: 7 });
  });
});
