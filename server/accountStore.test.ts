import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Accounts, type Account } from './accounts';
import { AccountStore } from './accountStore';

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
    expect(existsSync(json)).toBe(false);
    expect(readFileSync(`${json}.before-db`, 'utf8')).toBe(text);
    expect(statSync(db).mode & 0o777).toBe(0o600);
    expect(new AccountStore(json).load()).toEqual({ list: [small, full], nextId: 9 }); // the second start
  });

  it('移した直後、名前を変える前に止まっても、次の起動で続きができる', () => {
    writeFileSync(json, JSON.stringify([small]));
    new AccountStore(json).load();
    renameSync(`${json}.before-db`, json);
    expect(new AccountStore(json).load().list).toEqual([small]);
    expect(existsSync(json)).toBe(false);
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
});
