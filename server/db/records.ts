/**
 * Writing what the game hands over in sim.records (docs/design/v3/A-db.md 3.4) to the server's database.
 * The server drains the records every 2 seconds (recordsDrain.ts) and writes them here in one transaction, outside the game's tick.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { RecordEvent } from '../../src/shared/sim/records';
import { SYSTEM, transaction, upsert } from '../sqlite';

/** Write the events of one drain into world `world`, in one transaction. Throws when the database fails (the caller logs it) */
export function writeRecords(db: DatabaseSync, world: number, events: readonly RecordEvent[], now = Date.now()): void {
  if (!events.length) return;
  transaction(db, () => {
    let goal: ReturnType<typeof upsert> | undefined;
    let scenario: ReturnType<typeof upsert> | undefined;
    let news: ReturnType<typeof upsert> | undefined;
    let money: ReturnType<DatabaseSync['prepare']> | undefined;
    for (const e of events) {
      switch (e.kind) {
        case 'money':
          money ??= db.prepare(
            `INSERT INTO MONEY_ENTRY (WORLD_ID, COMPANY_ID, GAME_TICK, ENTRY_KIND, AMOUNT, COUNTERPART_ID, NOTE_TEXT, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          );
          money.run(world, e.companyId, e.tick, e.entryKind, e.amount, e.counterpartId ?? null, e.note ?? null, SYSTEM, now, SYSTEM, now);
          break;
        case 'goal':
          goal ??= upsert(db, 'GOAL_ACHIEVEMENT', ['WORLD_ID', 'COMPANY_ID', 'GOAL_ID'], ['ACHIEVED_AT', 'GAME_DAY']);
          goal([world, e.companyId, e.goalId, now, e.day], SYSTEM, now);
          break;
        case 'scenario':
          scenario ??= upsert(db, 'SCENARIO_COMPLETION', ['WORLD_ID', 'COMPANY_ID', 'SCENARIO_ID'], ['COMPLETED_AT', 'GAME_DAY']);
          scenario([world, e.companyId, e.scenarioId, now, e.day], SYSTEM, now);
          break;
        case 'townNews':
          news ??= upsert(db, 'TOWN_NEWS', ['WORLD_ID', 'NEWS_ID'], ['GAME_TICK', 'TOWN_ID', 'TILE_X', 'TILE_Y', 'NEWS_KIND', 'NEWS_ARGS']);
          news([world, e.newsId, e.tick, e.townId, e.x, e.y, e.newsKind, JSON.stringify(e.args)], SYSTEM, now);
          break;
      }
    }
  });
}
