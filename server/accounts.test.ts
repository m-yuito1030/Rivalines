import { createHmac } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Accounts } from './accounts';

describe('会社名・プロフィール', () => {
  it('保存でき、長すぎる・不正な色は拒否。タグや制御文字は除かれ、再読み込みしても残る', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'acc-')), 'a.json');
    const acc = new Accounts(file);
    const r = await acc.register('taro', 'secret12');
    expect(r.ok).toBe(true);
    const id = acc.byId(1)!.id;
    expect(acc.setProfile(id, { company: '白見<b>急行</b>', bio: 'よろしく\n', color: 0x112233 })).toBeNull();
    expect(acc.byId(id)!.company).toBe('白見b急行/b');
    expect(acc.setProfile(id, { company: 'あ'.repeat(21), bio: '', color: 0 })).toMatch(/20文字/);
    expect(acc.setProfile(id, { company: 'a', bio: 'x'.repeat(121), color: 0 })).toMatch(/120文字/);
    expect(acc.setProfile(id, { company: 'a', bio: '', color: -1 })).toMatch(/色/);
    expect(acc.setProfile(id, { company: 'a', bio: '', color: 1.5 })).toMatch(/色/);
    expect(acc.setProfile(id, { company: '', bio: '', color: 5 })).toBeNull();
    expect(acc.byId(id)!.company).toBeUndefined(); // 空にすると未設定(アカウント名)に戻る
    expect(new Accounts(file).byId(id)!.color).toBe(5);
  });
});

describe('ログインのトークン', () => {
  it('署名つきで、サーバーを作り直しても有効。改ざん・期限切れ・別の鍵は無効', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tok-'));
    const file = join(dir, 'a.json');
    const acc = new Accounts(file);
    await acc.register('hanako', 'secret12');
    const t = acc.issueToken(1);
    expect(acc.fromToken(t)?.name).toBe('hanako');
    expect(new Accounts(file).fromToken(t)?.name).toBe('hanako'); // 再起動後も有効
    expect(acc.fromToken(t.replace(/^1\./, '2.'))).toBeNull(); // 別のIDにすり替え
    expect(acc.fromToken(t.slice(0, -1) + (t.endsWith('0') ? '1' : '0'))).toBeNull(); // 署名の改ざん
    expect(acc.fromToken('')).toBeNull();
    expect(acc.fromToken('1.9999999999999.' + 'a'.repeat(32))).toBeNull();
    const other = new Accounts(join(mkdtempSync(join(tmpdir(), 'tok-')), 'a.json'));
    await other.register('hanako', 'secret12');
    expect(other.fromToken(t)).toBeNull(); // 別のサーバー(別の鍵)のトークン
  });
});

describe('登録', () => {
  it('新規登録では半角英数字とアンダースコアだけ使える', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'acc-')), 'a.json');
    const acc = new Accounts(file);
    const password = 'secret12';
    for (const name of ['日本語', '臺北交通', '한강철도', 'น้ำ', 'Ａ１', 'a-b', 'a.b', 'a b', ' ab', 'ab\n', 'a', 'a'.repeat(17)]) {
      expect(acc.registerProblem(name, password), name).not.toBeNull();
      expect(await acc.register(name, password), name).toMatchObject({ ok: false });
    }
    expect(acc.count).toBe(0);
    for (const name of ['42', 'Ab', 'Aa_1234567890123']) {
      expect(acc.registerProblem(name, password), name).toBeNull();
      expect(await acc.register(name, password), name).toMatchObject({ ok: true, account: { name } });
    }
  });

  it('登録済みの日本語の名前でログインとパスワードの再設定ができる', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'acc-')), 'a.json');
    const original = new Accounts(file);
    const password = 'secret12';
    const registered = await original.register('taro', password);
    if (!registered.ok) throw new Error(registered.reason);
    const name = '白見-鉄道';
    const { id } = registered.account;
    // Simulate an account saved before the registration rules changed.
    const old = join(mkdtempSync(join(tmpdir(), 'acc-')), 'a.json');
    writeFileSync(old, JSON.stringify([{ ...registered.account, name }]));

    const accounts = new Accounts(old);
    expect(await accounts.verify(name, password)).toMatchObject({ id, name });
    expect(accounts.fromToken(accounts.issueToken(id))).toMatchObject({ id, name });
    const code = accounts.issueRecoveryCode(id)!;
    expect(await accounts.recoverWithCode(name, code, 'newsecret12')).toMatchObject({ ok: true });
    expect(await accounts.verify(name, 'newsecret12')).toMatchObject({ id, name });
  });

  it('登録できる人数に上限はない(名前の重複と、検査後の同時登録は拒否)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'many-'));
    const file = join(dir, 'a.json');
    const acc = new Accounts(file);
    for (let i = 0; i < 101; i++) expect((await acc.register(`user${i}`, 'secret12')).ok).toBe(true); // 以前の上限(100人)を超えても登録できる
    expect(acc.count).toBe(101);
    expect(acc.byId(101)?.name).toBe('user100');
    expect(acc.byId(0)).toBeUndefined();
    // 名前の重複(大文字小文字を区別しない)
    expect((await acc.register('USER5', 'secret12')).ok).toBe(false);
    // 同時に同じ名前で登録しても、1つだけ成功する
    const results = await Promise.all([acc.register('same', 'secret12'), acc.register('SAME', 'secret12'), acc.register('Same', 'secret12')]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(acc.count).toBe(102);
    // 再読み込みしても索引が作られ、名前でログインできる
    const again = new Accounts(file);
    expect((await again.verify('USER7', 'secret12'))?.id).toBe(8);
    expect(await again.verify('user7', 'wrong-password')).toBeNull();
    // パスワードのハッシュ(scrypt)を百回以上計算するので、他のテストと同時に走ると遅くなる。30秒では足りないことがあった
  }, 120_000);
});

describe('writing a new account', () => {
  it('registering writes once (with the recovery code in it), and the first login writes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'acc-'));
    const accounts = new Accounts(join(dir, 'accounts.json'));
    const store = (accounts as unknown as { store: { save: (...a: unknown[]) => void } }).store;
    const write = store.save.bind(store);
    let writes = 0;
    store.save = (...a) => {
      writes++;
      write(...a);
    };
    const r = await accounts.register('hanako', 'secret12');
    if (!r.ok) throw new Error(r.reason);
    accounts.releaseAtLogin(r.account.id, 5, false);
    expect(writes).toBe(1);
    // What is on the disk now is enough to get back in
    const again = new Accounts(join(dir, 'accounts.json'));
    expect((await again.recoverWithCode('hanako', r.recoveryCode, 'newsecret1')).ok).toBe(true);
  });
});

describe('追随モード(次期バージョンが本稼働側のアカウントを読み取り専用で使う)', () => {
  const setup = async () => {
    const owner = mkdtempSync(join(tmpdir(), 'own-'));
    const shared = mkdtempSync(join(tmpdir(), 'shr-')); // 本稼働が書き、次期が読む(本稼働のデータ置き場とは別)
    const mine = mkdtempSync(join(tmpdir(), 'fol-'));
    const live = new Accounts(join(owner, 'accounts.json'), { exportTo: shared });
    await live.register('taro', 'secret12');
    live.flush();
    const next = new Accounts(join(mine, 'accounts.json'), { followFrom: shared, refreshMs: 0 });
    return { owner, shared, mine, live, next };
  };
  it('初回は案内を優先し、既読は端末を替えてもワールド別に保つ', async () => {
    const { owner, shared, mine, live, next } = await setup();
    expect(live.releaseAtLogin(1, 2, false)).toBe(2);
    expect(live.releaseAtLogin(1, 3, true)).toBe(2);
    live.flush(); // written when the player leaves, not at login
    expect(next.releaseAtLogin(1, 4, true)).toBe(0);
    next.markReleaseSeen(1, 4);
    next.markReleaseSeen(1, 2);
    next.setLast(1, 3, 4);
    next.flush();
    expect(new Accounts(join(mine, 'accounts.json'), { followFrom: shared }).byId(1)?.releaseSeen).toBe(4);
    const again = new Accounts(join(owner, 'accounts.json'));
    expect(again.releaseAtLogin(1, 4, true)).toBe(2);
    again.markReleaseSeen(1, 4);
    expect(new Accounts(join(owner, 'accounts.json')).releaseAtLogin(1, 4, true)).toBe(4);
  });
  it('本稼働のログインで、次期用のトークンももらえる。次期用のトークンは次期でだけ、本稼働のトークンは本稼働でだけ有効', async () => {
    const { live, next } = await setup();
    const nt = live.issueNextToken(1);
    expect(next.fromToken(nt)?.name).toBe('taro');
    expect(live.fromToken(nt)).toBeNull(); // 次期用は本稼働では使えない
    expect(next.fromToken(live.issueToken(1))).toBeNull(); // 本稼働用は次期では使えない
    expect(live.fromToken(live.issueToken(1))?.name).toBe('taro');
  });
  it('次期が読む場所には、パスワードのハッシュも本稼働の署名鍵も入っていない。次期側は、ログインの確認も、トークンの発行もできない', async () => {
    const { owner, shared, live, next } = await setup();
    const files = readdirSync(shared);
    expect(files).toEqual(['accounts.public.json']);
    const text = readFileSync(join(shared, 'accounts.public.json'), 'utf8');
    const secret = readFileSync(join(owner, 'token.secret'), 'utf8').trim();
    const rec = JSON.parse(text)[0] as Record<string, unknown>;
    for (const k of Object.keys(rec)) expect(['id', 'name', 'createdAt', 'color', 'company', 'bio', 'banned', 'nk']).toContain(k);
    expect(text).not.toContain('"hash"');
    expect(text).not.toContain('"salt"');
    expect(text).not.toContain(secret);
    // 本稼働の署名の元になる値(ハッシュの先頭)も入っていない
    const hash = live.byId(1)!.hash;
    expect(text).not.toContain(hash.slice(0, 16));
    expect(await next.verify('taro', 'secret12')).toBeNull();
    expect(next.issueToken(1)).toBe('');
    expect(next.issueNextToken(1)).toBe('');
  });
  it('次期側が持っている鍵では、本稼働のトークンは作れない(次期用のトークンの形を、本稼働用に作り直しても通らない)', async () => {
    const { shared, live, next } = await setup();
    const nk = (JSON.parse(readFileSync(join(shared, 'accounts.public.json'), 'utf8')) as { nk: string }[])[0].nk;
    // 次期側が知っている鍵で、本稼働用の形式のトークンを作ってみる
    const exp = Date.now() + 100000;
    const body = `1.${exp}`;
    const sig = createHmac('sha256', Buffer.from(nk, 'hex')).update(`${body}.`).digest('hex').slice(0, 32);
    expect(live.fromToken(`${body}.${sig}`)).toBeNull();
    // 期限切れ・形の違う・署名の違うトークンは次期でも通らない
    expect(next.fromToken(`n.1.${Date.now() - 1000}.${'0'.repeat(32)}`)).toBeNull();
    expect(next.fromToken(`n.1.${exp}.${'0'.repeat(32)}`)).toBeNull();
    expect(next.fromToken('')).toBeNull();
  });
  it('パスワード変更・停止・退会で、次期用のトークンもすぐ使えなくなる', async () => {
    const { live, next } = await setup();
    const t1 = live.issueNextToken(1);
    expect(next.fromToken(t1)).not.toBeNull();
    expect(await live.setPassword(1, 'newsecret12')).toBeNull();
    expect(next.fromToken(t1)).toBeNull();
    const t2 = live.issueNextToken(1);
    expect(next.fromToken(t2)).not.toBeNull();
    expect(live.setBan(1, '規約違反')).toBe(true);
    expect(next.fromToken(t2)).toBeNull();
    expect(live.setBan(1, null)).toBe(true);
    expect(next.fromToken(t2)).not.toBeNull();
    expect(live.remove(1)).toBe(true);
    expect(next.fromToken(t2)).toBeNull();
  });
  it('新規登録・停止・パスワード変更・退会は、追随側ではできない', async () => {
    const { next } = await setup();
    expect(next.readOnly).toBe(true);
    expect((await next.register('hanako', 'secret12')).ok).toBe(false);
    expect(next.setBan(1, 'x')).toBe(false);
    expect(next.clearText(1)).toBe(false);
    expect(await next.setPassword(1, 'newsecret12')).toMatch(/メインワールド/);
    expect(next.remove(1)).toBe(false);
    expect(next.byId(1)).toBeDefined();
  });
  it('本稼働側の登録・停止がすぐ反映され、世界ごとの会社名・色・場所は本稼働側を変えない', async () => {
    const { owner, shared, mine, live, next } = await setup();
    expect((await live.register('hanako', 'secret12')).ok).toBe(true);
    live.flush();
    expect(next.byName('hanako')?.id).toBe(2); // あとから登録された人も入れる
    expect(live.setBan(2, '規約違反')).toBe(true);
    expect(next.byId(2)?.banned?.reason).toBe('規約違反');
    expect(next.fromToken(live.issueNextToken(1))).not.toBeNull();
    // この世界だけの会社名・色・最後の場所
    expect(next.setProfile(1, { company: '次期鉄道', bio: 'テスト', color: 0x123456 })).toBeNull();
    next.setLast(1, 10, 20);
    next.flush();
    expect(next.byId(1)?.company).toBe('次期鉄道');
    expect(new Accounts(join(owner, 'accounts.json')).byId(1)?.company).toBeUndefined(); // 本稼働側は変わらない
    // 作り直しても残る
    const again = new Accounts(join(mine, 'accounts.json'), { followFrom: shared, refreshMs: 0 });
    expect(again.byId(1)?.company).toBe('次期鉄道');
    expect(again.byId(1)?.last).toEqual({ x: 10, y: 20 });
    expect(again.byId(1)?.color).toBe(0x123456);
  });
  it('本稼働側の書き出しがまだ無くても、追随側は(アカウント0件で)起動できる', () => {
    const empty = mkdtempSync(join(tmpdir(), 'nos-'));
    const f = new Accounts(join(mkdtempSync(join(tmpdir(), 'fol-')), 'a.json'), { followFrom: empty });
    expect(f.count).toBe(0);
  });
});
