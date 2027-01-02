import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Accounts } from '../accounts';
import { LEGACY as ACCOUNTS } from '../accountStore';
import { Chat, LEGACY as CHAT } from '../chat';
import { HistoryDb, LEGACY as HISTORY } from '../history';
import { openDatabase, transaction } from '../sqlite';
import { MOVED_FILES_V3 } from './moveFiles';
import { MERGED_V2_DB, dropOld, openDataDb } from './open';
import { SCHEMA } from './schema';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'one-db-'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
const rows = (db: DatabaseSync, sql: string) =>
  db
    .prepare(sql)
    .all()
    .map((x) => ({ ...x }));
const T = 1_800_000_000_000;
const TABLES = {
  'accounts.db': ['ACCOUNT', 'META'],
  'chat.db': ['CHAT_MESSAGE'],
  'history.db': ['WORLD', 'RECORD_DAY', 'COMPANY_DAY', 'ROUTE', 'ROUTE_DAY', 'WEEKLY_RESULT', 'LEAVING_COMPANY'],
};

/** v2 files as the v2 server leaves them: made with their steps, with rows in every table. `keepWal` leaves chat.db's last rows in its -wal file */
function v2(at = dir, keepWal = false): void {
  const a = openDatabase(join(at, 'accounts.db'), ACCOUNTS);
  a.exec(`PRAGMA journal_mode = DELETE;
    INSERT INTO ACCOUNT VALUES (1, 'Taro', 'taro', 's', 'h', 255, '会社', '紹介', 1.5, 0, NULL, NULL, 3, 'eh', 'sealed', 'rc', 1, ${T}, -1, ${T + 5}, 2, 0),
      (2, '', '', '', '', 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 2, ${T}, 2, ${T + 9}, 1, 1);
    INSERT INTO META VALUES ('next_id', '7', 0, ${T}, 0, ${T + 1}, 4, 0)`);
  a.close();
  writeFileSync(join(at, 'accounts.json'), 'The accounts are in accounts.db (see docs/OPERATIONS.md)\n');
  writeFileSync(join(at, 'accounts.nextid'), '5');
  const c = openDatabase(join(at, 'chat.db'), CHAT);
  c.exec(`INSERT INTO CHAT_MESSAGE VALUES (3, 1, 'Taro', 'こんにちは', 1, ${T}, 1, ${T}, 0, 0), (9, 2, 'b', 'gone', 2, ${T}, -1, ${T + 3}, 1, 1);
    UPDATE sqlite_sequence SET seq = 12 WHERE name = 'CHAT_MESSAGE'`);
  if (keepWal) {
    c.exec('PRAGMA wal_autocheckpoint = 0');
    c.exec(`INSERT INTO CHAT_MESSAGE VALUES (13, 1, 'Taro', 'in the wal', 1, ${T + 7}, 1, ${T + 7}, 0, 0)`);
    // Leave without a checkpoint, like a server that was killed: the -wal file keeps the last rows
    cpSync(join(at, 'chat.db-wal'), join(at, 'wal.copy'));
    cpSync(join(at, 'chat.db'), join(at, 'main.copy'));
  }
  c.close();
  if (keepWal) {
    renameSync(join(at, 'main.copy'), join(at, 'chat.db'));
    renameSync(join(at, 'wal.copy'), join(at, 'chat.db-wal'));
  }
  const h = openDatabase(join(at, 'history.db'), HISTORY);
  h.exec(`INSERT INTO WORLD VALUES (1, 5, 1024, 0, ${T}, 0, ${T}, 0, 0);
    INSERT INTO RECORD_DAY VALUES (1, 3, ${T + 1}, 0, ${T + 1}, 0, ${T + 1}, 0, 0);
    INSERT INTO COMPANY_DAY VALUES (1, 1, 3, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 0, ${T + 1}, 0, ${T + 2}, 1, 0);
    INSERT INTO ROUTE VALUES (1, 7, 1, '本線', 'rail', 3, 0, ${T + 1}, 0, ${T + 1}, 0, 0);
    INSERT INTO ROUTE_DAY VALUES (1, 3, 7, 1, 2, 3, 4, 0, ${T + 1}, 0, ${T + 1}, 0, 0);
    INSERT INTO WEEKLY_RESULT VALUES (1, 0, 1, 30, 31, 32, 3, 0, ${T + 1}, 0, ${T + 1}, 0, 0);
    INSERT INTO LEAVING_COMPANY VALUES (4, -1, ${T}, -1, ${T}, 0, 0)`);
  h.close();
  writeFileSync(join(at, 'world.sav'), 'world');
}

/** Every row of the tables of each v2 file, read from the file itself */
function before(at = dir): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  for (const [file, tables] of Object.entries(TABLES)) {
    if (!existsSync(join(at, file))) continue;
    const db = new DatabaseSync(join(at, file));
    for (const t of tables) out[t] = rows(db, `SELECT * FROM ${t}`);
    db.close();
  }
  return out;
}
const after = (db: DatabaseSync, tables: string[]) =>
  Object.fromEntries(tables.map((t) => [t, rows(db, `SELECT * FROM ${t}${t === 'META' ? ` WHERE META_KEY NOT IN ('${MERGED_V2_DB}', '${MOVED_FILES_V3}')` : ''}`)]));

describe('3つのDBを rivalines.db にまとめる', () => {
  it('PT-A-03: 行の数と6列の値が元と同じ。-wal に残っていた行も写る。番号の続きも写る', () => {
    v2(dir, true);
    const was = before();
    expect((was.CHAT_MESSAGE as unknown[]).length).toBe(3);
    const db = openDataDb(dir, () => {}, T + 100);
    // Players from v2 count as having seen the steps of "Add to Home Screen" (K-2); nothing else of theirs changes
    const seen = { ...was, ACCOUNT: (was.ACCOUNT as object[]).map((r) => ({ ...r, INSTALL_GUIDE_SEEN: 1 })) };
    expect(after(db, Object.keys(was))).toEqual(seen);
    expect(rows(db, "SELECT seq FROM sqlite_sequence WHERE name = 'CHAT_MESSAGE'")).toEqual([{ seq: 13 }]);
    const mark = JSON.parse(String(rows(db, `SELECT META_VALUE FROM META WHERE META_KEY = '${MERGED_V2_DB}'`)[0].META_VALUE));
    expect(mark).toEqual({ at: T + 100, files: { 'accounts.db': { ACCOUNT: 2, META: 1 }, 'chat.db': { CHAT_MESSAGE: 3 }, 'history.db': expect.any(Object) } });
    expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
    expect(db.prepare('PRAGMA synchronous').get()).toEqual({ synchronous: 2 }); // FULL
    // The parts read the one file
    const accounts = new Accounts(join(dir, 'accounts.json'), { db });
    expect(accounts.byId(1)?.name).toBe('Taro');
    expect(new Chat(db, T).recentLog().map((m) => m.text)).toEqual(['こんにちは', 'in the wal']);
    const h = HistoryDb.open(db)!;
    h.attach({ map: { seed: 5, size: 1024 } } as never, false);
    expect(h.company(1).map((d) => d.day)).toEqual([3]);
    db.close();
  });

  it('PT-A-04・07: 再起動しても二重に写らない。元は .before-merge になり、14日より古い物だけ消える', () => {
    v2();
    openDataDb(dir, () => {}, T).close();
    expect(
      readdirSync(dir)
        .filter((f) => f.endsWith('.before-merge'))
        .sort(),
    ).toEqual(['accounts.db.before-merge', 'chat.db.before-merge', 'history.db.before-merge']);
    for (const f of ['accounts.db', 'chat.db', 'history.db', 'accounts.nextid']) expect(existsSync(join(dir, f)), f).toBe(false);
    const db = openDataDb(dir);
    expect(rows(db, 'SELECT count(*) AS n FROM ACCOUNT')).toEqual([{ n: 2 }]);
    expect(rows(db, 'SELECT count(*) AS n FROM CHAT_MESSAGE')).toEqual([{ n: 2 }]);
    db.close();
    const days = (n: number) => new Date(Date.now() - n * 86_400_000);
    utimesSync(join(dir, 'chat.db.before-merge'), days(15), days(15));
    utimesSync(join(dir, 'history.db.before-merge'), days(13), days(13));
    writeFileSync(join(dir, 'x.db.broken'), '');
    utimesSync(join(dir, 'x.db.broken'), days(15), days(15));
    dropOld(dir);
    expect(
      readdirSync(dir)
        .filter((f) => /before-merge|broken/.test(f))
        .sort(),
    ).toEqual(['accounts.db.before-merge', 'history.db.before-merge']);
  });

  it('PT-A-05: 行の数が合わないと ROLLBACK され、印は書かれない。次の起動でやり直せる', () => {
    v2();
    // A trigger drops one copied row on the way, as a broken copy would
    const bad = openDatabase(join(dir, 'rivalines.db'), SCHEMA);
    bad.exec('CREATE TRIGGER LOSE AFTER INSERT ON ACCOUNT WHEN NEW.ACCOUNT_ID = 2 BEGIN DELETE FROM ACCOUNT WHERE ACCOUNT_ID = 2; END;');
    bad.close();
    expect(() => openDataDb(dir)).toThrow(/ACCOUNT を写せませんでした/);
    const db = new DatabaseSync(join(dir, 'rivalines.db'));
    expect(rows(db, 'SELECT count(*) AS n FROM ACCOUNT')).toEqual([{ n: 0 }]);
    expect(rows(db, `SELECT count(*) AS n FROM META WHERE META_KEY = '${MERGED_V2_DB}'`)).toEqual([{ n: 0 }]);
    db.exec('DROP TRIGGER LOSE');
    db.close();
    expect(existsSync(join(dir, 'accounts.db'))).toBe(true);
    const again = openDataDb(dir);
    expect(rows(again, 'SELECT count(*) AS n FROM ACCOUNT')).toEqual([{ n: 2 }]);
    again.close();
  });

  it('PT-A-06: 名前を変える前に落ちていたら、名前を変える所から続ける。元の行の数が違えば止まる', () => {
    v2();
    const saved = mkdtempSync(join(tmpdir(), 'one-db-copy-'));
    for (const f of ['accounts.db', 'chat.db', 'history.db']) cpSync(join(dir, f), join(saved, f));
    openDataDb(dir).close();
    // As if the start stopped right after the commit: the old files are still under their names
    for (const f of ['accounts.db', 'chat.db', 'history.db']) renameSync(join(dir, `${f}.before-merge`), join(dir, f));
    const db = openDataDb(dir);
    expect(rows(db, 'SELECT count(*) AS n FROM ACCOUNT')).toEqual([{ n: 2 }]);
    db.close();
    expect(existsSync(join(dir, 'accounts.db'))).toBe(false);
    // A different accounts.db (restored from a backup, say) is not taken for the one that was copied
    cpSync(join(saved, 'accounts.db'), join(dir, 'accounts.db'));
    const other = new DatabaseSync(join(dir, 'accounts.db'));
    other.exec(`INSERT INTO ACCOUNT VALUES (3, 'Jiro', 'jiro', 's', 'h', 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 3, ${T}, 3, ${T}, 0, 0)`);
    other.close();
    expect(() => openDataDb(dir)).toThrow(/行の数が違います/);
  });

  it('PT-A-08: 古い段階のDB(accounts.db の段階1・2、chat.db・history.db の段階1)からも写せる', () => {
    for (const steps of [1, 2]) {
      const at = mkdtempSync(join(tmpdir(), 'one-db-old-'));
      const a = openDatabase(join(at, 'accounts.db'), ACCOUNTS.slice(0, steps));
      const extra = steps === 2 ? ", 'sealed'" : '';
      a.exec(`INSERT INTO accounts VALUES (3, 'Taro', 'taro', 's', 'h', 1700, 255, '会社', NULL, NULL, NULL, NULL, NULL, NULL, 'eh', 'rc'${extra});
        INSERT INTO meta VALUES ('next_id', '9')`);
      a.close();
      const c = openDatabase(join(at, 'chat.db'), CHAT.slice(0, 1));
      c.exec(`INSERT INTO messages VALUES (1, 1, 'a', 'one', ${T}), (2, 3, 'Taro', 'two', ${T}); INSERT INTO hidden VALUES (1, 1)`);
      c.close();
      const h = openDatabase(join(at, 'history.db'), HISTORY.slice(0, 1));
      h.exec("INSERT INTO worlds VALUES (1, 5, 1024, 100); INSERT INTO routes VALUES (1, 7, 3, 'a', 'bus'); INSERT INTO route_day VALUES (1, 7, 3, 10, 5, 1, 99)");
      h.close();
      const db = openDataDb(at);
      const accounts = new Accounts(join(at, 'accounts.json'), { db });
      expect(accounts.byId(3)).toMatchObject({ name: 'Taro', company: '会社', createdAt: 1700, ...(steps === 2 ? { sealed: 'sealed' } : {}) });
      expect(accounts.idsLeft).toBeGreaterThan(0);
      expect(rows(db, 'SELECT MESSAGE_ID, DELETE_FLAG FROM CHAT_MESSAGE ORDER BY MESSAGE_ID')).toEqual([
        { MESSAGE_ID: 1, DELETE_FLAG: 1 },
        { MESSAGE_ID: 2, DELETE_FLAG: 0 },
      ]);
      expect(rows(db, 'SELECT ROUTE_ID, TOTAL_PASSENGERS FROM ROUTE_DAY')).toEqual([{ ROUTE_ID: 7, TOTAL_PASSENGERS: 99 }]);
      db.close();
    }
  });

  it('PT-A-09: accounts.json だけのフォルダ(DBより前の版)から、rivalines.db にアカウントが入る', () => {
    writeFileSync(join(dir, 'accounts.json'), JSON.stringify([{ id: 2, name: 'Taro', salt: 'a', hash: 'b', createdAt: 1, color: 0 }]));
    writeFileSync(join(dir, 'accounts.nextid'), '8');
    writeFileSync(join(dir, 'world.sav'), 'world');
    const db = openDataDb(dir);
    const accounts = new Accounts(join(dir, 'accounts.json'), { db });
    expect(accounts.byId(2)?.name).toBe('Taro');
    expect(rows(db, "SELECT META_VALUE FROM META WHERE META_KEY = 'next_id'")).toEqual([{ META_VALUE: '8' }]);
    expect(existsSync(join(dir, 'accounts.nextid'))).toBe(false);
    expect(readFileSync(join(dir, 'accounts.json'), 'utf8')).toMatch(/rivalines\.db/);
    db.close();
    // The next start finds the note and the database
    const again = openDataDb(dir);
    expect(new Accounts(join(dir, 'accounts.json'), { db: again }).byId(2)?.name).toBe('Taro');
    again.close();
  });

  it('PT-A-10: user_version が新しすぎる accounts.db なら止まる。chat.db・history.db なら .broken になり、アカウントは写る', () => {
    v2();
    const c = new DatabaseSync(join(dir, 'chat.db'));
    c.exec(`PRAGMA user_version = ${CHAT.length + 1}`);
    c.close();
    const told: string[] = [];
    const db = openDataDb(dir, (m) => told.push(m));
    expect(existsSync(join(dir, 'chat.db.broken'))).toBe(true);
    expect(told).toHaveLength(1);
    expect(rows(db, 'SELECT count(*) AS n FROM ACCOUNT')).toEqual([{ n: 2 }]);
    expect(rows(db, 'SELECT count(*) AS n FROM CHAT_MESSAGE')).toEqual([{ n: 0 }]);
    db.close();

    const at = mkdtempSync(join(tmpdir(), 'one-db-new-'));
    v2(at);
    const a = new DatabaseSync(join(at, 'accounts.db'));
    a.exec(`PRAGMA user_version = ${ACCOUNTS.length + 1}`);
    a.close();
    expect(() => openDataDb(at)).toThrow(/accounts\.db を使えません/);
    expect(existsSync(join(at, 'accounts.db'))).toBe(true);
  });

  it('PT-A-11: 壊れた chat.db・history.db は .broken になり、サーバーは動く。壊れた accounts.db なら止まる', () => {
    v2();
    for (const f of ['chat.db', 'history.db']) writeFileSync(join(dir, f), 'not a database, only a text that is long enough to be read as one');
    const db = openDataDb(dir);
    expect(
      readdirSync(dir)
        .filter((f) => f.endsWith('.broken'))
        .sort(),
    ).toEqual(['chat.db.broken', 'history.db.broken']);
    expect(rows(db, 'SELECT count(*) AS n FROM ACCOUNT')).toEqual([{ n: 2 }]);
    db.close();
    const at = mkdtempSync(join(tmpdir(), 'one-db-bad-'));
    v2(at);
    writeFileSync(join(at, 'accounts.db'), 'not a database, only a text that is long enough to be read as one');
    expect(() => openDataDb(at)).toThrow(/accounts\.db を使えません/);
  });

  it('PT-A-11 の続き: 最初の写しで止まったあと、accounts.db を移してから起動し直しても、空の rivalines.db では始まらない', () => {
    v2();
    writeFileSync(join(dir, 'accounts.db'), 'not a database, only a text that is long enough to be read as one');
    expect(() => openDataDb(dir)).toThrow(/accounts\.db を使えません/);
    expect(existsSync(join(dir, 'rivalines.db'))).toBe(true); // left empty by the start that stopped
    renameSync(join(dir, 'accounts.db'), join(dir, 'accounts.db.moved-away'));
    expect(() => openDataDb(dir)).toThrow(/空のアカウントで始めないよう止めました/);
    // With the accounts back, the copy is done
    const at = mkdtempSync(join(tmpdir(), 'one-db-good-'));
    v2(at);
    cpSync(join(at, 'accounts.db'), join(dir, 'accounts.db'));
    const db = openDataDb(dir);
    expect(rows(db, 'SELECT count(*) AS n FROM ACCOUNT')).toEqual([{ n: 2 }]);
    db.close();
  });

  it('PT-A-12: 壊れた rivalines.db では、分かるエラーを出して止まる', () => {
    writeFileSync(join(dir, 'rivalines.db'), 'not a database, only a text that is long enough to be read as one');
    expect(() => openDataDb(dir)).toThrow(/rivalines\.db を開けません。壊れていれば、控えから戻してください/);
  });

  it('PT-A-13: rivalines.db がなく、置き書き(新旧)・*.before-merge・world.sav のどれかがあると止まる', () => {
    const signs: [string, string][] = [
      ['accounts.json', 'The accounts are in accounts.db (see docs/OPERATIONS.md)\n'],
      ['accounts.json', 'The accounts are in rivalines.db (see docs/OPERATIONS.md)\n'],
      ['accounts.db.before-merge', ''],
      ['world.sav', 'world'],
    ];
    for (const [f, text] of signs) {
      const at = mkdtempSync(join(tmpdir(), 'one-db-sign-'));
      writeFileSync(join(at, f), text);
      expect(() => openDataDb(at), f).toThrow(/空のアカウントで始めないよう止めました/);
      expect(existsSync(join(at, 'rivalines.db'))).toBe(false);
    }
    // A new folder starts
    openDataDb(dir).close();
    expect(existsSync(join(dir, 'rivalines.db'))).toBe(true);
  });

  it('PT-A-14: 次のアカウント番号は META.next_id から引き継がれ、accounts.nextid は消える', async () => {
    v2();
    const db = openDataDb(dir);
    const accounts = new Accounts(join(dir, 'accounts.json'), { db });
    expect(existsSync(join(dir, 'accounts.nextid'))).toBe(false);
    expect(await accounts.register('hanako', 'secret12')).toMatchObject({ ok: true, account: { id: 7 } });
    db.close();
  });

  it('PT-A-16: 開いたあとの書き込みが失敗しても、チャット・推移は例外を出さない', () => {
    const db = openDataDb(dir);
    const chat = new Chat(db, T);
    const h = HistoryDb.open(db)!;
    db.exec('DROP TABLE CHAT_MESSAGE; DROP TABLE LEAVING_COMPANY');
    expect(chat.post({ id: 1, name: 'a' }, 'hello', T)).toMatchObject({ ok: true });
    expect(() => h.forget(1)).not.toThrow();
    h.close();
    db.close();
  });
});

describe('PT-A-19: 1つの接続をみんなで使う', () => {
  it('transaction() の中の transaction() は SAVEPOINT になり、外の ROLLBACK で全部戻る。内の失敗は内だけ戻る', () => {
    const db = openDatabase(':memory:', ['CREATE TABLE T (V INTEGER);']);
    transaction(db, () => {
      db.exec('INSERT INTO T VALUES (1)');
      expect(() =>
        transaction(db, () => {
          db.exec('INSERT INTO T VALUES (2)');
          throw new Error('inner');
        }),
      ).toThrow('inner');
      transaction(db, () => db.exec('INSERT INTO T VALUES (3)'));
    });
    expect(rows(db, 'SELECT V FROM T')).toEqual([{ V: 1 }, { V: 3 }]);
    expect(() =>
      transaction(db, () => {
        transaction(db, () => db.exec('INSERT INTO T VALUES (4)'));
        throw new Error('outer');
      }),
    ).toThrow('outer');
    expect(rows(db, 'SELECT V FROM T')).toEqual([{ V: 1 }, { V: 3 }]);
    expect(db.isTransaction).toBe(false);
    db.close();
  });

  it('各クラスの close() では DB が閉じない', () => {
    const db = openDataDb(dir);
    new Chat(db).close();
    HistoryDb.open(db)!.close();
    expect(rows(db, 'SELECT count(*) AS n FROM ACCOUNT')).toEqual([{ n: 0 }]);
    db.close();
  });
});

// The real data of a v2 server (a copy: never the live folder). V2_DATA_DIR=/tmp/copy npx vitest run server/db/open.test.ts
describe.runIf(process.env.V2_DATA_DIR)('v2 のデータの写し', () => {
  it('写した行と6列の値が元と同じで、2回目の起動でも変わらない', () => {
    cpSync(process.env.V2_DATA_DIR!, dir, { recursive: true });
    for (const f of readdirSync(dir)) if (/^server\.lock/.test(f)) writeFileSync(join(dir, f), '');
    const was = before();
    const db = openDataDb(dir);
    expect(after(db, Object.keys(was))).toEqual(was);
    const accounts = new Accounts(join(dir, 'accounts.json'), { db });
    if (was.ACCOUNT) expect(accounts.count).toBe((was.ACCOUNT as { DELETE_FLAG: number }[]).filter((a) => !a.DELETE_FLAG).length);
    else expect(accounts.count).toBeGreaterThan(0); // from accounts.json (a folder from before the database)
    db.close();
    const again = openDataDb(dir);
    expect(after(again, Object.keys(was))).toEqual(was);
    again.close();
  });
});
