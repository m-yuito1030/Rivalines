import { describe, expect, it } from 'vitest';
import { captchaConfig, verifyCaptcha } from './captcha';

const cfg = { siteKey: 'site', secret: 'secret' };
const reply = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

describe('人かどうかの確認(Cloudflare Turnstile)', () => {
  it('鍵が両方あるときだけ有効。どちらかが無ければ確認しない', () => {
    expect(captchaConfig({})).toBeNull();
    expect(captchaConfig({ TURNSTILE_SITE_KEY: 'a' })).toBeNull();
    expect(captchaConfig({ TURNSTILE_SECRET_KEY: 'b' })).toBeNull();
    expect(captchaConfig({ TURNSTILE_SITE_KEY: 'a', TURNSTILE_SECRET_KEY: 'b' })).toEqual({ siteKey: 'a', secret: 'b' });
  });
  it('成功は ok、失敗や空・長すぎ・文字列でないトークンは bad(Cloudflare には聞かない)', async () => {
    expect(await verifyCaptcha(cfg, 'tok', reply({ success: true }))).toBe('ok');
    expect(await verifyCaptcha(cfg, 'tok', reply({ success: false, 'error-codes': ['invalid-input-response'] }))).toBe('bad');
    let asked = 0;
    const spy = (async () => (asked++, { ok: true, json: async () => ({ success: true }) })) as unknown as typeof fetch;
    for (const t of ['', undefined, null, 5, {}, 'x'.repeat(5000)]) expect(await verifyCaptcha(cfg, t, spy)).toBe('bad');
    expect(asked).toBe(0);
  });
  it('Cloudflare に届かない・エラー応答のときは unavailable(呼び出し側が通す)', async () => {
    expect(await verifyCaptcha(cfg, 'tok', (async () => Promise.reject(new Error('down'))) as unknown as typeof fetch)).toBe('unavailable');
    expect(await verifyCaptcha(cfg, 'tok', reply({}, false))).toBe('unavailable');
  });
  it('送る内容: 秘密の鍵とトークンだけ(接続元のアドレスは送らない)', async () => {
    let sent = '';
    const spy = (async (_u: string, init: RequestInit) => ((sent = String(init.body)), { ok: true, json: async () => ({ success: true }) })) as unknown as typeof fetch;
    await verifyCaptcha(cfg, 'tok', spy);
    expect([...new URLSearchParams(sent).keys()].sort()).toEqual(['response', 'secret']);
  });
});
