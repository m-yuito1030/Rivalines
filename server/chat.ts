import type { DatabaseSync } from 'node:sqlite';
import type { ChatMsg } from '../src/shared/protocol';
import { AUDIT, SYSTEM, transaction } from './sqlite';

export const CHAT_MAX_CHARS = 100;
export const CHAT_KEEP = 100;
/** Messages are deleted this many days after they were sent (written in the privacy policy: change both) */
export const CHAT_DAYS = 120;
const DAY_MS = 86_400_000;
/** Rate limit: at most this many messages within this window (ms) */
const WINDOW_MS = 10_000;
const WINDOW_MAX = 5;
/** One account can send this many messages in 24 hours, and the database keeps this many in all (the oldest go first): the disk cannot be filled by chatting */
const DAY_MAX = 500;
export const CHAT_ROWS = 1_000_000;
/** The same text cannot be sent again within this window (ms) */
const REPEAT_MS = 30_000;
/** Messages marked as deleted in one go */
const HIDE_STEP = 100;
/** New messages are written together this often (ms): every commit waits for the disk, and waiting at each message would hold up the game */
export const CHAT_WRITE_MS = 2000;

/** The steps of the v2 file chat.db, kept only to bring an old file to its last form before it is copied into rivalines.db (db/open.ts). Add nothing here: new steps go to db/schema.ts */
export const LEGACY = [
  `CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE INDEX messages_at ON messages (at);
   CREATE INDEX messages_account ON messages (account);
   -- Messages of this account up to this ID are not shown to players (it was deleted or banned). One row, however much it wrote
   CREATE TABLE hidden (account INTEGER PRIMARY KEY, upto INTEGER NOT NULL);`,
  // UPPER_SNAKE names and the audit columns. CREATED_AT is when the message was sent. DELETE_FLAG = 1 takes the place of `hidden`. The IDs go on from the old table
  `CREATE TABLE CHAT_MESSAGE (
     MESSAGE_ID INTEGER PRIMARY KEY AUTOINCREMENT, ACCOUNT_ID INTEGER NOT NULL, ACCOUNT_NAME TEXT NOT NULL, MESSAGE_TEXT TEXT NOT NULL, ${AUDIT});
   INSERT INTO CHAT_MESSAGE SELECT id, account, name, text, account, at, account, at, 0,
     EXISTS (SELECT 1 FROM hidden h WHERE h.account = messages.account AND h.upto >= messages.id) FROM messages ORDER BY id;
   DELETE FROM sqlite_sequence WHERE name = 'CHAT_MESSAGE';
   INSERT INTO sqlite_sequence (name, seq) SELECT 'CHAT_MESSAGE', seq FROM sqlite_sequence WHERE name = 'messages';
   DROP TABLE messages;
   DROP TABLE hidden;
   CREATE INDEX IX_CHAT_MESSAGE_CREATED_AT ON CHAT_MESSAGE (CREATED_AT);
   CREATE INDEX IX_CHAT_MESSAGE_ACCOUNT_ID ON CHAT_MESSAGE (ACCOUNT_ID, DELETE_FLAG);`,
];
/** As a ChatMsg. Rows with DELETE_FLAG = 1 (the account was deleted or banned) are for the operator only */
const COLUMNS = 'MESSAGE_ID AS id, ACCOUNT_ID AS "from", ACCOUNT_NAME AS name, MESSAGE_TEXT AS text, CREATED_AT AS at';

/**
 * Public chat. Players see the latest CHAT_KEEP messages; every message is kept in the server's database (CHAT_MESSAGE) for CHAT_DAYS days, for the operator.
 * When an account is deleted or banned, its messages leave the players' screens but stay in the database for the same time. When the operators receive a report, the reported message is attached
 * to the report (so it survives there). A failure of the database never stops the chat: it is logged, and the chat goes on in memory.
 */
export class Chat {
  private log: ChatMsg[] = [];
  private nextId = 1;
  private db: DatabaseSync | null = null;
  /** Accepted messages not written yet (see flush) */
  private pending: ChatMsg[] = [];
  private timer: NodeJS.Timeout | null = null;
  /** Accounts with messages that players can see (kept here, so that the hourly check does not read the whole table) */
  private shown = new Set<number>();
  private recent = new Map<number, { at: number; text: string }[]>();
  private mutedUntil = new Map<number, number>();
  /** Messages of each account in its current 24 hours */
  private today = new Map<number, { since: number; n: number }>();

  /** `db` is the server's database (shared: this class never closes it). Without it the messages live in memory only (tests) */
  constructor(
    db?: DatabaseSync | null,
    now = Date.now(),
    private maxRows = CHAT_ROWS,
  ) {
    if (!db) return;
    try {
      this.db = db;
      this.purge(now);
      this.log = (this.db.prepare(`SELECT ${COLUMNS} FROM CHAT_MESSAGE WHERE DELETE_FLAG = 0 ORDER BY MESSAGE_ID DESC LIMIT ?`).all(CHAT_KEEP) as unknown as ChatMsg[])
        .map((m) => ({ ...m }))
        .reverse();
      for (const r of this.db.prepare('SELECT DISTINCT ACCOUNT_ID FROM CHAT_MESSAGE WHERE DELETE_FLAG = 0').all()) this.shown.add(r.ACCOUNT_ID as number);
      // Never reuse the ID of a deleted message
      const last = this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'CHAT_MESSAGE'").get() as { seq: number } | undefined;
      this.nextId = (last?.seq ?? 0) + 1;
      this.timer = setInterval(() => this.flush(), CHAT_WRITE_MS).unref();
    } catch (e) {
      console.error('[chat] DBから発言を読めません。メモリの中だけで続けます:', (e as Error).message);
      this.db = null;
    }
  }

  private write(what: string, fn: (db: DatabaseSync) => void): void {
    if (!this.db) return;
    try {
      fn(this.db);
    } catch (e) {
      console.error(`[chat] ${what}に失敗しました:`, (e as Error).message);
    }
  }

  /** Whether the messages are being kept in the database */
  get stored(): boolean {
    return !!this.db;
  }

  /** Delete messages older than CHAT_DAYS, and the oldest when there are too many (at start, and every hour) */
  purge(now = Date.now()): void {
    this.flush();
    const before = now - CHAT_DAYS * DAY_MS;
    this.log = this.log.filter((m) => m.at >= before);
    this.write('古い発言の削除', (db) => {
      // Empty the -wal file too, so that the deleted text is really gone
      const old = db.prepare('DELETE FROM CHAT_MESSAGE WHERE CREATED_AT < ?').run(before).changes;
      const many = db.prepare('DELETE FROM CHAT_MESSAGE WHERE MESSAGE_ID <= (SELECT max(MESSAGE_ID) FROM CHAT_MESSAGE) - ?').run(this.maxRows).changes;
      if (old || many) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    });
  }

  /** The accounts whose messages players can see */
  authors(): number[] {
    return [...this.shown];
  }

  /** For the operator: kept messages of the last `days` days, of one account or of everyone, oldest first (at most the latest 1000) */
  search(account: number | null, days: number, now = Date.now()): ChatMsg[] {
    const since = now - days * DAY_MS;
    let out = this.log.filter((m) => m.at >= since && (account === null || m.from === account));
    this.flush();
    this.write('発言の読み出し', (db) => {
      // Two statements: with one "account is null or equal" condition SQLite cannot use the index
      const rows =
        account === null
          ? db.prepare(`SELECT ${COLUMNS} FROM CHAT_MESSAGE WHERE CREATED_AT >= ? ORDER BY MESSAGE_ID DESC LIMIT 1000`).all(since)
          : db.prepare(`SELECT ${COLUMNS} FROM CHAT_MESSAGE WHERE ACCOUNT_ID = ? AND CREATED_AT >= ? ORDER BY MESSAGE_ID DESC LIMIT 1000`).all(account, since);
      out = (rows as unknown as ChatMsg[]).map((m) => ({ ...m })).reverse();
    });
    return out;
  }

  /** Write the messages accepted since the last time, in one transaction (every CHAT_WRITE_MS, and before the server stops). A failure loses them from the database only */
  flush(): void {
    if (!this.pending.length) return;
    const list = this.pending;
    this.pending = [];
    this.write(`発言の保存(${list.length}件)`, (db) =>
      transaction(db, () => {
        const put = db.prepare(
          'INSERT INTO CHAT_MESSAGE (MESSAGE_ID, ACCOUNT_ID, ACCOUNT_NAME, MESSAGE_TEXT, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        );
        for (const m of list) put.run(m.id, m.from, m.name, m.text, m.from, m.at, m.from, m.at);
      }),
    );
  }

  /** Write what is left and stop writing. The database stays open: it belongs to the server (db/open.ts) */
  close(): void {
    this.flush();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.db = null;
  }

  /** Accept a message. On failure, returns the reason (a Japanese message key for tr()) */
  post(from: { id: number; name: string }, text: unknown, now = Date.now()): { ok: true; msg: ChatMsg } | { ok: false; reason: string } {
    if (typeof text !== 'string') return { ok: false, reason: '発言を入力してください' };
    const t = text
      .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t) return { ok: false, reason: '発言を入力してください' };
    if ([...t].length > CHAT_MAX_CHARS) return { ok: false, reason: '発言は100文字までです' };
    const until = this.mutedUntil.get(from.id) ?? 0;
    if (until > now) return { ok: false, reason: '現在、チャットでの発言が制限されています。' };
    const mine = (this.recent.get(from.id) ?? []).filter((r) => now - r.at < REPEAT_MS);
    if (mine.filter((r) => now - r.at < WINDOW_MS).length >= WINDOW_MAX) return { ok: false, reason: '続けて送信しています。少し待ってから次のメッセージを送ってください。' };
    if (mine.some((r) => r.text === t)) return { ok: false, reason: '同じ発言を続けて送れません' };
    let day = this.today.get(from.id);
    if (!day || now - day.since >= DAY_MS) {
      day = { since: now, n: 0 };
      // After a restart, what the account sent before it still counts
      this.write('発言の件数の確認', (db) => {
        const waiting = this.pending.filter((m) => m.from === from.id && m.at > now - DAY_MS).length;
        day!.n = waiting + (db.prepare('SELECT count(*) AS n FROM CHAT_MESSAGE WHERE ACCOUNT_ID = ? AND CREATED_AT > ?').get(from.id, now - DAY_MS)!.n as number);
      });
      this.today.set(from.id, day);
    }
    if (day.n >= DAY_MAX) return { ok: false, reason: '現在、チャットでの発言が制限されています。' };
    day.n++;
    mine.push({ at: now, text: t });
    this.recent.set(from.id, mine);
    const msg: ChatMsg = { id: this.nextId++, from: from.id, name: from.name, text: t, at: now };
    this.log.push(msg);
    this.shown.add(from.id);
    if (this.log.length > CHAT_KEEP) this.log.splice(0, this.log.length - CHAT_KEEP);
    if (this.db) this.pending.push(msg);
    return { ok: true, msg };
  }

  /** Recent messages (newest last) */
  recentLog(): ChatMsg[] {
    return [...this.log];
  }

  /** Mute an account from chat (minutes; 0 lifts it). Cleared by a server restart */
  mute(id: number, minutes: number, now = Date.now()): void {
    if (minutes <= 0) this.mutedUntil.delete(id);
    else this.mutedUntil.set(id, now + minutes * 60000);
  }

  /** Take an account's messages off the players' screens; the operator can still read them until CHAT_DAYS have passed (on account deletion or ban) */
  hide(id: number, by = SYSTEM): void {
    this.flush(); // its messages that are still waiting are marked too
    this.log = this.log.filter((m) => m.from !== id);
    this.hideRows(id, this.nextId - 1, by);
    this.shown.delete(id);
    this.recent.delete(id);
    this.mutedUntil.delete(id);
  }

  /** Set DELETE_FLAG on the messages up to `upto`, HIDE_STEP at a time so that the game never waits for long. If the server stops halfway, the hourly check at the next start goes on */
  private hideRows(id: number, upto: number, by: number): void {
    this.write('発言の非表示', (db) => {
      const { changes } = db
        .prepare(
          `UPDATE CHAT_MESSAGE SET DELETE_FLAG = 1, UPDATED_BY = ?, UPDATED_AT = ?, UPDATE_COUNT = UPDATE_COUNT + 1
           WHERE MESSAGE_ID IN (SELECT MESSAGE_ID FROM CHAT_MESSAGE WHERE ACCOUNT_ID = ? AND DELETE_FLAG = 0 AND MESSAGE_ID <= ? LIMIT ?)`,
        )
        .run(by, Date.now(), id, upto, HIDE_STEP);
      if (Number(changes) === HIDE_STEP) setTimeout(() => this.hideRows(id, upto, by), 200).unref();
    });
  }
}
