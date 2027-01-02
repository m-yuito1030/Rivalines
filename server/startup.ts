import type { Simulation, SimState } from '../src/shared/sim/simulation';
import type { RecordEvent } from '../src/shared/sim/records';
import { applyV3Upgrade, type UpgradeResult, type UpgradeStep, V3_STEPS } from '../src/shared/sim/upgrade/v3Upgrade';
import { drainRecords } from './recordsDrain';
import { type Usage, realDayOf } from './usage';

/**
 * At start-up, before the world runs: every account's last connection (Usage) goes to the simulation once, for the companies world.sav has no
 * last login of yet (00-interfaces.md 8). The simulation's real day is brought up to today, as before each day close
 */
export function tellLastLogins(sim: Pick<Simulation, 'setLastLogin' | 'realDay'>, usage: Pick<Usage, 'lastDays'>, now = Date.now()): number {
  const days = usage.lastDays(now);
  for (const [id, day] of days) sim.setLastLogin(id, day);
  sim.realDay = Math.max(sim.realDay, realDayOf(now));
  return days.length;
}

export interface OpenWorldDeps {
  /** Writes world.sav */
  save(sim: Simulation): Promise<void>;
  /** Writes the records to the database (absent without one: they are dropped) */
  write?: (events: RecordEvent[]) => void;
  /** Tests only */
  steps?: readonly UpgradeStep[];
}

/**
 * Start-up order of the world (docs/design/v3/00-interfaces.md 1.2), before any connection is accepted:
 * records on -> v3 update -> save world.sav once -> drain the records.
 * Refunds and their marks live in the same memory state, so a crash before the save just redoes the update from the old save,
 * and the money entries (still in the records) are written only after the save: neither is ever doubled
 */
export async function openWorld(sim: Simulation, restore: SimState | undefined, deps: OpenWorldDeps): Promise<UpgradeResult> {
  sim.records.enabled = true;
  const r = applyV3Upgrade(sim, restore, deps.steps ?? V3_STEPS);
  if (r.done.length) console.log(`[world] v3 への更新: ${r.done.join(', ')}(知らせ ${r.noticed.length}社)`);
  for (const m of r.log) console.log(`[world] v3 への更新: ${m}`);
  await deps.save(sim);
  drainRecords(sim, deps.write);
  return r;
}
