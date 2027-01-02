import { createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../src/shared/i18n';
import { Accounts, normalizeEmail } from './accounts';
import { EmailVault } from './emailVault';
import { mailConfig } from './mail';
import { Recovery } from './recovery';

/** The bytes of the server's database file and its -wal file */
const dbBytes = (file: string): string =>
  [join(dirname(file), 'rivalines.db'), join(dirname(file), 'rivalines.db-wal')].map((f) => (existsSync(f) ? readFileSync(f, 'latin1') : '')).join('');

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
const vault = new EmailVault('k'.repeat(32));
const codeOf = (text: string) => /\d{6}/.exec(text)![0];
const linkOf = (text: string, key: string) => new RegExp(`\\?${key}=(\\S+)`).exec(text)![1];

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'rec-'));
  const file = join(dir, 'a.json');
  const accounts = new Accounts(file, { vault });
  const m = fakeMail();
  const rec = new Recovery(accounts, cfg, m.fetcher);
  const taro = await accounts.register('taro', 'secret12');
  if (!taro.ok) throw new Error('register');
  return { dir, file, accounts, rec, m, taro: taro.account };
}
type Env = Awaited<ReturnType<typeof setup>>;
/** Put an address on taro the way the settings screen does, then forget the mails sent so far */
async function giveEmail({ rec, m, taro }: Env, email = 'a@example.com') {
  const r = await rec.startChange(taro, email, L);
  expect((await rec.finishChange(taro, r.body.pending, codeOf(m.sent.at(-1)!.text), L)).status).toBe(200);
}

describe('メールアドレスの扱い', () => {
  it('形の確認と正規化', () => {
    expect(normalizeEmail('  Taro@Example.COM ')).toBe('taro@example.com');
    for (const bad of ['', 'taro', 'taro@', '@example.com', 'a b@example.com', 'a@b', 'a@b,c.com', 42, null]) expect(normalizeEmail(bad)).toBeNull();
    // A mail server would read these as another address, so each spelling would get its own allowance
    for (const bad of ['v%example.com@[127.0.0.1]', 'v%example.com@a.com', 'example.com!v@a.com', 'v@example.com.', 'v@1.2.3.4', 'v@-a.com', '-v@a.com', 'v@ex\u3002com'])
      expect(normalizeEmail(bad)).toBeNull();
  });

  it('新規登録は、メールのコードを入れて初めてアカウントができる。コードは1回だけ使える', async () => {
    const { accounts, rec, m } = await setup();
    expect((await rec.startSignup('hanako', 'secret12', 'not-an-address', L)).status).toBe(400);
    const r = await rec.startSignup('hanako', 'secret12', ' Hana@Example.com ', L);
    expect(r.status).toBe(200);
    expect(accounts.byName('hanako')).toBeUndefined();
    expect(m.sent[0].to).toBe('hana@example.com');
    const code = codeOf(m.sent[0].text);
    expect(JSON.stringify(r.body)).not.toContain(code);
    const wrong = code === '000000' ? '000001' : '000000';
    expect(rec.finishSignup(r.body.pending, wrong, L).status).toBe(400);
    expect(rec.finishSignup(r.body.pending, ` ${code.slice(0, 3)} ${code.slice(3)}`, L).account?.name).toBe('hanako');
    expect(rec.finishSignup(r.body.pending, code, L).status).toBe(400);
    // Logging in works by name and by address
    expect((await accounts.verify('HANA@example.com', 'secret12'))?.name).toBe('hanako');
    expect(await accounts.verify('hana@example.com', 'wrong-one')).toBeNull();
    expect((await accounts.verify('hanako', 'secret12'))?.name).toBe('hanako');
  });

  it('コードは5回まちがえるか、30分たつと使えなくなる', async () => {
    const { rec, m } = await setup();
    const r = await rec.startSignup('hanako', 'secret12', 'h@example.com', L);
    const code = codeOf(m.sent[0].text);
    for (let i = 0; i < 5; i++) expect(rec.finishSignup(r.body.pending, code === '111111' ? '222222' : '111111', L).status).toBe(400);
    expect(rec.finishSignup(r.body.pending, code, L).status).toBe(400);
    const r2 = await rec.startSignup('hanako', 'secret12', 'h@example.com', L);
    vi.useFakeTimers({ now: Date.now() + 31 * 60_000, toFake: ['Date'] });
    expect(rec.finishSignup(r2.body.pending, codeOf(m.sent[1].text), L).status).toBe(400);
    vi.useRealTimers();
  });

  it('登録済みのアドレスで登録しても、画面の答えは同じ。持ち主にだけメールで知らせ、コードは送らない', async () => {
    const env = await setup();
    const { accounts, rec, m } = env;
    await giveEmail(env);
    const known = await rec.startSignup('hanako', 'secret12', 'A@example.com', L);
    const fresh = await rec.startSignup('jiro', 'secret12', 'j@example.com', L);
    expect(Object.keys(known.body)).toEqual(Object.keys(fresh.body));
    expect(known.status).toBe(fresh.status);
    expect(m.sent[1]).toMatchObject({ to: 'a@example.com' });
    expect(m.sent[1].text).toContain('「taro」');
    expect(m.sent[1].text).not.toMatch(/\d{6}/);
    expect(rec.finishSignup(known.body.pending, '000000', L).status).toBe(400);
    expect(accounts.byName('hanako')).toBeUndefined();
  });

  it('待っているあいだに名前やアドレスが取られたら、あとの人は登録できない', async () => {
    const { accounts, rec, m } = await setup();
    const a = await rec.startSignup('hanako', 'secret12', 'h@example.com', L);
    const b = await rec.startSignup('Hanako', 'secret12', 'i@example.com', L);
    const c = await rec.startSignup('jiro', 'secret12', 'h@example.com', L);
    expect(rec.finishSignup(a.body.pending, codeOf(m.sent[0].text), L).status).toBe(200);
    expect(rec.finishSignup(b.body.pending, codeOf(m.sent[1].text), L).body.reason).toMatch(/名前/);
    expect(rec.finishSignup(c.body.pending, codeOf(m.sent[2].text), L).body.reason).toMatch(/メールアドレス/);
    expect(accounts.count).toBe(2);
  });

  it('アドレスは暗号化して保存する。本人には表示でき、DB には平文で出ない', async () => {
    const env = await setup();
    const { file, accounts, taro } = env;
    await giveEmail(env, 'Taro@Example.com');
    expect(accounts.recoveryState(taro.id).email).toBe('taro@example.com');
    const raw = dbBytes(file);
    expect(raw).not.toMatch(/taro@|example\.com/i);
    const again = new Accounts(file, { vault });
    expect(again.emailOf(taro.id)).toBe('taro@example.com');
    // With another key the server does not start: it would store new addresses with a second key
    expect(() => new Accounts(file, { vault: new EmailVault('z'.repeat(32)) })).toThrow(/EMAIL_KEY/);
  });

  it('暗号化した値は、別のアカウントに移したり書き換えたりすると開けない。短い鍵は受け付けない', () => {
    const s = vault.seal(1, 'a@example.com');
    expect(vault.open(1, s)).toBe('a@example.com');
    expect(vault.seal(1, 'a@example.com')).not.toBe(s);
    expect(vault.open(2, s)).toBeNull();
    expect(vault.open(1, s.slice(0, -2) + (s.endsWith('AA') ? 'BB' : 'AA'))).toBeNull();
    expect(vault.open(1, 'v1.')).toBeNull();
    expect(() => new EmailVault('short')).toThrow();
  });

  it('アドレスを変えると、前のアドレスに知らせる。ほかの人のコードでは変えられない。退会したアドレスはまた使える', async () => {
    const env = await setup();
    const { accounts, rec, m, taro } = env;
    await giveEmail(env);
    const jiro = await accounts.register('jiro', 'secret12');
    if (!jiro.ok) throw new Error('register');
    const r = await rec.startChange(taro, 'new@example.com', L);
    const code = codeOf(m.sent.at(-1)!.text);
    expect((await rec.finishChange(jiro.account, r.body.pending, code, L)).status).toBe(400);
    expect((await rec.finishChange(taro, r.body.pending, code, L)).status).toBe(200);
    expect(m.sent.at(-1)).toMatchObject({ to: 'a@example.com' });
    expect(accounts.byEmail('a@example.com')).toBeUndefined();
    expect(accounts.byEmail('new@example.com')?.name).toBe('taro');
    accounts.remove(taro.id);
    expect(accounts.byEmail('new@example.com')).toBeUndefined();
  });

  it('送れなかったときは、そう答える(コード待ちにしない)', async () => {
    const { accounts } = await setup();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const down = new Recovery(accounts, cfg, (async () => new Response('{}', { status: 429 })) as typeof fetch);
    expect((await down.startSignup('hanako', 'secret12', 'h@example.com', L)).status).toBe(502);
  });
});

describe('忘れたとき(メール)', () => {
  it('登録済みのアドレスには名前と再設定リンクを送り、未登録でも答えは同じ(探りを入れられない)', async () => {
    const env = await setup();
    const { rec, m } = env;
    await giveEmail(env);
    const known = await rec.forgot('a@example.com', L);
    const unknown = await rec.forgot('nobody@example.com', L);
    expect(known).toEqual(unknown);
    expect(m.sent).toHaveLength(2); // 確認 + 再設定(未登録には送らない)
    expect(m.sent[1].to).toBe('a@example.com');
    expect(m.sent[1].text).toContain('「taro」');
  });

  it('リンクで新しいパスワードを決められる。使えるのは1回で、古いパスワードは使えなくなる', async () => {
    const env = await setup();
    const { accounts, rec, m } = env;
    await giveEmail(env);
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
    const env = await setup();
    const { rec, m } = env;
    await giveEmail(env);
    for (let i = 0; i < 6; i++) await rec.forgot('a@example.com', L);
    expect(m.sent).toHaveLength(1 + 3); // the code for the address, and three reset mails
  });

  it('メールの設定がなければ使えない(送らない)', async () => {
    const { accounts, m } = await setup();
    const off = new Recovery(accounts, null, m.fetcher);
    expect((await off.forgot('a@example.com', L)).status).toBe(503);
    expect(m.sent).toHaveLength(0);
  });

  it('利用停止中のアカウントには送らない', async () => {
    const env = await setup();
    const { accounts, rec, m, taro } = env;
    await giveEmail(env);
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
    expect(dbBytes(file)).not.toContain(code.replace(/-/g, '').slice(0, 8));
    const again = new Accounts(file);
    expect((await again.recoverWithCode('taro', code, 'newsecret1')).ok).toBe(true);
  });
});

describe('DB移行後の監査で見つかった問題', () => {
  it('アドレスを探すための値は EMAIL_KEY で作る(データの中の token.secret だけでは照合できない)。前の版の値は、起動のときに作り直す', async () => {
    const env = await setup();
    await giveEmail(env);
    const secret = Buffer.from(readFileSync(join(env.dir, 'token.secret'), 'utf8').trim(), 'hex');
    const old = createHmac('sha256', secret).update('email|a@example.com').digest('hex');
    expect(env.taro.eh).not.toBe(old);
    const db = new DatabaseSync(join(dirname(env.file), 'rivalines.db'));
    db.prepare('UPDATE ACCOUNT SET EMAIL_HASH = ?').run(old);
    db.close();
    expect(new Accounts(env.file, { vault }).byEmail('a@example.com')?.name).toBe('taro');
    expect(new Accounts(env.file, { vault }).byEmail('a@example.com')?.eh).toBe(env.taro.eh);
  });

  it('他人が登録や「+」付きの書き方でメールを使い切っても、持ち主の再設定メールは届く', async () => {
    const env = await setup();
    const { rec, m } = env;
    await giveEmail(env);
    const before = m.sent.length;
    const st: number[] = [];
    for (const e of ['a@example.com', 'a+1@example.com', 'a+2@example.com', 'a+3@example.com']) st.push((await rec.startSignup('hanako', 'secret12', e, L)).status);
    expect(st).toEqual([200, 200, 200, 429]);
    expect(m.sent.length - before).toBe(3);
    await rec.forgot('a@example.com', L);
    expect(m.sent.at(-1)!.text).toContain('reset=');
  });

  it('サーバー全体で送る数にも、種類ごとの上限がある。1つのアカウントが変更で送れるのは1日5通まで', async () => {
    const { accounts, m, taro } = await setup();
    const few = new Recovery(accounts, cfg, m.fetcher, 3, 2);
    const st: number[] = [];
    for (let i = 0; i < 3; i++) st.push((await few.startSignup('hanako', 'secret12', `x${i}@example.com`, L)).status);
    expect(st).toEqual([200, 200, 503]);
    const rec = new Recovery(accounts, cfg, m.fetcher);
    st.length = 0;
    for (let i = 0; i < 6; i++) st.push((await rec.startChange(taro, `y${i}@example.com`, L)).status);
    expect(st).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('再設定の答えは、メールの送信を待たない(かかる時間で登録の有無が分からない)', async () => {
    const env = await setup();
    await giveEmail(env);
    const slow = new Recovery(env.accounts, cfg, (() => new Promise(() => {})) as unknown as typeof fetch);
    expect((await slow.forgot('a@example.com', L)).status).toBe(200);
  });

  it('アドレスを変えると、前のアドレスに送ったリンクは使えない。パスワードを変えると、前の復旧コードは使えない', async () => {
    const env = await setup();
    const { accounts, rec, m, taro } = env;
    await giveEmail(env);
    await rec.forgot('a@example.com', L);
    const link = linkOf(m.sent.at(-1)!.text, 'reset');
    const code = accounts.issueRecoveryCode(taro.id)!;
    await giveEmail(env, 'b@example.com');
    expect((await rec.reset(link, 'stolen123', L)).status).toBe(400);
    await accounts.setPassword(taro.id, 'changed123');
    expect((await rec.byCode('taro', code, 'stolen123', L)).status).toBe(400);
  });
});
