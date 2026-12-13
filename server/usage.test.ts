import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Usage, dayKey } from './usage';

const file = () => join(mkdtempSync(join(tmpdir(), 'usage-')), 'usage.json');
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
    const saved = JSON.parse(readFileSync(f, 'utf8'));
    expect(saved.players['7'].playSec).toBe(120);
    expect(saved.days['2026-12-13'].playSec).toBe(120);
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
  });

  it('次期バージョン(無効)では何も数えず、ファイルも作らない', () => {
    const f = file();
    const u = new Usage(f, false);
    u.count('visits', T);
    u.login(1, T);
    u.flush();
    expect(u.daily()).toEqual([]);
    expect(() => readFileSync(f)).toThrow();
  });
});
