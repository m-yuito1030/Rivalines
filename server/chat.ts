import type { DatabaseSync } from 'node:sqlite';
import type { ChatMsg } from '../src/shared/protocol';
import { openDatabase } from './sqlite';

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

/** Schema steps, applied in order. Never edit one that was released: add another */
const MIGRATIONS = [
  `CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE INDEX messages_at ON messages (at);
   CREATE INDEX messages_account ON messages (account);
   -- Messages of this account up to this ID are not shown to players (it was deleted or banned). One row, however much it wrote
   CREATE TABLE hidden (account INTEGER PRIMARY KEY, upto INTEGER NOT NULL);`,
];
const SHOWN = 'NOT EXISTS (SELECT 1 FROM hidden h WHERE h.account = messages.account AND h.upto >= messages.id)';
const COLUMNS = 'id, account AS "from", name, text, at';

/**
 * Public chat. Players see the latest CHAT_KEEP messages; every message is kept in <data>/chat.db for CHAT_DAYS days, for the operator.
 * When an account is deleted or banned, its messages leave the players' screens but stay in the database for the same time. When the operators receive a report, the reported message is attached
 * to the report (so it survives there). A failure of the database never stops the chat: it is logged, and the chat goes on in memory.
 */
export class Chat {
  private log: ChatMsg[] = [];
  private nextId = 1;
  private db: DatabaseSync | null = null;
  /** Accounts with messages that players can see (kept here, so that the hourly check does not read the whole table) */
  private shown = new Set<number>();
  private recent = new Map<number, { at: number; text: string }[]>();
  private mutedUntil = new Map<number, number>();
  /** Messages of each account in its current 24 hours */
  private today = new Map<number, { since: number; n: number }>();

  /** Without a file the messages live in memory only (tests) */
  constructor(
    file?: string,
    now = Date.now(),
    private maxRows = CHAT_ROWS,
  ) {
    if (!file) return;
    try {
      this.db = openDatabase(file, MIGRATIONS, true);
      this.purge(now);
      this.log = (this.db.prepare(`SELECT ${COLUMNS} FROM messages WHERE ${SHOWN} ORDER BY id DESC LIMIT ?`).all(CHAT_KEEP) as unknown as ChatMsg[])
        .map((m) => ({ ...m }))
        .reverse();
      for (const r of this.db.prepare(`SELECT DISTINCT account FROM messages WHERE ${SHOWN}`).all()) this.shown.add(r.account as number);
      // Never reuse the ID of a deleted message
      const last = this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'messages'").get() as { seq: number } | undefined;
      this.nextId = (last?.seq ?? 0) + 1;
    } catch (e) {
      console.error('[chat] DBを開けません。メモリの中だけで続けます:', (e as Error).message);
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
    const before = now - CHAT_DAYS * DAY_MS;
    this.log = this.log.filter((m) => m.at >= before);
    this.write('古い発言の削除', (db) => {
      // Empty the -wal file too, so that the deleted text is really gone
      const old = db.prepare('DELETE FROM messages WHERE at < ?').run(before).changes;
      const many = db.prepare('DELETE FROM messages WHERE id <= (SELECT max(id) FROM messages) - ?').run(this.maxRows).changes;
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
    this.write('発言の読み出し', (db) => {
      // Two statements: with one "account is null or equal" condition SQLite cannot use the index
      const rows =
        account === null
          ? db.prepare(`SELECT ${COLUMNS} FROM messages WHERE at >= ? ORDER BY id DESC LIMIT 1000`).all(since)
          : db.prepare(`SELECT ${COLUMNS} FROM messages WHERE account = ? AND at >= ? ORDER BY id DESC LIMIT 1000`).all(account, since);
      out = (rows as unknown as ChatMsg[]).map((m) => ({ ...m })).reverse();
    });
    return out;
  }

  close(): void {
    this.db?.close();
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
        day!.n = db.prepare('SELECT count(*) AS n FROM messages WHERE account = ? AND at > ?').get(from.id, now - DAY_MS)!.n as number;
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
    this.write('発言の保存', (db) => db.prepare('INSERT INTO messages (id, account, name, text, at) VALUES (?, ?, ?, ?, ?)').run(msg.id, msg.from, msg.name, msg.text, msg.at));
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
  hide(id: number): void {
    this.log = this.log.filter((m) => m.from !== id);
    this.write('発言の非表示', (db) => db.prepare('INSERT OR REPLACE INTO hidden VALUES (?, ?)').run(id, this.nextId - 1));
    this.shown.delete(id);
    this.recent.delete(id);
    this.mutedUntil.delete(id);
  }
}
