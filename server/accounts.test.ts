import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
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

describe('ワールドは1つだけ(PT-A-01)', () => {
  it('設定なしで、登録・ログイン・停止・パスワード変更・退会ができ、次の版への書き出しのファイルを作らない', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'one-'));
    const acc = new Accounts(join(dir, 'accounts.json'));
    expect((await acc.register('taro', 'secret12')).ok).toBe(true);
    expect((await acc.verify('taro', 'secret12'))?.id).toBe(1);
    expect(acc.fromToken(acc.issueToken(1))?.name).toBe('taro');
    expect(acc.setBan(1, '規約違反')).toBe(true);
    expect(acc.setBan(1, null)).toBe(true);
    expect(await acc.setPassword(1, 'newsecret12')).toBeNull();
    expect(acc.setProfile(1, { company: '白見鉄道', bio: '', color: 1 })).toBeNull();
    acc.setLast(1, 3, 4);
    acc.flush();
    const files = readdirSync(dir);
    expect(files).not.toContain('accounts.public.json');
    expect(files).not.toContain('profiles.json');
    const again = new Accounts(join(dir, 'accounts.json'));
    expect(again.byId(1)?.company).toBe('白見鉄道');
    expect(again.byId(1)?.last).toEqual({ x: 3, y: 4 });
    expect(again.remove(1)).toBe(true);
    expect(again.byId(1)).toBeUndefined();
  });

  it('初回は案内を優先し、既読は再起動しても残る', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rel-'));
    const acc = new Accounts(join(dir, 'accounts.json'));
    await acc.register('taro', 'secret12');
    expect(acc.releaseAtLogin(1, 2, false)).toBe(2);
    expect(acc.releaseAtLogin(1, 3, true)).toBe(2);
    acc.flush(); // written when the player leaves, not at login
    const again = new Accounts(join(dir, 'accounts.json'));
    expect(again.releaseAtLogin(1, 4, true)).toBe(2);
    again.markReleaseSeen(1, 4);
    expect(new Accounts(join(dir, 'accounts.json')).releaseAtLogin(1, 4, true)).toBe(4);
  });
});
