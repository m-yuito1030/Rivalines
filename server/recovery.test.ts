import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCALES } from '../src/shared/i18n';
import { Accounts, normalizeEmail } from './accounts';
import { mailConfig } from './mail';
import { Recovery } from './recovery';

const L = LOCALES.ja;
const cfg = mailConfig({ MAIL_API_KEY: 'k', MAIL_FROM: 'R <n@example.com>', PUBLIC_URL: 'https://example.com' })!;

/** A mail service that records what it was asked to send */
function fakeMail() {
  const sent: { to: string; subject: string; text: string }[] = [];
  const fetcher = (async (_u: unknown, init: RequestInit) => {
    const b = JSON.parse(String(init.body)) as { to: string[]; subject: string; text: string };
    sent.push({ to: b.to[0], subject: b.subject, text: b.text });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  return { sent, fetcher };
}
const linkOf = (text: string, key: string) => new RegExp(`\\?${key}=(\\S+)`).exec(text)![1];

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'rec-'));
  const file = join(dir, 'a.json');
  const accounts = new Accounts(file);
  const m = fakeMail();
  const rec = new Recovery(accounts, cfg, m.fetcher);
  const taro = await accounts.register('taro', 'secret12');
  if (!taro.ok) throw new Error('register');
  return { dir, file, accounts, rec, m, taro: taro.account };
}

describe('メールアドレスの扱い', () => {
  it('形の確認と正規化', () => {
    expect(normalizeEmail('  Taro@Example.COM ')).toBe('taro@example.com');
    for (const bad of ['', 'taro', 'taro@', '@example.com', 'a b@example.com', 'a@b', 'a@b,c.com', 42, null]) expect(normalizeEmail(bad)).toBeNull();
  });

  it('確認のリンクを開くまで保存されず、保存されるのはハッシュだけ(アドレスそのものはファイルに残らない)', async () => {
    const { file, accounts, rec, m, taro } = await setup();
    expect(await rec.sendConfirm(taro, 'Taro@Example.com', L)).toBeNull();
    expect(accounts.recoveryState(taro.id).hasEmail).toBe(false); // まだ確認前
    expect(accounts.byEmail('taro@example.com')).toBeUndefined();
    expect(rec.confirm(linkOf(m.sent[0].text, 'confirm'), L).status).toBe(200);
    expect(accounts.byEmail('TARO@example.com')?.name).toBe('taro');
    accounts.flush();
    const raw = readFileSync(file.replace(/json$/, 'db'), 'latin1');
    expect(raw).not.toContain('taro@example.com');
    expect(raw).not.toContain('example.com');
    expect(new Accounts(file).byEmail('taro@example.com')?.name).toBe('taro'); // 再起動しても残る
  });

  it('同じアドレスは1つのアカウントにだけ。別の人が先に使っていれば、確認メールを送らない', async () => {
    const { accounts, rec, m, taro } = await setup();
    await rec.sendConfirm(taro, 'a@example.com', L);
    rec.confirm(linkOf(m.sent[0].text, 'confirm'), L);
    const hanako = await accounts.register('hanako', 'secret12');
    if (!hanako.ok) throw new Error('register');
    expect(await rec.sendConfirm(hanako.account, 'A@example.com', L)).toMatch(/ほかのアカウント/);
    expect(m.sent).toHaveLength(1);
  });

  it('リンクは改ざん・期限切れ・別の種類では使えない', async () => {
    const { accounts, rec, m, taro } = await setup();
    await rec.sendConfirm(taro, 'a@example.com', L);
    const t = linkOf(m.sent[0].text, 'confirm');
    expect(accounts.confirmEmail(t.slice(0, -1) + (t.endsWith('0') ? '1' : '0'))).toBeNull();
    expect(accounts.confirmEmail(t.replace(/^e1\.\d+/, 'e1.1000000000000'))).toBeNull();
    expect(accounts.confirmEmail('r' + t.slice(1))).toBeNull();
    expect(accounts.confirmEmail(undefined)).toBeNull();
    expect(accounts.confirmEmail(t)?.name).toBe('taro');
  });

  it('消すと、そのアドレスでは見つからない。退会しても同じ', async () => {
    const { accounts, rec, m, taro } = await setup();
    await rec.sendConfirm(taro, 'a@example.com', L);
    rec.confirm(linkOf(m.sent[0].text, 'confirm'), L);
    expect(accounts.clearEmail(taro.id)).toBe(true);
    expect(accounts.byEmail('a@example.com')).toBeUndefined();
    await rec.sendConfirm(taro, 'a@example.com', L);
    rec.confirm(linkOf(m.sent[1].text, 'confirm'), L);
    accounts.remove(taro.id);
    expect(accounts.byEmail('a@example.com')).toBeUndefined();
  });
});

describe('忘れたとき(メール)', () => {
  it('登録済みのアドレスには名前と再設定リンクを送り、未登録でも答えは同じ(探りを入れられない)', async () => {
    const { rec, m, taro } = await setup();
    await rec.sendConfirm(taro, 'a@example.com', L);
    rec.confirm(linkOf(m.sent[0].text, 'confirm'), L);
    const known = await rec.forgot('a@example.com', L);
    const unknown = await rec.forgot('nobody@example.com', L);
    expect(known).toEqual(unknown);
    expect(m.sent).toHaveLength(2); // 確認 + 再設定(未登録には送らない)
    expect(m.sent[1].to).toBe('a@example.com');
    expect(m.sent[1].text).toContain('「taro」');
  });

  it('リンクで新しいパスワードを決められる。使えるのは1回で、古いパスワードは使えなくなる', async () => {
    const { accounts, rec, m, taro } = await setup();
    await rec.sendConfirm(taro, 'a@example.com', L);
    rec.confirm(linkOf(m.sent[0].text, 'confirm'), L);
    await rec.forgot('a@example.com', L);
    const t = linkOf(m.sent[1].text, 'reset');
    expect((await rec.reset(t, '12', L)).status).toBe(400); // 短すぎる
    const r = await rec.reset(t, 'newsecret1', L);
    expect(r.status).toBe(200);
    expect(await accounts.verify('taro', 'secret12')).toBeNull();
    expect((await accounts.verify('taro', 'newsecret1'))?.name).toBe('taro');
    expect((await rec.reset(t, 'another123', L)).status).toBe(400); // 2回目は無効
  });

  it('同じアドレスに1時間に送るメールは3通まで', async () => {
    const { rec, m, taro } = await setup();
    await rec.sendConfirm(taro, 'a@example.com', L);
    rec.confirm(linkOf(m.sent[0].text, 'confirm'), L);
    for (let i = 0; i < 6; i++) await rec.forgot('a@example.com', L);
    expect(m.sent).toHaveLength(3);
  });

  it('メールの設定がなければ使えない(送らない)', async () => {
    const { accounts, m } = await setup();
    const off = new Recovery(accounts, null, m.fetcher);
    expect((await off.forgot('a@example.com', L)).status).toBe(503);
    expect(m.sent).toHaveLength(0);
  });

  it('利用停止中のアカウントには送らない', async () => {
    const { accounts, rec, m, taro } = await setup();
    await rec.sendConfirm(taro, 'a@example.com', L);
    rec.confirm(linkOf(m.sent[0].text, 'confirm'), L);
    accounts.setBan(taro.id, 'test');
    await rec.forgot('a@example.com', L);
    expect(m.sent).toHaveLength(1);
  });
});

describe('復旧コード', () => {
  it('名前とコードで新しいパスワードを決められる。コードは使い切りで、新しいコードが出る', async () => {
    const { accounts, rec, taro } = await setup();
    const code = accounts.issueRecoveryCode(taro.id)!;
    expect(code).toMatch(/^[2-9A-Z]{5}(-[2-9A-Z]{5}){3}$/);
    expect(accounts.recoveryState(taro.id).hasCode).toBe(true);
    const r = await rec.byCode('TARO', code.toLowerCase().replace(/-/g, ' '), 'newsecret1', L); // 大文字小文字・区切りは問わない
    expect(r.status).toBe(200);
    const next = r.body.code as string;
    expect(next).not.toBe(code);
    expect((await accounts.verify('taro', 'newsecret1'))?.name).toBe('taro');
    expect((await rec.byCode('taro', code, 'again12345', L)).status).toBe(400); // 古いコードは無効
    expect((await rec.byCode('taro', next, 'again12345', L)).status).toBe(200);
  });

  it('名前がない・コードがない・違うコードは、同じ答え', async () => {
    const { accounts, rec, taro } = await setup();
    const a = await rec.byCode('taro', 'AAAAA-BBBBB-CCCCC-DDDDD', 'newsecret1', L); // コード未発行
    accounts.issueRecoveryCode(taro.id);
    const b = await rec.byCode('taro', 'AAAAA-BBBBB-CCCCC-DDDDD', 'newsecret1', L);
    const c = await rec.byCode('nobody', 'AAAAA-BBBBB-CCCCC-DDDDD', 'newsecret1', L);
    expect(a.body).toEqual(b.body);
    expect(b.body).toEqual(c.body);
  });

  it('コードは再起動後も有効で、ファイルには平文で残らない', async () => {
    const { file, accounts, taro } = await setup();
    const code = accounts.issueRecoveryCode(taro.id)!;
    expect(readFileSync(file.replace(/json$/, 'db'), 'latin1')).not.toContain(code.replace(/-/g, '').slice(0, 8));
    const again = new Accounts(file);
    expect((await again.recoverWithCode('taro', code, 'newsecret1')).ok).toBe(true);
  });
});
