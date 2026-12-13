import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Usage } from './usage';
import { hoursCsv, isDiscordWebhook, sendUsageReport, sourcesCsv, startUsageReport, usageCsv, usageText, type Post } from './usageReport';

const T = Date.UTC(2026, 11, 13, 3, 0, 0);
const usage = () => {
  const u = new Usage(join(mkdtempSync(join(tmpdir(), 'ur-')), 'usage.json'));
  u.visit('x', T);
  u.visit('x', T);
  u.signup(1, T);
  u.login(1, T);
  u.logout(1, T + 600_000);
  return u;
};

describe('Discord への利用状況の送信', () => {
  it('Discord の Webhook の形だけを受け付ける', () => {
    expect(isDiscordWebhook('https://discord.com/api/webhooks/123456/abc_DEF-9')).toBe(true);
    expect(isDiscordWebhook('https://discordapp.com/api/webhooks/123456/abc')).toBe(true);
    expect(isDiscordWebhook('http://discord.com/api/webhooks/123456/abc')).toBe(false);
    expect(isDiscordWebhook('https://example.com/api/webhooks/123456/abc')).toBe(false);
    expect(isDiscordWebhook('https://discord.com.evil.test/api/webhooks/1/a')).toBe(false);
    expect(isDiscordWebhook('')).toBe(false);
  });

  it('CSV は、日本語の見出しと日ごとの行を持ち、Excel 用の印(BOM)で始まる。名前や個人の数字は入らない', () => {
    const csv = usageCsv(usage().daily());
    expect(csv.startsWith('﻿日付,ページを開いた回数')).toBe(true);
    expect(csv).toContain('2026-12-13,2,0,1,0,0,1,0,0,0,10');
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(2);
  });

  it('本文は、今日の行だけを短く書く', () => {
    const text = usageText(usage().daily(), new Date(T));
    expect(text).toContain('2026-12-13 12:00');
    expect(text).toContain('開いた 2 → 登録画面 0 → 登録 1');
    expect(text).toContain('来た場所: x 2');
    expect(usageText([], new Date(T))).toContain('まだ記録がありません');
  });

  it('Webhook へ、本文と CSV ファイルを送る。断られたら false を返し、落ちない', async () => {
    let seen: { url: string; body: FormData } | null = null;
    const ok: Post = async (url, init) => ((seen = { url, body: init.body }), { ok: true, status: 204 });
    expect(await sendUsageReport(usage(), 'https://discord.com/api/webhooks/1/a', ok, new Date(T))).toBe(true);
    const payload = JSON.parse(String(seen!.body.get('payload_json')));
    expect(payload.content).toContain('利用状況');
    expect(payload.allowed_mentions).toEqual({ parse: [] });
    const file = seen!.body.get('files[0]') as File;
    expect(file.name).toBe('usage.csv');
    expect(await file.text()).toContain('2026-12-13');
    expect((seen!.body.get('files[1]') as File).name).toBe('sources.csv');
    expect((seen!.body.get('files[2]') as File).name).toBe('hours.csv');
    expect(await sendUsageReport(usage(), 'https://discord.com/api/webhooks/1/a', async () => ({ ok: false, status: 429 }))).toBe(false);
    expect(await sendUsageReport(usage(), 'https://discord.com/api/webhooks/1/a', async () => Promise.reject(new Error('down')))).toBe(false);
  });

  it('アドレスが空・形が違う・次期バージョン(記録しない)のときは、送る仕組みを始めない', () => {
    const u = usage();
    expect(startUsageReport(u, undefined)).toBeNull();
    expect(startUsageReport(u, 'https://example.com/hook')).toBeNull();
    const off = new Usage(join(mkdtempSync(join(tmpdir(), 'ur-')), 'usage.json'), false);
    expect(startUsageReport(off, 'https://discord.com/api/webhooks/1/a')).toBeNull();
    const t = startUsageReport(u, 'https://discord.com/api/webhooks/1/a', 1_000_000);
    expect(t).not.toBeNull();
    clearInterval(t!);
  });

  it('1日に1回だけ、夜10時(日本時間)を過ぎてから送る', async () => {
    const posts: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => (posts.push(url), { ok: true, status: 204 })) as unknown as typeof fetch;
    let nowMs = Date.UTC(2026, 11, 13, 12, 0, 0); // 21:00 in Japan
    const t = startUsageReport(usage(), 'https://discord.com/api/webhooks/1/a', 5, () => new Date(nowMs));
    await new Promise((r) => setTimeout(r, 30));
    expect(posts).toHaveLength(0);
    nowMs = Date.UTC(2026, 11, 13, 13, 5, 0); // 22:05
    await new Promise((r) => setTimeout(r, 40));
    expect(posts).toHaveLength(1);
    nowMs = Date.UTC(2026, 11, 13, 14, 30, 0); // still the same day
    await new Promise((r) => setTimeout(r, 40));
    expect(posts).toHaveLength(1);
    nowMs = Date.UTC(2026, 11, 14, 13, 5, 0); // the next day
    await new Promise((r) => setTimeout(r, 40));
    expect(posts).toHaveLength(2);
    clearInterval(t!);
    globalThis.fetch = real;
  });

  it('来た場所と時間ごとの表には、日付・場所・回数だけが入る', () => {
    expect(sourcesCsv(usage().daily())).toContain('2026-12-13,x,2');
    expect(hoursCsv(usage().daily())).toContain('2026-12-13,12,2,0');
  });
});
