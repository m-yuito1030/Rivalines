/**
 * The server's one database, <data>/rivalines.db. It is opened here once, at start, and the same connection is handed to every part
 * (AccountStore, Chat, HistoryDb, ...). Nothing else opens or closes it: it is closed once, when the server stops.
 *
 * v2 kept three files (accounts.db, chat.db, history.db). At the first start their rows are copied in, once:
 * - each old file is brought to its last form (its LEGACY steps), checked, and its -wal file is emptied into it;
 * - it is ATTACHed, and in one transaction every table is copied by column name and its rows are counted against the old file.
 *   Only when every count matches is META.MERGED_V2_DB written (which files, how many rows in each table, when), and then it commits;
 * - after the commit the old files are renamed to *.before-merge, and they are deleted after KEEP_OLD_DAYS.
 * A problem with the accounts stops the server: starting without them would let anyone take the names of existing players.
 * An old chat.db or history.db that cannot be used is renamed to *.broken, the operator is told, and the server goes on without it.
 */
import { existsSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { LEGACY as ACCOUNTS_LEGACY, isAccountsNote } from '../accountStore';
import { LEGACY as CHAT_LEGACY } from '../chat';
import { LEGACY as HISTORY_LEGACY } from '../history';
import { SYSTEM, migrate, openDatabase, transaction, upsert } from '../sqlite';
import { ADMIN_ACTION_DAYS } from '../auditLog';
import { ANNOUNCEMENT_DAYS } from '../announcements';
import { REPORT_DAYS } from '../reports';
import { moveFiles } from './moveFiles';
import { DB_FILE, SCHEMA } from './schema';

/** Files put aside (*.before-merge, *.broken, *.moved, accounts.json.before-db) are deleted after this many days */
export const KEEP_OLD_DAYS = 14;
/** The META key that says the v2 files were copied in */
export const MERGED_V2_DB = 'MERGED_V2_DB';
/** The v2 files, and the tables each of them had in its last form */
const V2_FILES = [
  { file: 'accounts.db', steps: ACCOUNTS_LEGACY, tables: ['ACCOUNT', 'META'], vital: true },
  { file: 'chat.db', steps: CHAT_LEGACY, tables: ['CHAT_MESSAGE'], vital: false },
  { file: 'history.db', steps: HISTORY_LEGACY, tables: ['WORLD', 'RECORD_DAY', 'COMPANY_DAY', 'ROUTE', 'ROUTE_DAY', 'WEEKLY_RESULT', 'LEAVING_COMPANY'], vital: false },
] as const;

/** The value of META.MERGED_V2_DB: rows per table of each file that was copied */
interface Merged {
  at: number;
  files: Record<string, Record<string, number>>;
}

/** Put aside: names that the backup and the cleanup know (the -wal and -shm files keep their place after the name, so SQLite still pairs them) */
const ASIDE = /\.(before-merge|broken)(-wal|-shm|-journal)?$|\.moved$|^accounts\.json\.before-db|\.db\.exported-/;

/**
 * Open <dir>/rivalines.db (made when there is none), copy in the v2 files once, and delete what was put aside long ago. Call it after lockFolder(dir).
 * Throws when the accounts cannot be kept safe: the server must not start then. `notice` tells the operator about an old file that was put aside as broken
 */
export function openDataDb(dir: string, notice: (msg: string) => void = () => {}, now = Date.now()): DatabaseSync {
  const file = `${dir}/${DB_FILE}`;
  if (!existsSync(file)) mustHaveAccounts(dir); // before the file is made
  let db: DatabaseSync;
  try {
    db = openDatabase(file, SCHEMA);
  } catch (e) {
    throw new Error(`${file} を開けません。壊れていれば、控えから戻してください: ${(e as Error).message}`);
  }
  try {
    const check = String((db.prepare('PRAGMA quick_check').get() as { quick_check: string }).quick_check);
    if (check !== 'ok') throw new Error(`${file} が壊れています。控えから戻してください: ${check}`);
    // A first copy that failed leaves an empty file behind: until the copy is done (the mark), check the folder again as if there were none
    if (meta(db, MERGED_V2_DB) === undefined && count(db, 'ACCOUNT') === 0) mustHaveAccounts(dir);
    mergeV2(db, dir, notice, now);
    moveFiles(db, dir, notice, now);
  } catch (e) {
    db.close();
    throw e;
  }
  dropOld(dir, now);
  return db;
}

/** There is no rivalines.db. A folder that has been played in, but has nothing to take the accounts from, must not start with none */
function mustHaveAccounts(dir: string): void {
  const json = `${dir}/accounts.json`;
  if (existsSync(`${dir}/accounts.db`) || (existsSync(json) && !isAccountsNote(json))) return;
  const signs = [
    isAccountsNote(json) && 'accounts.json の置き書き',
    readdirSync(dir).some((f) => f.includes('.before-merge')) && '*.before-merge',
    existsSync(`${dir}/world.sav`) && 'world.sav',
  ].filter(Boolean);
  if (signs.length)
    throw new Error(
      `${dir} に ${DB_FILE} も accounts.db もありませんが、遊んだことのあるデータの置き場です(${signs.join('・')} があります)。` +
        `空のアカウントで始めないよう止めました。${DB_FILE} を控えから戻してください`,
    );
}

const count = (db: DatabaseSync, table: string): number => Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n);
const meta = (db: DatabaseSync, key: string): string | undefined =>
  (db.prepare('SELECT META_VALUE AS v FROM META WHERE META_KEY = ? AND DELETE_FLAG = 0').get(key) as { v: string } | undefined)?.v;

/** Open an old file, bring it to its last form, check it and empty its -wal into it. Throws when it cannot be used */
function openOld(path: string, steps: readonly string[]): DatabaseSync {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 1000');
    const check = String((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check);
    if (check !== 'ok') throw new Error(`壊れています: ${check}`);
    migrate(db, steps);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

/** Rename a database file with its -wal, -shm and -journal files. `suffix` goes after the name; the first free name is taken */
function putAside(path: string, suffix: string, now: number): string {
  let to = `${path}${suffix}`;
  if (existsSync(to)) to = `${path}.${now}${suffix}`;
  for (const extra of ['-wal', '-shm', '-journal']) if (existsSync(path + extra)) renameSync(path + extra, to + extra);
  renameSync(path, to);
  utimesSync(to, new Date(now), new Date(now)); // its time now says when it was put aside
  return to;
}

function mergeV2(db: DatabaseSync, dir: string, notice: (msg: string) => void, now: number): void {
  const mark = meta(db, MERGED_V2_DB);
  if (mark !== undefined) return finishMerge(dir, JSON.parse(mark) as Merged, now);
  const found: Merged = { at: now, files: {} };
  const attached: { file: string; alias: string; tables: readonly string[] }[] = [];
  for (const { file, steps, tables, vital } of V2_FILES) {
    const path = `${dir}/${file}`;
    if (!existsSync(path)) continue;
    let rows: Record<string, number>;
    try {
      const old = openOld(path, steps);
      rows = Object.fromEntries(tables.map((t) => [t, count(old, t)]));
      old.close();
    } catch (e) {
      const why = (e as Error).message;
      if (vital) throw new Error(`${path} を使えません。控えから戻してください(アカウントのないまま始めると、名前を取られるため止めました): ${why}`);
      const to = putAside(path, '.broken', now);
      const msg = `${file} を使えないため、写さずに ${to.slice(dir.length + 1)} という名前で残しました。サーバーはこのまま動きます: ${why}`;
      console.error(`[db] ${msg}`);
      notice(msg);
      continue;
    }
    found.files[file] = rows;
    attached.push({ file, alias: `OLD_${attached.length}`, tables });
  }
  for (const a of attached) db.prepare(`ATTACH DATABASE ? AS ${a.alias}`).run(`${dir}/${a.file}`);
  try {
    transaction(db, () => {
      for (const { file, alias, tables } of attached)
        for (const t of tables) {
          // The columns both have: a column added by a later step (ACCOUNT.INSTALL_GUIDE_SEEN) takes its default
          const names = (where: string) => (db.prepare(`PRAGMA ${where}.table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
          const theirs = new Set(names(alias));
          const columns = names('main')
            .filter((c) => theirs.has(c))
            .join(', ');
          const before = count(db, `main.${t}`);
          db.exec(`INSERT INTO main.${t} (${columns}) SELECT ${columns} FROM ${alias}.${t}`);
          const copied = count(db, `main.${t}`) - before;
          if (copied !== found.files[file][t]) throw new Error(`${file} の ${t} を写せませんでした(元は${found.files[file][t]}行、写せたのは${copied}行)`);
          // Players from v2 are not new: they are not shown the steps of "Add to Home Screen" (schema.ts step 3). Copied as they were, so the audit columns stay
          if (t === 'ACCOUNT') db.exec('UPDATE main.ACCOUNT SET INSTALL_GUIDE_SEEN = 1 WHERE INSTALL_GUIDE_SEEN IS NULL');
          // The message numbers go on from the old file: a deleted message's number is never used again
          if (t === 'CHAT_MESSAGE')
            db.exec(`DELETE FROM main.sqlite_sequence WHERE name = '${t}';
              INSERT INTO main.sqlite_sequence (name, seq) SELECT name, seq FROM ${alias}.sqlite_sequence WHERE name = '${t}'`);
        }
      upsert(db, 'META', ['META_KEY'], ['META_VALUE'])([MERGED_V2_DB, JSON.stringify(found)], SYSTEM, now);
    });
  } finally {
    for (const a of attached) db.exec(`DETACH DATABASE ${a.alias}`);
  }
  if (attached.length) console.log(`[db] v2 のDBを ${DB_FILE} へ写しました: ${JSON.stringify(found.files)}`);
  finishMerge(dir, found, now);
}

/** After the commit: rename the old files. One still under its name means the last start stopped before this; it must be the file that was copied */
function finishMerge(dir: string, merged: Merged, now: number): void {
  for (const { file, steps, tables } of V2_FILES) {
    const path = `${dir}/${file}`;
    if (!existsSync(path)) continue;
    const want = merged.files[file];
    let rows: Record<string, number> | undefined;
    try {
      const old = openOld(path, steps);
      rows = Object.fromEntries(tables.map((t) => [t, count(old, t)]));
      old.close();
    } catch {
      rows = undefined;
    }
    if (!want || !rows || tables.some((t) => rows[t] !== want[t]))
      throw new Error(
        `${DB_FILE} にはv2のDBを写し終えた印がありますが、${path} があり、写したときと行の数が違います(控えから戻したなど)。` +
          `どちらを使うか決めて、使わない方を別の場所へ移してください`,
      );
    putAside(path, '.before-merge', now);
  }
  // The next account number is in META.next_id. (Without accounts.db, AccountStore reads this file when it moves accounts.json in)
  if (merged.files['accounts.db']) rmSync(`${dir}/accounts.nextid`, { force: true });
}

/** Delete what was put aside (by a move to the database, or as broken) once it is older than KEEP_OLD_DAYS */
export function dropOld(dir: string, now = Date.now()): void {
  for (const f of readdirSync(dir)) {
    if (!ASIDE.test(f)) continue;
    try {
      if (now - statSync(`${dir}/${f}`).mtimeMs > KEEP_OLD_DAYS * 86_400_000) rmSync(`${dir}/${f}`);
    } catch (e) {
      console.warn(`[db] ${f} を消せませんでした:`, (e as Error).message);
    }
  }
}

/** How long the records from v2's files are kept (days). Written in the privacy policy: change both */
const EXPIRE: [table: string, column: string, days: number][] = [
  ['PLAYER_REPORT', 'REPORTED_AT', REPORT_DAYS],
  ['ADMIN_ACTION', 'ACTED_AT', ADMIN_ACTION_DAYS],
  ['ANNOUNCEMENT', 'POSTED_AT', ANNOUNCEMENT_DAYS],
];

/**
 * The one cleanup of old records in the database: at start and then once a day. Chat past its time, the long-term records (HistoryDb deletes them
 * a little at a time in the background) and the tables above. A failure is logged and tried again the next day
 */
export function startCleanup(
  db: DatabaseSync,
  parts: { chat?: { purge(now?: number): void }; history?: { sweep(): void } | null; news?: { purge(now?: number): void } },
  every = 86_400_000,
  now = Date.now(),
): { run(now?: number): void; stop(): void } {
  const run = (now = Date.now()) => {
    try {
      parts.chat?.purge(now);
      let gone = 0;
      for (const [table, column, days] of EXPIRE) gone += Number(db.prepare(`DELETE FROM ${table} WHERE ${column} < ?`).run(now - days * 86_400_000).changes);
      if (gone) db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); // empty the -wal file too, so that what was deleted is really gone
      parts.news?.purge(now);
    } catch (e) {
      console.error('[db] 古い記録を消せませんでした(明日また試します):', (e as Error).message);
    }
    parts.history?.sweep();
  };
  run(now);
  const timer = setInterval(() => run(), every).unref();
  return { run, stop: () => clearInterval(timer) };
}
