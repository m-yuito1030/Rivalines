import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Alerts, gathered } from './alerts';
import { DEFAULT_LIMITS, Watchdog, type Reading } from './watchdog';

const T = Date.UTC(2026, 11, 13, 3, 0, 0);
const MIN = 60_000;
const ok: Reading = { throttled: false, loopMs: 5, errors: 0, rssMB: 400, streamers: 1 };

const rig = (file?: string, bootAt = T - 3600_000) => {
  const sent: string[] = [];
  const alerts = new Alerts(async (t) => (sent.push(t), true));
  const dog = new Watchdog(alerts, DEFAULT_LIMITS, file, bootAt);
  return { sent, alerts, dog };
};

describe('知らせ', () => {
  it('同じ問題は1回だけ知らせ、時間がたってもまだあれば、もう一度知らせる。なくなったら「回復」を知らせる', () => {
    const sent: string[] = [];
    const a = new Alerts(async (t) => (sent.push(t), true), 1000);
    a.raise('x', '重い', 0);
    a.raise('x', '重い', 500);
    expect(sent).toEqual(['【知らせ】重い']);
    a.raise('x', '重い', 1500);
    expect(sent).toHaveLength(2);
    a.clear('x', '戻った');
    a.clear('x', '戻った');
    expect(sent).toEqual(['【知らせ】重い', '【知らせ】重い', '【回復】戻った']);
  });

  it('送り先がないときは、何も送らず、落ちない', () => {
    const a = Alerts.fromUrl(undefined);
    expect(a.enabled).toBe(false);
    a.raise('x', 'a');
    a.notice('b');
    expect(Alerts.fromUrl('https://example.com/hook').enabled).toBe(false);
    expect(Alerts.fromUrl('https://discord.com/api/webhooks/1/a').enabled).toBe(true);
  });
});

describe('見張り', () => {
  it('問題がなければ、何も知らせない', () => {
    const { sent, dog } = rig();
    for (let i = 0; i < 20; i++) dog.tick(ok, T + i * 30_000);
    expect(sent).toEqual([]);
  });

  it('重い状態が続くと知らせ、戻ると回復を知らせる。1回だけ重くても知らせない', () => {
    const { sent, dog } = rig();
    dog.tick({ ...ok, loopMs: 200 }, T);
    dog.tick(ok, T + 30_000);
    expect(sent).toEqual([]);
    for (let i = 0; i < 5; i++) dog.tick({ ...ok, throttled: true }, T + (2 + i) * 30_000);
    expect(sent.filter((s) => s.includes('重くなっています'))).toHaveLength(1);
    dog.tick(ok, T + 10 * 30_000);
    expect(sent.at(-1)).toContain('【回復】');
  });

  it('エラーが短い間に続くと知らせる。少しなら知らせない', () => {
    const a = rig();
    a.dog.tick({ ...ok, errors: 2 }, T);
    expect(a.sent).toEqual([]);
    a.dog.tick({ ...ok, errors: 7 }, T + MIN);
    expect(a.sent.some((s) => s.includes('エラーが続いています'))).toBe(true);
    a.dog.tick({ ...ok, errors: 7 }, T + 12 * MIN);
    expect(a.sent.at(-1)).toContain('エラーは出なくなりました');
  });

  it('メモリが上限を超えたら知らせる', () => {
    const { sent, dog } = rig();
    dog.tick({ ...ok, rssMB: 2500 }, T);
    expect(sent[0]).toContain('メモリ');
  });

  it('配信の画面が一度つながったあとで10分以上切れたら知らせ、戻ったら回復を知らせる', () => {
    const { sent, dog } = rig();
    dog.tick(ok, T);
    dog.tick({ ...ok, streamers: 0 }, T + 5 * MIN);
    expect(sent).toEqual([]);
    dog.tick({ ...ok, streamers: 0 }, T + 11 * MIN);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('配信の画面');
    dog.tick(ok, T + 12 * MIN);
    expect(sent.at(-1)).toContain('【回復】配信の画面');
  });

  it('配信がまだ一度もつながっていないときは、知らせない(配信を使っていない世界)', () => {
    const { sent, dog } = rig();
    for (let i = 0; i < 30; i++) dog.tick({ ...ok, streamers: 0 }, T + i * MIN);
    expect(sent).toEqual([]);
  });

  it('サーバーを起動した直後は、配信の画面が戻るのを待つ。1日以上切れていたら、止めたものとみなして知らせない', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'wd-')), 'stream');
    writeFileSync(f, String(T - 3600_000));
    const a = rig(f, T);
    a.dog.tick({ ...ok, streamers: 0 }, T + MIN);
    expect(a.sent).toEqual([]);
    a.dog.tick({ ...ok, streamers: 0 }, T + 11 * MIN);
    expect(a.sent).toHaveLength(1);
    const old = rig(f, T + 3 * 86_400_000);
    old.dog.tick({ ...ok, streamers: 0 }, T + 3 * 86_400_000 + 20 * MIN);
    expect(old.sent).toEqual([]);
  });
});

describe('続けて起きることの知らせ', () => {
  it('最初はすぐ送り、続いた分は10分ごとに1つにまとめる', () => {
    vi.useFakeTimers();
    const sent: number[] = [];
    const tell = gathered((n) => sent.push(n));
    tell();
    expect(sent).toEqual([1]);
    tell();
    tell();
    expect(sent).toEqual([1]);
    vi.advanceTimersByTime(10 * 60_000);
    expect(sent).toEqual([1, 2]);
    vi.advanceTimersByTime(20 * 60_000);
    tell();
    expect(sent).toEqual([1, 2, 1]);
    vi.useRealTimers();
  });
});
