/**
 * Write the accounts back to accounts.json, to return to a version from before the database (accounts.db is moved aside, not deleted).
 * Stop the server first, then: docker compose run --rm --no-deps server npx tsx server/accountsExport.ts
 */
import { AccountStore } from './accountStore';

const n = new AccountStore(`${process.env.DATA_DIR ?? './data'}/accounts.json`).exportJson();
console.log(`${n}件のアカウントを accounts.json に書き出しました。前の版で起動できます`);
