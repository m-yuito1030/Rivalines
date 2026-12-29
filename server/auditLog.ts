/**
 * The record of operator actions: when, from which address and through which door, what was done to whom, and whether it worked.
 * One JSON object per line in <data>/admin.jsonl. Passwords and keys are never written.
 * There is one shared operator key, so the record cannot tell operators apart; it is there to notice misuse of the key.
 */
import { appendFileSync, renameSync, statSync } from 'node:fs';

export interface AdminSource {
  /** 'api' = the command line (inside the server), 'ui' = the operator's screen */
  via: 'api' | 'ui';
  ip: string;
}

/** Past this size the file is moved to .1 (replacing the older one), so the record cannot fill the disk */
const MAX_BYTES = 5_000_000;
/** Actions the operator's screen asks for over and over just to draw itself */
const ROUTINE = new Set(['overview', 'dashboard', 'players', 'traffic', 'announcements']);
/** Actions whose free text is a reason or a length, worth keeping. The text of other actions is not recorded */
const WITH_NOTE = new Set(['ban', 'mute']);

const clip = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);

export function recordAdmin(file: string, from: AdminSource, action: string, who: string, text: string, result: 'ok' | 'failed' | 'wrong-key'): void {
  if (result === 'ok' && ROUTINE.has(action)) return;
  const line = JSON.stringify({
    at: new Date().toISOString(),
    via: from.via,
    ip: clip(from.ip, 64),
    action: clip(action, 32),
    target: who ? clip(who, 100) : undefined,
    note: text && WITH_NOTE.has(action) ? clip(text, 200) : undefined,
    result,
  });
  console.log(`[admin] ${line}`);
  try {
    try {
      if (statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`);
    } catch {
      // no file yet
    }
    appendFileSync(file, `${line}\n`, { mode: 0o600 });
  } catch (e) {
    console.warn('[admin] 操作の記録に失敗:', (e as Error).message);
  }
}
