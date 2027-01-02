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

/** The ranges the graphs of the management screen can show (game days back from today) */
export const HISTORY_RANGES = [30, 90, 180] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];

/** The company's own days of the last `days` game days (COMPANY_DAY). Days the company was not connected have no row */
export interface CompanyHistoryMsg {
  type: 'companyHistory';
  req: number;
  days: HistoryRange;
}

/** One day of the company (yen) */
export interface CompanyHistoryRow {
  day: number;
  stock: number;
  revenue: number;
  cost: number;
}

/** `res.data` of the answer to companyHistory (oldest first, at most 180 rows) */
export interface CompanyHistoryData {
  rows: CompanyHistoryRow[];
}
