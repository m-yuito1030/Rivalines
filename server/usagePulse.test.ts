import { afterEach, describe, expect, it, vi } from 'vitest';
import { pulseText, snapshotOf, startUsagePulse } from './usagePulse';
import { Usage } from './usage';

const day = (visits: number, playSec = 0) =>
  ({ date: '2026-12-13', visits, registerOpens: 1, signups: 2, firstStops: 0, firstRoutes: 0, returns: 0, players: 3, playSec }) as Parameters<typeof snapshotOf>[0];

afterEach(() => vi.useRealTimers());

describe('利用状況の知らせ(数分ごと)', () => {
  it('合計と、10分前からの増減を出す', () => {
    const a = snapshotOf(day(7, 600), 0);
    const b = snapshotOf(day(12, 1200), 10 * 60_000);
    const t = pulseText(b, a, 2, 1, new Date(Date.UTC(2026, 11, 13, 3, 0)));
    expect(t).toContain('今日の合計: 開いた 12');
    expect(t).toContain('直近10分の増減: 開いた +5');
    expect(t).toContain('遊んだ時間 +10分');
    expect(t).toContain('遊んでいる 2人 / 観戦 1人');
  });

  it('比べる前の記録がないとき、日が変わったときは、計測中と出す', () => {
    const b = snapshotOf(day(1), 0);
    expect(pulseText(b, undefined, 0, 0, new Date())).toContain('計測中');
    expect(pulseText(b, { ...b, date: '2026-12-12' }, 0, 0, new Date())).toContain('計測中');
  });

  it('5分ごとに送り、2回目からは増減が付く。送り先がないときは何もしない', async () => {
    vi.useFakeTimers();
    const usage = new Usage('/tmp/pulse-test-usage.json', true);
    usage.visit('x');
    const sent: string[] = [];
    let t = Date.now();
    const timer = startUsagePulse(usage, 'https://discord.com/api/webhooks/1/a', () => ({ online: 0, watching: 0 }), {
      send: async (s) => (sent.push(s), true),
      clock: () => t,
    });
    expect(timer).not.toBeNull();
    for (let i = 0; i < 3; i++) {
      t += 5 * 60_000;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    }
    expect(sent).toHaveLength(3);
    expect(sent[0]).toContain('計測中');
    expect(sent[2]).toContain('直近10分の増減');
    clearInterval(timer!);
    expect(startUsagePulse(usage, undefined, () => ({ online: 0, watching: 0 }))).toBeNull();
  });
});
