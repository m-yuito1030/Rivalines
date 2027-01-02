/**
 * The record of operator actions: when, from which address and through which door, what was done to whom, and whether it worked.
 * One row per action in ADMIN_ACTION of the server's database, deleted after a year (see db/cleanup.ts). Passwords and keys are never written.
 * The same line also goes to the server's log, so it is kept there when the database cannot be written.
 * There is one shared operator key, so the record cannot tell operators apart; it is there to notice misuse of the key.
 */
import type { DatabaseSync } from 'node:sqlite';
import { OPERATOR } from './sqlite';

export interface AdminSource {
  /** 'api' = the command line (inside the server), 'ui' = the operator's screen */
  via: 'api' | 'ui';
  ip: string;
}

/** The record is deleted this many days after an action (written in the privacy policy: change both) */
export const ADMIN_ACTION_DAYS = 365;
/** Actions the operator's screen asks for over and over just to draw itself */
const ROUTINE = new Set(['overview', 'dashboard', 'players', 'announcements']);
/** Actions whose free text is a reason or a length, worth keeping. The text of other actions is not recorded */
const WITH_NOTE = new Set(['ban', 'mute']);

const clip = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);

export function recordAdmin(db: DatabaseSync | null, from: AdminSource, action: string, who: string, text: string, result: 'ok' | 'failed' | 'wrong-key', now = Date.now()): void {
  if (result === 'ok' && ROUTINE.has(action)) return;
  const row = {
    at: new Date(now).toISOString(),
    via: from.via,
    ip: clip(from.ip, 64),
    action: clip(action, 32),
    target: who ? clip(who, 100) : undefined,
    note: text && WITH_NOTE.has(action) ? clip(text, 200) : undefined,
    result,
  };
  console.log(`[admin] ${JSON.stringify(row)}`);
  if (!db) return;
  try {
    putAdminAction(db, { ...row, at: now });
  } catch (e) {
    console.warn('[admin] 操作の記録に失敗:', (e as Error).message);
  }
}

/** One row of ADMIN_ACTION (also used to move the v2 file admin.jsonl in) */
export function putAdminAction(db: DatabaseSync, r: { at: number; via: string; ip: string; action: string; target?: string; note?: string; result: string }): void {
  db.prepare(
    `INSERT INTO ADMIN_ACTION (ACTED_AT, ACCESS_VIA, SOURCE_IP, ACTION_NAME, TARGET_TEXT, NOTE_TEXT, RESULT, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(r.at, r.via, r.ip, r.action, r.target ?? null, r.note ?? null, r.result, OPERATOR, r.at, OPERATOR, r.at);
}
