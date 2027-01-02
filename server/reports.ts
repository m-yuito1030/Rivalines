/**
 * Reports from players (read by the operators), in PLAYER_REPORT of the server's database. Never public; holds no personal data (only IDs, names, reason, time).
 * A handled report is not deleted: it gets HANDLED_AT/BY/HOW and leaves the operator's list. Every report is deleted a year after it was made (see db/cleanup.ts).
 * A failure of the database never stops the game: it is logged.
 */
import type { DatabaseSync } from 'node:sqlite';
import { OPERATOR, SYSTEM, transaction } from './sqlite';

export interface Report {
  id: number;
  /** Reporter and reported account IDs, plus their names at the time (so the report stays readable after the account is gone) */
  from: number;
  fromName: string;
  target: number;
  targetName: string;
  reason: string;
  at: number;
}

/** Reports are deleted this many days after they were made (written in the privacy policy: change both) */
export const REPORT_DAYS = 365;
const PER_DAY = 5;
const DAY = 24 * 3600 * 1000;
const COLUMNS = 'REPORT_ID AS id, REPORTER_ID AS "from", REPORTER_NAME AS fromName, TARGET_ID AS target, TARGET_NAME AS targetName, REASON_TEXT AS reason, REPORTED_AT AS at';

export class Reports {
  /** `db` is the server's database (shared: this class never closes it) */
  constructor(private readonly db: DatabaseSync) {}

  private run<T>(what: string, fn: () => T, fallback: T): T {
    try {
      return fn();
    } catch (e) {
      console.error(`[reports] ${what}に失敗しました:`, (e as Error).message);
      return fallback;
    }
  }

  /** File a report. On failure, returns the reason */
  add(from: { id: number; name: string }, target: { id: number; name: string }, reason: unknown, now = Date.now()): string | null {
    if (from.id === target.id) return '自分自身を通報することはできません';
    if (typeof reason !== 'string') return '理由を書いてください';
    const text = reason.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (!text) return '理由を書いてください';
    if ([...text].length > 200) return '理由は200文字までです';
    return this.run(
      '通報の保存',
      () => {
        const recent = this.db.prepare('SELECT TARGET_ID AS target FROM PLAYER_REPORT WHERE REPORTER_ID = ? AND REPORTED_AT > ?').all(from.id, now - DAY) as { target: number }[];
        if (recent.length >= PER_DAY) return `通報は1日${PER_DAY}件までです`;
        if (recent.some((r) => r.target === target.id)) return 'このプレイヤーはすでに通報済みです';
        this.db
          .prepare(
            `INSERT INTO PLAYER_REPORT (REPORTER_ID, REPORTER_NAME, TARGET_ID, TARGET_NAME, REASON_TEXT, REPORTED_AT, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(from.id, from.name, target.id, target.name, text, now, from.id, now, from.id, now);
        return null;
      },
      null,
    );
  }

  /** The reports not handled yet, oldest first */
  all(): Report[] {
    return this.run(
      '通報の読み出し',
      () =>
        (this.db.prepare(`SELECT ${COLUMNS} FROM PLAYER_REPORT WHERE HANDLED_AT IS NULL AND DELETE_FLAG = 0 ORDER BY REPORT_ID`).all() as unknown as Report[]).map((r) => ({
          ...r,
        })),
      [],
    );
  }

  /** Mark as handled (by id, or every open report about an account). `how`: dismissed, or the account was banned. The rows stay */
  handle(spec: { id?: number; target?: number }, how: 'dismiss' | 'ban' = 'dismiss', now = Date.now()): number {
    const [where, key] = spec.id !== undefined ? ['REPORT_ID', spec.id] : ['TARGET_ID', spec.target ?? -1];
    return this.run(
      '通報の対応',
      () =>
        Number(
          this.db
            .prepare(
              `UPDATE PLAYER_REPORT SET HANDLED_AT = ?, HANDLED_BY = ?, HANDLED_HOW = ?, UPDATED_BY = ?, UPDATED_AT = ?, UPDATE_COUNT = UPDATE_COUNT + 1
               WHERE ${where} = ? AND HANDLED_AT IS NULL AND DELETE_FLAG = 0`,
            )
            .run(now, OPERATOR, how, OPERATOR, now, key).changes,
        ),
      0,
    );
  }

  /** An account was deleted: the reports about it go, and its name leaves the reports it made */
  forget(id: number, now = Date.now()): void {
    this.run(
      '退会した人の通報の削除',
      () =>
        transaction(this.db, () => {
          this.db.prepare('DELETE FROM PLAYER_REPORT WHERE TARGET_ID = ?').run(id);
          this.db
            .prepare(`UPDATE PLAYER_REPORT SET REPORTER_NAME = '', UPDATED_BY = ?, UPDATED_AT = ?, UPDATE_COUNT = UPDATE_COUNT + 1 WHERE REPORTER_ID = ? AND REPORTER_NAME <> ''`)
            .run(SYSTEM, now, id);
        }),
      undefined,
    );
  }
}
