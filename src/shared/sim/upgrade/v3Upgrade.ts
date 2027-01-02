import type { Simulation, SimState } from '../simulation';
import { playerMetrics } from '../economy/weekly';
import type { EntryKind } from '../records';
import { type V3Refund, type V3UpgradeNotice, v3NoticeHasItems } from '../../protocol/notices';

/**
 * The update of an old save to v3 (docs/design/v3/B-removals.md 3, 00-interfaces.md 1.2).
 * Called only by the server, once at start-up, between `records.enabled = true` and the first save (server/startup.ts).
 * Each step has its own mark, so a save from any version gets only the steps it still lacks, each exactly once.
 */

/** The steps already done, with the day each was done. Kept in world.sav (`SimState.upgrades`) */
export interface Upgrades {
  /** B2: refunds for acquired rivals */
  v3Rivals?: number;
  /** B3: refunds for monopoly rights */
  v3Rights?: number;
  /** B4: refund of the consulting fee */
  v3Consult?: number;
  /** J: goals already met at the update */
  v3Goals?: number;
  /** C: old stations replaced (the replacing itself is done in transitStore.restore) */
  v3Stations?: number;
  /** E: the one-off payment and the base day of the age multiplier */
  v3Money?: number;
  /** E: the fix of construction costs counted twice in net worth */
  v3Assets?: number;
}
export type UpgradeMark = keyof Upgrades;

/** Every mark. A new world sets all of them, since it has nothing to update */
export const UPGRADE_MARKS: readonly UpgradeMark[] = ['v3Rivals', 'v3Rights', 'v3Consult', 'v3Goals', 'v3Stations', 'v3Money', 'v3Assets'];

/** The items of one company's update notice while the steps run (a company whose draft stays empty gets no notice) */
export type V3Draft = Omit<V3UpgradeNotice, 'id' | 'kind' | 'day'>;

const REFUND_ENTRY: Record<V3Refund['reason'], EntryKind> = { rival: 'refund_rival', right: 'refund_rights', consult: 'refund_consult' };

export interface UpgradeCtx {
  sim: Simulation;
  /** The save as it was read (fields that v3 no longer keeps, such as rivals, are only here) */
  restore: SimState;
  /** The day of the update */
  day: number;
  /** The notice being built for a company (made on first use) */
  draft(companyId: number): V3Draft;
  /**
   * Pay a refund: `earn('refund', …)` (it is not counted as profit, sales or assets), one money entry, and a line in the notice.
   * Nothing is paid to a company that no longer exists
   */
  refund(companyId: number, reason: V3Refund['reason'], amount: number, name?: string): void;
}

export interface UpgradeStep {
  mark: UpgradeMark;
  run(ctx: UpgradeCtx): void;
}

/**
 * The steps, in the order they run. B2-B4, C, E and J each add their own step here.
 * B1 only makes the frame, so there is none yet and no mark is set for an old save
 */
export const V3_STEPS: UpgradeStep[] = [];

export interface UpgradeResult {
  /** Marks set by this call */
  done: UpgradeMark[];
  /** Companies that got an update notice */
  noticed: number[];
}

/**
 * Update the world to v3. `restore` is the save the world was made from (undefined: a new world, which only gets every mark).
 * The weekly ranking's net-worth baseline is moved by each company's change, so the update does not count as this week's gain
 */
export function applyV3Upgrade(sim: Simulation, restore: SimState | undefined, steps: readonly UpgradeStep[] = V3_STEPS): UpgradeResult {
  const day = sim.day;
  if (!restore) {
    const done = UPGRADE_MARKS.filter((m) => sim.upgrades[m] === undefined);
    for (const m of done) sim.upgrades[m] = day;
    return { done, noticed: [] };
  }
  const todo = steps.filter((s) => sim.upgrades[s.mark] === undefined);
  if (!todo.length) return { done: [], noticed: [] };

  const ids = [...sim.players.keys()];
  const before = new Map(ids.map((id) => [id, playerMetrics(sim, id).nw]));
  const drafts = new Map<number, V3Draft>();
  const draft = (id: number): V3Draft => {
    let d = drafts.get(id);
    if (!d) drafts.set(id, (d = { refunds: [] }));
    return d;
  };
  const ctx: UpgradeCtx = {
    sim,
    restore,
    day,
    draft,
    refund(id, reason, amount, name) {
      const co = sim.players.get(id);
      if (!co || !(amount > 0)) return;
      co.earn('refund', amount);
      co.detail(REFUND_ENTRY[reason], amount, name ? { note: name } : undefined);
      draft(id).refunds.push(name ? { reason, name, amount } : { reason, amount });
    },
  };
  const done: UpgradeMark[] = [];
  for (const s of todo) {
    s.run(ctx);
    sim.upgrades[s.mark] = day;
    done.push(s.mark);
  }

  for (const id of ids) {
    if (!sim.players.has(id)) continue;
    const d = playerMetrics(sim, id).nw - (before.get(id) ?? 0);
    if (d) sim.weekly.shiftBase(id, d);
  }
  const noticed: number[] = [];
  for (const [id, d] of drafts) {
    const co = sim.players.get(id);
    if (!co || !v3NoticeHasItems(d)) continue;
    co.addNotice<V3UpgradeNotice>({ kind: 'v3-upgrade', day, ...d });
    noticed.push(id);
  }
  return { done, noticed };
}
