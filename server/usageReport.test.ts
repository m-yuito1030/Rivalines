import { describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Usage } from './usage';
import { hoursCsv, isDiscordWebhook, sendUsageReport, sourcesCsv, startUsageReport, usageCsv, type Post } from './usageReport';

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

const sentFile = () => join(mkdtempSync(join(tmpdir(), 'ur-')), 'sent');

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

  it('Webhook へ、本文と CSV ファイルを送る。断られたら false を返し、落ちない', async () => {
    let seen: { url: string; body: FormData } | null = null;
    const ok: Post = async (url, init) => ((seen = { url, body: init.body }), { ok: true, status: 204 });
    expect(await sendUsageReport(usage(), 'https://discord.com/api/webhooks/1/a', ok, new Date(T))).toBe(true);
    const payload = JSON.parse(String(seen!.body.get('payload_json')));
    expect(payload.content).toContain('のまとめ');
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
    expect(startUsageReport(u, undefined, sentFile())).toBeNull();
    expect(startUsageReport(u, 'https://example.com/hook', sentFile())).toBeNull();
    const off = new Usage(join(mkdtempSync(join(tmpdir(), 'ur-')), 'usage.json'), false);
    expect(startUsageReport(off, 'https://discord.com/api/webhooks/1/a', sentFile())).toBeNull();
    const t = startUsageReport(u, 'https://discord.com/api/webhooks/1/a', sentFile(), 1_000_000);
    expect(t).not.toBeNull();
    clearInterval(t!);
  });

  it('1日に1回だけ、朝8時(日本時間)を過ぎてから送る。再起動しても送り直さない', async () => {
    vi.useFakeTimers();
    let accept = true;
    let posts = 0;
    const post: Post = async () => (posts++, { ok: accept, status: accept ? 204 : 500 });
    const file = sentFile();
    let at = Date.UTC(2026, 11, 13, 22, 30, 0); // 7:30 on Dec 14 in Japan
    const begin = () => startUsageReport(usage(), 'https://discord.com/api/webhooks/1/a', file, 1000, () => new Date(at), post)!;
    let t = begin();
    await vi.advanceTimersByTimeAsync(3000);
    expect(posts).toBe(0);
    at += 3600_000; // 8:30
    await vi.advanceTimersByTimeAsync(3000);
    expect(posts).toBe(1);
    expect(existsSync(file)).toBe(true);
    clearInterval(t);
    t = begin();
    await vi.advanceTimersByTimeAsync(3000);
    expect(posts).toBe(1);
    // The next day Discord refuses: tried again, but not without end
    accept = false;
    at += 86_400_000;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(posts).toBe(11);
    clearInterval(t);
    vi.useRealTimers();
  });

  it('来た場所と時間ごとの表には、日付・場所・回数だけが入る', () => {
    expect(sourcesCsv(usage().daily())).toContain('2026-12-13,x,2');
    expect(hoursCsv(usage().daily())).toContain('2026-12-13,12,2,0');
  });
});
