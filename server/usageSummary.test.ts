import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dashboard, morningText } from './usageSummary';
import { Usage } from './usage';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 29, 3, 0, 0); // Tuesday Dec 29, 12:00 in Japan
const fresh = () => new Usage(join(mkdtempSync(join(tmpdir(), 'dash-')), 'usage.json'));
const show = (u: Usage, now = NOW) => dashboard(u.daily(), u.signups(), now);

describe('管理画面のダッシュボード', () => {
  it('昨日までの7日間を、その前の7日間と比べる。今日は入れない', () => {
    const u = fresh();
    u.signup(1, NOW - 14 * DAY);
    u.signup(2, NOW - 8 * DAY);
    u.signup(3, NOW - 7 * DAY);
    u.signup(4, NOW);
    const d = show(u);
    expect(d.week).toMatchObject({ from: '2026-12-22', to: '2026-12-28', signups: 1 });
    expect(d.before).toMatchObject({ from: '2026-12-15', to: '2026-12-21', signups: 2 });
    expect(d.today.signups).toBe(1);
  });

  it('前の7日間の記録がそろっていないときは、比べない。記録が始まる前の日は、0人ではなく「なし」にする', () => {
    const u = fresh();
    u.signup(1, NOW - 9 * DAY);
    u.login(1, NOW - 9 * DAY);
    const d = show(u);
    expect(d.before).toBeNull();
    expect(d.perDay[0]).toEqual({ date: '2026-12-22', players: 0, before: null });
    expect(d.perDay[5].before).toBe(1); // Dec 20
    expect(show(fresh())).toMatchObject({ recordedFrom: null, before: null, reach: { signups: 0 } });
  });

  it('登録した週(月曜始まり)ごとに、どこまで進んだかを数える。4週より前の登録は入れない', () => {
    const u = fresh();
    u.signup(1, NOW); // today: no later day yet
    u.signup(2, NOW - DAY); // Monday, this week
    u.firstStop(2, NOW - DAY);
    u.signup(3, NOW - 2 * DAY); // Sunday, last week
    u.firstStop(3, NOW - 2 * DAY);
    u.firstRoute(3, NOW - DAY);
    u.login(3, NOW - DAY);
    u.signup(4, NOW - 40 * DAY);
    const d = show(u);
    expect(d.weeks.map((w) => [w.from, w.to])).toEqual([
      ['2026-12-28', '2026-12-29'],
      ['2026-12-21', '2026-12-27'],
      ['2026-12-14', '2026-12-20'],
      ['2026-12-07', '2026-12-13'],
    ]);
    expect(d.weeks[0]).toMatchObject({ signups: 2, stops: 1, routes: 0, returned: 0, canReturn: 1 });
    expect(d.weeks[1]).toMatchObject({ signups: 1, stops: 1, routes: 1, returned: 1, canReturn: 1 });
    expect(d.reach).toMatchObject({ signups: 3, stops: 2, routes: 1, returned: 1, canReturn: 2 });
  });
});

describe('朝のまとめ', () => {
  const text = (u: Usage) => morningText(u.daily(), u.signups(), NOW);

  it('昨日1日分を、先週の同じ曜日と並べる', () => {
    const u = fresh();
    u.login(9, NOW - 8 * DAY);
    u.logout(9, NOW - 8 * DAY + 1000);
    u.signup(1, NOW - DAY);
    u.login(1, NOW - DAY);
    u.logout(1, NOW - DAY + 80 * 60_000);
    u.firstStop(1, NOW - DAY);
    const t = text(u);
    expect(t).toContain('12月28日(月)のまとめ');
    expect(t).toContain('遊んだ人 1人(先週の月曜日は1人)');
    expect(t).toContain('新規登録 1人、そのうち駅・停留所を作った人 1人');
    expect(t).toContain('プレイ時間の合計 1時間20分');
    expect(t).not.toContain('気になる点');
  });

  it('気になる点は1つだけ書く。比べる記録がなければ、先週とは比べない', () => {
    const u = fresh();
    for (let i = 0; i < 12; i++) u.visit('x', NOW - DAY);
    expect(text(u)).toContain('ページは12回開かれましたが、新しい登録はありませんでした。');
    expect(text(u)).not.toContain('先週');
    for (let i = 0; i < 4; i++) u.count('registerOpens', NOW - DAY);
    u.signup(1, NOW - DAY);
    expect(text(u)).toContain('登録した1人のうち1人が、まだ駅・停留所を作っていません。');
    expect(text(u)).not.toContain('登録画面は');
    u.firstStop(1, NOW);
    expect(text(u)).toContain('登録画面は4回開かれましたが、登録した人は1人でした。');
  });

  it('昨日の記録がないときも、そのことを伝える', () => {
    expect(text(fresh())).toContain('この日の記録はありません');
  });
});
