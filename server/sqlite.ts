/** Opening SQLite files (the server's rivalines.db, see db/open.ts) and upgrading their tables */
import { chmodSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/**
 * Naming: tables, columns and indexes are UPPER_SNAKE_CASE, and tables are singular. Every table ends with these six columns: who made the row and when
 * (ms), who changed it last and when, how many times it changed, and whether it counts as deleted. "Who" is an account ID, or SYSTEM or OPERATOR.
 * Released schema steps contain this text: never edit it.
 */
export const AUDIT = `CREATED_BY INTEGER NOT NULL, CREATED_AT INTEGER NOT NULL, UPDATED_BY INTEGER NOT NULL, UPDATED_AT INTEGER NOT NULL,
     UPDATE_COUNT INTEGER NOT NULL DEFAULT 0, DELETE_FLAG INTEGER NOT NULL DEFAULT 0 CHECK (DELETE_FLAG IN (0, 1))`;
/** Values of CREATED_BY / UPDATED_BY that are not an account ID */
export const SYSTEM = 0;
export const OPERATOR = -1;

type Put = (values: readonly SQLInputValue[], by: number, at: number) => void;

/** Write rows of `table`: a new one is inserted; one with the same `keys` is changed, keeping who made it and when. `values` are in the order of keys, then columns */
export function upsert(db: DatabaseSync, table: string, keys: readonly string[], columns: readonly string[]): Put {
  const all = [...keys, ...columns, 'CREATED_BY', 'CREATED_AT', 'UPDATED_BY', 'UPDATED_AT'];
  const set = [...columns, 'UPDATED_BY', 'UPDATED_AT'].map((c) => `${c} = excluded.${c}`).join(', ');
  const st = db.prepare(`INSERT INTO ${table} (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')})
    ON CONFLICT (${keys.join(', ')}) DO UPDATE SET ${set}, UPDATE_COUNT = UPDATE_COUNT + 1, DELETE_FLAG = 0`);
  return (values, by, at) => void st.run(...values, by, at, by, at);
}

/** A small value kept in META (the table every database of the server has), or undefined */
export function getMeta(db: DatabaseSync, key: string): string | undefined {
  return (db.prepare('SELECT META_VALUE AS v FROM META WHERE META_KEY = ? AND DELETE_FLAG = 0').get(key) as { v: string } | undefined)?.v;
}

export function setMeta(db: DatabaseSync, key: string, value: string, by = SYSTEM, at = Date.now()): void {
  upsert(db, 'META', ['META_KEY'], ['META_VALUE'])([key, value], by, at);
}

let savepoints = 0;

/** All of `fn` is written, or none of it. Inside another transaction on the same connection it becomes a SAVEPOINT: `fn` is undone alone when it throws,
 * and everything is undone when the outer one is rolled back */
export function transaction(db: DatabaseSync, fn: () => void): void {
  if (db.isTransaction) {
    const name = `SP_${++savepoints}`;
    db.exec(`SAVEPOINT ${name}`);
    try {
      fn();
      db.exec(`RELEASE ${name}`);
    } catch (e) {
      if (db.isTransaction) db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
      throw e;
    }
    return;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    fn();
    db.exec('COMMIT');
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  }
}

/** Apply the schema steps the database does not have yet, in order. Throws when it is from a newer version (it has more steps than we know) */
export function migrate(db: DatabaseSync, migrations: readonly string[]): void {
  const { user_version: at } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (at > migrations.length) throw new Error(`このDBは新しい版のものです(${at})`);
  for (let v = at; v < migrations.length; v++) transaction(db, () => db.exec(`${migrations[v]} PRAGMA user_version = ${v + 1};`));
}

/** Open a database and apply the schema steps it does not have yet, in order. Never edit a step that was released: add another. Throws when the file cannot be used.
 * Every write waits for the disk (WAL with synchronous = FULL): a power cut loses nothing that was committed. The file has a -wal file beside it while it is open.
 * Copying it while the server runs can give a broken copy: scripts/backup.sh takes it with VACUUM INTO. */
export function openDatabase(file: string, migrations: readonly string[]): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    if (file !== ':memory:') chmodSync(file, 0o600);
    // secure_delete: deleted rows (an account that left, old chat) are overwritten in the file, not just unlinked
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 1000; PRAGMA secure_delete = ON;');
    migrate(db, migrations);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

/**
 * Only one server may use a data folder: two would overwrite each other's accounts. The lock is a transaction kept open for as long as the process
 * lives, so it goes away by itself, also after a crash. Keep the returned object. Throws when another process has it
 */
export function lockFolder(dir: string): DatabaseSync {
  const db = new DatabaseSync(`${dir}/server.lock`);
  try {
    db.exec('PRAGMA busy_timeout = 5000; BEGIN EXCLUSIVE');
  } catch {
    db.close();
    throw new Error(`${dir} は、動いている別のサーバーが使っています`);
  }
  return db;
}
