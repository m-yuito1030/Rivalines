import type { Simulation } from '../src/shared/sim/simulation';
import type { RecordEvent } from '../src/shared/sim/records';

/** How often the waiting records are taken out (ms) */
export const DRAIN_EVERY_MS = 2000;

/**
 * Take out every waiting record and hand it to `write`. Without a database (until A4 connects one) the records are dropped.
 * A failing write must not reach the game: it is logged and the records are lost
 */
export function drainRecords(sim: Pick<Simulation, 'records'>, write?: (events: RecordEvent[]) => void): number {
  const events = sim.records.drain();
  if (!events.length || !write) return events.length;
  try {
    write(events);
  } catch (e) {
    console.error(`[records] ${events.length}件を書けませんでした:`, (e as Error).message);
  }
  return events.length;
}

/** Drain the records every DRAIN_EVERY_MS */
export function startRecordsDrain(sim: Pick<Simulation, 'records'>, write?: (events: RecordEvent[]) => void): NodeJS.Timeout {
  return setInterval(() => drainRecords(sim, write), DRAIN_EVERY_MS).unref();
}
