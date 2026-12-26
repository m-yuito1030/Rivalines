import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Accounts, type Account } from './accounts';
import { AccountStore } from './accountStore';
import { lockFolder } from './sqlite';

let dir: string;
let json: string;
let db: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'store-'));
  json = join(dir, 'accounts.json');
  db = join(dir, 'accounts.db');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
const full: Account = {
  id: 3,
  name: '白見-鉄道',
  salt: 'aa',
  hash: 'bb',
  createdAt: 1700000000000,
  color: 0xffffff,
  company: '会社',
  bio: '自己紹介',
  last: { x: 1.5, y: 0 },
  banned: { reason: '', at: 5 },
  releaseSeen: 0,
  eh: 'e'.repeat(64),
  rc: 'c'.repeat(64),
};
const small: Account = { id: 1, name: 'Taro', salt: 'a', hash: 'b', createdAt: 1, color: 0 };

describe('アカウントのDB', () => {
  it('JSONの全項目をそのまま移し、元のファイルは残す。次のIDは引き継ぐ', () => {
    const text = JSON.stringify([full, small]);
    writeFileSync(json, text);
    writeFileSync(join(dir, 'accounts.nextid'), '9'); // IDs 4-8 were used by people who left
    expect(new AccountStore(json).load()).toEqual({ list: [small, full], nextId: 9 });
    expect(() => JSON.parse(readFileSync(json, 'utf8'))).toThrow(); // a version from before the database stops here instead of starting with no accounts
    expect(readFileSync(`${json}.before-db`, 'utf8')).toBe(text);
    expect(statSync(db).mode & 0o777).toBe(0o600);
    expect(new AccountStore(json).load()).toEqual({ list: [small, full], nextId: 9 }); // the second start
  });

  it('移した直後、名前を変える前に止まっても、次の起動で続きができる', () => {
    writeFileSync(json, JSON.stringify([small]));
    const at = new Date(1_700_000_000_000);
    utimesSync(json, at, at);
    new AccountStore(json).load();
    renameSync(`${json}.before-db`, json);
    utimesSync(json, at, at); // as it was before the rename
    expect(new AccountStore(json).load().list).toEqual([small]);
    expect(existsSync(`${json}.before-db`)).toBe(true);
  });

  it('壊れたJSON・同じ名前の重複では起動せず、元のファイルに触らない。直せば移せる', () => {
    for (const bad of ['[{', JSON.stringify([small, { ...small, id: 2, name: 'TARO' }])]) {
      writeFileSync(json, bad);
      expect(() => new AccountStore(json).load()).toThrow();
      expect(readFileSync(json, 'utf8')).toBe(bad);
    }
    writeFileSync(json, JSON.stringify([small]));
    expect(new AccountStore(json).load().list).toEqual([small]);
  });

  it('DBがなくなった・壊れた・別のJSONが置かれたときは、空のアカウントで始めずに止まる', () => {
    writeFileSync(json, JSON.stringify([small]));
    new AccountStore(json).load();
    writeFileSync(json, JSON.stringify([full]));
    expect(() => new Accounts(json)).toThrow(/両方/);
    rmSync(json);
    writeFileSync(db, 'not a database, only a text that is long enough to be read as one');
    expect(() => new Accounts(json)).toThrow();
    rmSync(db);
    expect(() => new Accounts(json)).toThrow(/バックアップ/);
  });

  it('退会した名前はすぐ使え、IDは使い回さない', async () => {
    const a = new Accounts(json);
    await a.register('taro', 'secret12');
    a.remove(1);
    expect(new Accounts(json).count).toBe(0);
    expect(await new Accounts(json).register('TARO', 'secret12')).toMatchObject({ ok: true, account: { id: 2 } });
  });

  it('JSONへ書き戻して前の版に戻せ、もう一度移せる', async () => {
    writeFileSync(json, JSON.stringify([full]));
    const a = new Accounts(json);
    await a.register('hanako', 'secret12');
    expect(new AccountStore(json).exportJson()).toBe(2);
    expect(existsSync(db)).toBe(false);
    const list = JSON.parse(readFileSync(json, 'utf8')) as Account[];
    expect(list[0]).toEqual(full);
    expect(list[1].name).toBe('hanako');
    expect(readFileSync(join(dir, 'accounts.nextid'), 'utf8')).toBe('5');
    expect((await new Accounts(json).verify('hanako', 'secret12'))?.id).toBe(4);
  });

  it('文字の半分や、位置の欠けた古いデータでも移せる', () => {
    writeFileSync(json, '[{"id":1,"name":"Taro","salt":"a","hash":"b","createdAt":1,"color":0,"company":"x\\ud83d","last":{"x":null,"y":2}}]');
    expect(new AccountStore(json).load().list).toEqual([{ ...small, company: 'x\ufffd' }]);
  });

  it('移行の前のファイルは14日で消える(退会した人の情報を残さない)', () => {
    writeFileSync(json, JSON.stringify([small]));
    new AccountStore(json).load();
    const kept = `${json}.before-db`;
    const days = (n: number) => new Date(Date.now() - n * 86_400_000);
    utimesSync(kept, days(13), days(13));
    new AccountStore(json).load();
    expect(existsSync(kept)).toBe(true);
    utimesSync(kept, days(15), days(15));
    new AccountStore(json).load();
    expect(existsSync(kept)).toBe(false);
    expect(new AccountStore(json).load().list).toEqual([small]);
  });

  it('保存できなかった登録は、なかったことになる(同じ名前でやり直せる)', async () => {
    const a = new Accounts(json);
    await a.register('taro', 'secret12');
    const store = (a as unknown as { store: AccountStore }).store;
    const broken = vi.spyOn(store, 'save').mockImplementation(() => {
      throw new Error('disk full');
    });
    await expect(a.register('jiro', 'secret12')).rejects.toThrow('disk full');
    broken.mockRestore();
    expect(a.byName('jiro')).toBeUndefined();
    expect((await a.register('jiro', 'secret12')).ok).toBe(true);
    expect(new Accounts(json).all().map((x) => x.name)).toEqual(['taro', 'jiro']);
  });

  it('変わったアカウントだけを書く', async () => {
    const a = new Accounts(json);
    for (const n of ['aa1', 'bb1', 'cc1']) await a.register(n, 'secret12');
    const save = vi.spyOn((a as unknown as { store: AccountStore }).store, 'save');
    a.setProfile(2, { company: '会社', bio: '', color: 1 });
    expect(save.mock.calls[0][0].map(([id]) => id)).toEqual([2]);
    a.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('消えたアカウントの番号と、まだ知らない番号を区別する', async () => {
    const a = new Accounts(json);
    for (const n of ['aa1', 'bb1']) await a.register(n, 'secret12');
    a.remove(1);
    expect([a.wasDeleted(1), a.wasDeleted(2), a.wasDeleted(7)]).toEqual([true, false, false]);
    a.reserveIds(7);
    const r = await a.register('cc1', 'secret12');
    expect(r.ok && r.account.id).toBe(8);
  });

  it('同じデータを2つのサーバーで開けない', () => {
    const lock = lockFolder(dir);
    const second = spawnSync(process.execPath, ['-e', `const{DatabaseSync:D}=require('node:sqlite');new D(${JSON.stringify(join(dir, 'server.lock'))}).exec('BEGIN EXCLUSIVE')`]);
    expect(String(second.stderr)).toMatch(/locked/);
    lock.close();
    lockFolder(dir).close();
  });
});
