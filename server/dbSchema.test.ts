import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { Accounts } from './accounts';
import { AccountStore, LEGACY as ACCOUNTS } from './accountStore';
import { Chat, LEGACY as CHAT } from './chat';
import { openDataDb } from './db/open';
import { SCHEMA } from './db/schema';
import { HistoryDb, LEGACY as HISTORY } from './history';
import { openDatabase } from './sqlite';

const AUDIT = ['CREATED_BY', 'CREATED_AT', 'UPDATED_BY', 'UPDATED_AT', 'UPDATE_COUNT', 'DELETE_FLAG'];
const folder = () => mkdtempSync(join(tmpdir(), 'schema-'));
const rows = (db: DatabaseSync, sql: string) =>
  db
    .prepare(sql)
    .all()
    .map((x) => ({ ...x }));
/** Open a file, read it, close it */
const read = (file: string, steps: readonly string[], sql: string) => {
  const db = openDatabase(file, steps);
  const out = rows(db, sql);
  db.close();
  return out;
};

/** What a database is made of: every table with its columns and indexes, without the text of the statements */
const shape = (db: DatabaseSync) =>
  (rows(db, "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name") as { name: string }[]).map(({ name }) => ({
    name,
    columns: rows(db, `PRAGMA table_xinfo(${name})`),
    indexes: (rows(db, `PRAGMA index_list(${name})`) as { name: string }[])
      .map((i) => ({ ...i, columns: rows(db, `PRAGMA index_xinfo(${i.name})`) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));

/** The released steps of rivalines.db, as they were released: a step is never edited. A new step is added to SCHEMA and to this list */
const RELEASED = [SCHEMA[0], SCHEMA[1], SCHEMA[2], SCHEMA[3]];

describe('rivalines.db の手順', () => {
  it('出した手順は書き換えていない(足すだけ)', () => {
    expect(SCHEMA.slice(0, RELEASED.length)).toEqual(RELEASED);
  });

  it('1番目の手順は、v2 の3つのファイルの最後の形と同じ表・列・索引', () => {
    const one = openDatabase(':memory:', SCHEMA.slice(0, 1));
    const v2 = [ACCOUNTS, CHAT, HISTORY].flatMap((steps) => {
      const db = openDatabase(':memory:', steps);
      const s = shape(db);
      db.close();
      return s;
    });
    expect(shape(one)).toEqual(v2.sort((a, b) => a.name.localeCompare(b.name)));
    one.close();
  });
});

describe('ホーム画面に追加する手順の案内(K-2、R-52)', () => {
  it('3番目の手順で、今あるアカウントはすべて「出した」になり、6列の更新の記録が1つ増える。手順は1度しか当たらない', () => {
    const file = join(folder(), 'rivalines.db');
    const db = openDatabase(file, SCHEMA.slice(0, 2));
    db.exec(`INSERT INTO ACCOUNT (ACCOUNT_ID, ACCOUNT_NAME, NAME_KEY, PASSWORD_SALT, PASSWORD_HASH, COMPANY_COLOR, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT, UPDATE_COUNT, DELETE_FLAG)
      VALUES (1, 'taro', 'taro', 's', 'h', 0, 1, 100, 1, 200, 3, 0), (2, '', '', '', '', 0, 2, 100, 2, 300, 1, 1)`);
    db.close();
    const sql = 'SELECT ACCOUNT_ID, ACCOUNT_NAME, INSTALL_GUIDE_SEEN, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATE_COUNT, DELETE_FLAG FROM ACCOUNT ORDER BY ACCOUNT_ID';
    const want = [
      { ACCOUNT_ID: 1, ACCOUNT_NAME: 'taro', INSTALL_GUIDE_SEEN: 1, CREATED_BY: 1, CREATED_AT: 100, UPDATED_BY: 0, UPDATE_COUNT: 4, DELETE_FLAG: 0 },
      { ACCOUNT_ID: 2, ACCOUNT_NAME: '', INSTALL_GUIDE_SEEN: 1, CREATED_BY: 2, CREATED_AT: 100, UPDATED_BY: 0, UPDATE_COUNT: 2, DELETE_FLAG: 1 },
    ];
    expect(read(file, SCHEMA, sql)).toEqual(want);
    expect(read(file, SCHEMA, sql)).toEqual(want); // opened again: not applied twice
    const at = read(file, SCHEMA, 'SELECT UPDATED_AT FROM ACCOUNT')[0].UPDATED_AT as number;
    expect(Math.abs(at - Date.now())).toBeLessThan(60_000);
    // The name is still unique among live accounts
    const again = openDatabase(file, SCHEMA);
    expect(() =>
      again.exec(`INSERT INTO ACCOUNT (ACCOUNT_ID, ACCOUNT_NAME, NAME_KEY, PASSWORD_SALT, PASSWORD_HASH, COMPANY_COLOR, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT)
      VALUES (3, 'taro', 'taro', 's', 'h', 0, 3, 1, 3, 1)`),
    ).toThrow();
    again.close();
  });

  it('新しいアカウントには出す。出したら、サーバーを起動し直しても出さない', async () => {
    const json = join(folder(), 'accounts.json');
    const a = new Accounts(json);
    await a.register('taro', 'secret12');
    expect(a.needsInstallGuide(1)).toBe(true);
    expect(new Accounts(json).needsInstallGuide(1)).toBe(true);
    a.markInstallGuideSeen(1);
    expect(a.needsInstallGuide(1)).toBe(false);
    expect(new Accounts(json).needsInstallGuide(1)).toBe(false);
    expect(a.needsInstallGuide(99)).toBe(false); // no such account
  });
});

describe('DBの名前と共通の列', () => {
  for (const [name, steps] of Object.entries({ RIVALINES: SCHEMA, ACCOUNTS, CHAT, HISTORY }))
    it(`${name}: 表・列・索引は大文字のスネーク記法で、どの表にも作成・更新・削除の6列がある`, () => {
      const db = openDatabase(join(folder(), 'x.db'), steps);
      const made = rows(db, "SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'") as { type: string; name: string }[];
      expect(made.filter((x) => x.type === 'table').length).toBeGreaterThan(0);
      for (const { type, name: n } of made) {
        expect(n).toMatch(/^[A-Z]+(_[A-Z]+)*$/);
        if (type !== 'table') continue;
        const cols = rows(db, `PRAGMA table_info(${n})`).map((c) => String(c.name));
        for (const c of cols) expect(c, n).toMatch(/^[A-Z]+(_[A-Z]+)*$/);
        expect(cols.slice(-AUDIT.length), n).toEqual(AUDIT);
      }
      db.close();
    });
});

describe('前の形のDBからの移行', () => {
  it('アカウント: 全項目が残る', () => {
    const dir = folder();
    const db = openDatabase(join(dir, 'accounts.db'), ACCOUNTS.slice(0, 2));
    db.exec(`INSERT INTO accounts VALUES (3, 'Taro', 'taro', 's', 'h', 1700, 255, '会社', '紹介', 1.5, 0, '理由', 5, 9, 'eh', 'rc', 'sealed'),
      (4, 'jiro', 'jiro', 's2', 'h2', 1800, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL); INSERT INTO meta VALUES ('next_id', '9')`);
    db.close();
    const store = new AccountStore(openDataDb(dir), join(dir, 'accounts.json'));
    expect(store.load()).toEqual({
      list: [
        {
          id: 3,
          name: 'Taro',
          salt: 's',
          hash: 'h',
          createdAt: 1700,
          color: 255,
          company: '会社',
          bio: '紹介',
          last: { x: 1.5, y: 0 },
          banned: { reason: '理由', at: 5 },
          releaseSeen: 9,
          eh: 'eh',
          rc: 'rc',
          sealed: 'sealed',
          installGuideSeen: true,
        },
        { id: 4, name: 'jiro', salt: 's2', hash: 'h2', createdAt: 1800, color: 0, installGuideSeen: true },
      ],
      nextId: 9,
    });
  });

  it('チャット: 非表示の人・番号の続きが残る', () => {
    const dir = folder();
    const file = join(dir, 'chat.db');
    const now = 1_800_000_000_000;
    const db = openDatabase(file, CHAT.slice(0, 1));
    db.exec(`INSERT INTO messages VALUES (1, 1, 'a', 'before', ${now}), (2, 2, 'b', 'two', ${now}), (3, 1, 'a', 'after', ${now}), (8, 2, 'b', 'gone', ${now});
      DELETE FROM messages WHERE id = 8; INSERT INTO hidden VALUES (1, 2)`);
    db.close();
    const c = new Chat(openDataDb(dir), now);
    expect(c.recentLog()).toEqual([
      { id: 2, from: 2, name: 'b', text: 'two', at: now },
      { id: 3, from: 1, name: 'a', text: 'after', at: now },
    ]);
    expect(c.search(1, 1, now).map((m) => m.text)).toEqual(['before', 'after']);
    expect(c.post({ id: 2, name: 'b' }, 'next', now)).toMatchObject({ ok: true, msg: { id: 9 } });
    c.close();
  });

  it('長期の記録: 会社・路線・週の結果・退会の途中の会社が残る', () => {
    const dir = folder();
    const db = openDatabase(join(dir, 'history.db'), HISTORY.slice(0, 2));
    db.exec(`INSERT INTO worlds VALUES (1, 5, 1024, 100); INSERT INTO days VALUES (1, 3, 777);
      INSERT INTO company_day VALUES (1, 2, 3, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21);
      INSERT INTO routes VALUES (1, 7, 2, '本線', 'rail', 3); INSERT INTO route_day VALUES (1, 3, 7, 1, 2, 3, 4);
      INSERT INTO weekly VALUES (1, 6, 2, 30, 31, 32, 3); INSERT INTO leaving VALUES (9)`);
    db.close();
    const audit = { CREATED_BY: 0, CREATED_AT: 777, UPDATED_BY: 0, UPDATED_AT: 777, UPDATE_COUNT: 0, DELETE_FLAG: 0 };
    const data = openDataDb(dir);
    const all = (t: string) => rows(data, `SELECT * FROM ${t}`);
    expect(all('WORLD')).toEqual([{ WORLD_ID: 1, SEED: 5, MAP_SIZE: 1024, ...audit, CREATED_AT: 100, UPDATED_AT: 100 }]);
    expect(all('RECORD_DAY')).toEqual([{ WORLD_ID: 1, GAME_DAY: 3, RECORDED_AT: 777, ...audit }]);
    expect(all('ROUTE')).toEqual([{ WORLD_ID: 1, ROUTE_ID: 7, COMPANY_ID: 2, ROUTE_NAME: '本線', TRANSPORT_MODE: 'rail', LAST_GAME_DAY: 3, ...audit }]);
    expect(all('ROUTE_DAY')).toEqual([{ WORLD_ID: 1, GAME_DAY: 3, ROUTE_ID: 7, REVENUE: 1, RUNNING_COST: 2, TOLL_PAID: 3, TOTAL_PASSENGERS: 4, ...audit }]);
    expect(all('WEEKLY_RESULT')).toEqual([
      { WORLD_ID: 1, GAME_WEEK: 6, COMPANY_ID: 2, NET_WORTH_GAIN: 30, WEEKLY_PASSENGERS: 31, WEEKLY_PROFIT: 32, RECORDED_GAME_DAY: 3, ...audit },
    ]);
    expect(all('LEAVING_COMPANY')).toMatchObject([{ COMPANY_ID: 9 }]);
    const h = HistoryDb.open(data)!;
    h.attach({ map: { seed: 5, size: 1024 } } as never, false);
    // The names the operator's tools read have not changed
    expect(h.company(2)).toEqual([
      { day: 3, revenue: 10, cost: 11, cash: 12, loan: 13, net_worth: 14, stock: 15, market_cap: 16, credit: 17, rating: 18, passengers: 19, rank: 20, companies: 21 },
    ]);
    expect(h.counts()).toEqual({ worlds: 1, company_day: 1, routes: 1, route_day: 1, weekly: 1 });
    h.close();
  });
});

describe('だれが・いつ・何回変えたか', () => {
  it('アカウント: 本人の変更は本人の番号、運営の変更は -1。退会すると、番号と日時のほかは何も残らない', async () => {
    const dir = folder();
    const a = new Accounts(join(dir, 'accounts.json'));
    const file = join(dir, 'rivalines.db');
    for (const n of ['taro_yamada', 'hanako']) await a.register(n, 'secret12');
    const taro = a.byId(1)!;
    const { salt, hash } = taro;
    const see = () => read(file, SCHEMA, 'SELECT CREATED_BY, UPDATED_BY, UPDATE_COUNT, DELETE_FLAG FROM ACCOUNT WHERE ACCOUNT_ID = 1')[0];
    expect(see()).toEqual({ CREATED_BY: 1, UPDATED_BY: 1, UPDATE_COUNT: 0, DELETE_FLAG: 0 });
    a.setProfile(1, { company: 'himitsu-railway', bio: 'my-own-profile', color: 1 });
    a.setBan(1, 'some-ban-reason');
    expect(see()).toEqual({ CREATED_BY: 1, UPDATED_BY: -1, UPDATE_COUNT: 2, DELETE_FLAG: 0 });
    a.remove(1);
    expect(see()).toEqual({ CREATED_BY: 1, UPDATED_BY: 1, UPDATE_COUNT: 3, DELETE_FLAG: 1 });
    const bytes = readFileSync(file, 'latin1') + readFileSync(`${file}-wal`, 'latin1');
    for (const s of ['taro_yamada', 'himitsu-railway', 'my-own-profile', 'some-ban-reason', salt, hash, taro.rc!]) expect(bytes, s).not.toContain(s);
    expect(bytes).toContain('hanako');
  });

  it('チャット: 退会・停止で削除フラグが立ち、だれがしたかが残る', () => {
    const dir = folder();
    const c = new Chat(openDataDb(dir));
    c.post({ id: 5, name: 'a' }, 'hello');
    c.hide(5, -1);
    c.hide(5, -1); // already hidden: not counted again
    c.close();
    expect(read(join(dir, 'rivalines.db'), SCHEMA, 'SELECT CREATED_BY, UPDATED_BY, UPDATE_COUNT, DELETE_FLAG FROM CHAT_MESSAGE')).toEqual([
      { CREATED_BY: 5, UPDATED_BY: -1, UPDATE_COUNT: 1, DELETE_FLAG: 1 },
    ]);
  });

  it('チャット: 発言がとても多い人も、少しずつ全部に削除フラグが立つ。そのあとの発言には立たない', async () => {
    const db = openDataDb(folder());
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1200)
      INSERT INTO CHAT_MESSAGE SELECT i, 5, 'a', 'm', 5, ${Date.now() - 2 * 86_400_000}, 5, 0, 0, 0 FROM n`);
    const c = new Chat(db);
    c.hide(5);
    c.post({ id: 5, name: 'a' }, 'after');
    c.flush(); // new messages are written every 2 s
    const shown = () => rows(db, 'SELECT MESSAGE_ID FROM CHAT_MESSAGE WHERE DELETE_FLAG = 0');
    expect(shown()).toHaveLength(1101);
    await vi.waitFor(() => expect(shown()).toEqual([{ MESSAGE_ID: 1201 }]), 10_000);
    c.close();
    db.close();
  });
});
