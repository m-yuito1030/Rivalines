import { describe, expect, it } from 'vitest';
import { SCHEMA } from './db/schema';
import { openDatabase } from './sqlite';
import { Usage, dayKey, parseUsageFile, realDayOf } from './usage';

const file = () => openDatabase(':memory:', SCHEMA);
const T = Date.UTC(2026, 11, 13, 3, 0, 0); // 12:00 on Dec 13 in Japan

describe('利用の記録', () => {
  it('日付は日本時間で区切る', () => {
    expect(dayKey(Date.UTC(2026, 11, 12, 14, 59, 59))).toBe('2026-12-12');
    expect(dayKey(Date.UTC(2026, 11, 12, 15, 0, 0))).toBe('2026-12-13');
  });

  it('1日ごとの合計を数える', () => {
    const u = new Usage(file());
    u.count('visits', T);
    u.count('visits', T + 1000);
    u.count('registerOpens', T);
    u.count('signups', T);
    u.count('visits', T + 86_400_000);
    const d = u.daily();
    expect(d.map((x) => x.date)).toEqual(['2026-12-13', '2026-12-14']);
    expect(d[0]).toMatchObject({ visits: 2, registerOpens: 1, signups: 1, firstStops: 0 });
    expect(d[1].visits).toBe(1);
  });

  it('遊んだ時間と最後に接続した日時、その日に遊んだ人の数を数える', () => {
    const u = new Usage(file());
    u.login(5, T);
    expect(u.player(5, T + 60_000)).toMatchObject({ playSec: 60, online: true });
    u.logout(5, T + 90_000);
    expect(u.player(5, T + 999_999)).toMatchObject({ playSec: 90, lastAt: T + 90_000, online: false });
    // the same account again the same day is not counted twice; the next day is
    u.login(5, T + 200_000);
    u.logout(5, T + 260_000);
    u.login(5, T + 86_400_000);
    const d = u.daily();
    expect(d[0].players).toBe(1);
    expect(d[0].playSec).toBe(150);
    expect(d[1].players).toBe(1);
    expect(u.player(5)?.playSec).toBeGreaterThanOrEqual(150);
  });

  it('接続したままの間も、保存のたびに遊んだ時間へ足される(再起動で失われない)', () => {
    const f = file();
    const u = new Usage(f);
    u.login(7, T);
    u.flush(T + 120_000);
    expect(f.prepare('SELECT PLAY_SEC AS s FROM ACCOUNT_USAGE WHERE ACCOUNT_ID = 7').get()).toEqual({ s: 120 });
    expect(f.prepare("SELECT PLAY_SEC AS s FROM USAGE_DAY WHERE USAGE_DATE = '2026-12-13'").get()).toEqual({ s: 120 });
  });

  it('最初の駅は、1つのアカウントで1回だけ数える。前から持っていたアカウントは数えない', () => {
    const u = new Usage(file());
    expect(u.firstStop(1, T)).toBe(true);
    expect(u.firstStop(1, T + 5)).toBe(false);
    expect(u.hasFirstStop(1)).toBe(true);
    expect(u.firstStop(2, T, true)).toBe(true);
    expect(u.daily()[0].firstStops).toBe(1);
  });

  it('保存して読み直せる。アカウントを消すと、そのアカウントの記録は消え、日ごとの合計は残る', () => {
    const f = file();
    const u = new Usage(f);
    u.count('signups', T);
    u.login(3, T);
    u.logout(3, T + 30_000);
    u.flush(T + 40_000);
    const v = new Usage(f);
    expect(v.daily()[0].signups).toBe(1);
    expect(v.player(3)?.playSec).toBe(30);
    v.forget(3);
    expect(v.player(3)).toBeUndefined();
    expect(v.daily()[0].signups).toBe(1);
    expect(new Usage(f).player(3)).toBeUndefined();
  });

  it('来た場所ごとに数える。形のおかしい目印や、増えすぎた目印は「other」にする', () => {
    const u = new Usage(file());
    u.visit('x', T);
    u.visit('x', T);
    u.visit('twitch', T);
    u.visit('Bad Tag!', T);
    u.visit(undefined, T);
    u.visit('a'.repeat(40), T);
    expect(u.daily()[0].sources).toEqual({ x: 2, twitch: 1, other: 3 });
    expect(u.daily()[0].visits).toBe(6);
    for (let i = 0; i < 40; i++) u.visit(`t${i}`, T);
    expect(Object.keys(u.daily()[0].sources).length).toBeLessThanOrEqual(21);
  });

  it('1時間ごとの開いた回数と、同時に遊んだ最大人数を残す', () => {
    const u = new Usage(file());
    u.visit('x', T); // 12:00 in Japan
    u.visit('x', T + 60_000);
    u.visit('x', T + 3600_000); // 13:00
    u.observe(2, 1, T);
    u.observe(5, 3, T + 1000);
    u.observe(1, 0, T + 2000);
    u.observe(4, 0, T + 3600_000);
    const d = u.daily()[0];
    expect(d.hourVisits[12]).toBe(2);
    expect(d.hourVisits[13]).toBe(1);
    expect(d.hourPeak[12]).toBe(5);
    expect(d.hourPeak[13]).toBe(4);
    expect(d.peakOnline).toBe(5);
    expect(d.peakWatch).toBe(3);
  });

  it('最初の路線は、1つのアカウントで1回だけ数える。昔からある路線は合計に入れない', () => {
    const u = new Usage(file());
    expect(u.firstRoute(1, T)).toBe(true);
    expect(u.firstRoute(1, T + 1000)).toBe(false);
    expect(u.firstRoute(2, T, true)).toBe(true);
    expect(u.daily()[0].firstRoutes).toBe(1);
    expect(u.hasFirstRoute(2)).toBe(true);
  });

  it('登録した日より後にまた来たら、1人につき1回だけ「また来た」と数える', () => {
    const u = new Usage(file());
    u.signup(1, T);
    u.login(1, T);
    u.logout(1, T + 600_000);
    u.login(1, T + 3600_000); // the same day: not a return
    u.logout(1, T + 3700_000);
    expect(u.daily()[0]).toMatchObject({ signups: 1, players: 1, returns: 0 });
    u.login(1, T + 86_400_000); // the next day
    u.logout(1, T + 86_500_000);
    u.login(1, T + 2 * 86_400_000); // a third day: not counted again
    const d = u.daily();
    expect(d.reduce((n, x) => n + x.returns, 0)).toBe(1);
    // An account without a sign-up time (from before the record) is never a "return"
    u.login(9, T);
    u.login(9, T + 86_400_000);
    expect(u.daily().reduce((n, x) => n + x.returns, 0)).toBe(1);
  });

  it('新しい項目も、保存して読み直せる。昔の形の記録も読める', () => {
    const f = file();
    const u = new Usage(f);
    u.visit('x', T);
    u.observe(3, 2, T);
    u.signup(1, T);
    u.firstRoute(1, T);
    u.flush(T);
    const again = new Usage(f);
    expect(again.daily()[0]).toMatchObject({ peakOnline: 3, peakWatch: 2, sources: { x: 1 }, firstRoutes: 0 + 1, signups: 1 });
    expect(again.hasFirstRoute(1)).toBe(true);
    const old = parseUsageFile(JSON.stringify({ days: { '2026-12-01': { visits: 4, signups: 1 } }, players: {} })).days.get('2026-12-01');
    expect(old).toMatchObject({ visits: 4, firstRoutes: 0, peakOnline: 0, sources: {} });
    expect(old?.hourVisits).toHaveLength(24);
  });

  it('PT-A-31: lastDay は最後に接続した日時(lastAt)から日本時間の日の番号を返す。接続中は今日', () => {
    const u = new Usage(file());
    expect(u.lastDay(1, T)).toBeUndefined();
    expect(realDayOf(Date.UTC(2026, 11, 12, 14, 59, 59)) + 1).toBe(realDayOf(Date.UTC(2026, 11, 12, 15, 0, 0)));
    u.login(1, T);
    u.logout(1, T + 60_000);
    expect(u.lastDay(1, T + 3 * 86_400_000)).toBe(realDayOf(T + 60_000));
    u.login(1, T + 5 * 86_400_000);
    expect(u.lastDay(1, T + 5 * 86_400_000 + 1000)).toBe(realDayOf(T) + 5);
  });
});

describe('PT-A-18: 利用の集計の書き込み', () => {
  it('30秒ごとの書き込みは、変わった行だけを1回のトランザクションで書く。何も変わらなければ書かない', () => {
    const db = file();
    const u = new Usage(db);
    u.signup(1, T);
    u.signup(2, T);
    u.flush(T);
    expect(u.writes).toBe(1);
    u.flush(T + 30_000);
    expect(u.writes).toBe(1);
    const before = db.prepare('SELECT UPDATE_COUNT AS n FROM ACCOUNT_USAGE WHERE ACCOUNT_ID = 2').get();
    u.firstStop(1, T + 60_000);
    u.flush(T + 60_000);
    expect(u.writes).toBe(2);
    expect(db.prepare('SELECT UPDATE_COUNT AS n FROM ACCOUNT_USAGE WHERE ACCOUNT_ID = 1').get()).toEqual({ n: 1 });
    expect(db.prepare('SELECT UPDATE_COUNT AS n FROM ACCOUNT_USAGE WHERE ACCOUNT_ID = 2').get()).toEqual(before);
    u.close();
  });
});
