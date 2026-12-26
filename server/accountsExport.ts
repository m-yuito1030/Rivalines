/**
 * Write the accounts back to accounts.json, to return to a version from before the database (accounts.db is moved aside, not deleted).
 * Stop the server first, then: docker compose run --rm --no-deps server npx tsx server/accountsExport.ts
 */
import { AccountStore } from './accountStore';
import { lockFolder } from './sqlite';

const dir = process.env.DATA_DIR ?? './data';
const lock = lockFolder(dir); // refuses while the server runs
const n = new AccountStore(`${dir}/accounts.json`).exportJson();
lock.close();
console.log(`${n}件のアカウントを accounts.json に書き出しました。前の版で起動できます`);
