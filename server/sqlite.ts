/** Opening the server's SQLite files (history.db, accounts.db, chat.db) and upgrading their tables */
import { DatabaseSync } from 'node:sqlite';

/** All of `fn` is written, or none of it */
export function transaction(db: DatabaseSync, fn: () => void): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    fn();
    db.exec('COMMIT');
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  }
}

/** Open a database and apply the schema steps it does not have yet, in order. Never edit a step that was released: add another. Throws when the file cannot be used.
 * The game waits for every write. `quick` (chat, long-term records) does not wait for the disk at each one: a power cut can lose the last moments,
 * but never damages the file. The accounts do wait. A quick file has a -wal file beside it while it is open; a copy of the folder takes both. */
export function openDatabase(file: string, migrations: readonly string[], quick = false): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    // secure_delete: deleted rows (an account that left, old chat) are overwritten in the file, not just unlinked
    db.exec(quick ? 'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;' : 'PRAGMA journal_mode = DELETE;');
    db.exec('PRAGMA busy_timeout = 1000; PRAGMA secure_delete = ON;');
    const { user_version: at } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (at > migrations.length) throw new Error(`このDBは新しい版のものです(${at})`);
    for (let v = at; v < migrations.length; v++) transaction(db, () => db.exec(`${migrations[v]} PRAGMA user_version = ${v + 1};`));
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
