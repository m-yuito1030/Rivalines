/**
 * Asking the server for records kept in its database (docs/design/v3/A-db.md 3.3, 3.4).
 * Answered like a command: `{ type: 'res', req, res }`. Each kind of question may be asked once per 10 seconds per connection;
 * one asked sooner is answered with `{ ok: false, msg: 'limit', data: { rows: [] } }`. Without the database the rows are empty.
 */
import type { FiscalReport } from '../sim/economy/economy';

/** Seconds between two questions of the same kind (the screen keeps its button off for as long) */
export const HISTORY_ASK_SEC = 10;

/** The company's fiscal reports older than period `before`, newest first, at most 10 */
export interface FiscalHistoryMsg {
  type: 'fiscalHistory';
  req: number;
  before: number;
}

/** `res.data` of the answer to fiscalHistory */
export interface FiscalHistoryData {
  rows: FiscalReport[];
}
