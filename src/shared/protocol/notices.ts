/**
 * Notices kept for a company until it closes them (docs/design/v3/00-interfaces.md 3, B-removals.md 3.4).
 * They are saved with the company, so a company that is not connected still sees them at its next login.
 * The server sends the unread ones in a `notices` message; the screen sends `notice-ack` when the player closes one.
 */

/**
 * An event of one company (踏切事故, a goal reached, ...). Bundle I makes the real union `CompanyEvent` in `protocol/events.ts`;
 * until then only its `kind` is known here. Replace this with `CompanyEvent` when that file exists
 */
export type NoticeEvent = { kind: string } & Record<string, unknown>;

/** One refund of the v3 update (B2-B4 fill these) */
export interface V3Refund {
  reason: 'rival' | 'right' | 'consult';
  /** The rival's name, or the town and facility kind of a right */
  name?: string;
  amount: number;
}

/** What the v3 update did to one company. B1 makes the shape; each bundle fills its own items */
export interface V3UpgradeNotice {
  id: number;
  kind: 'v3-upgrade';
  /** The day of the update */
  day: number;
  /** Refunds for the removed features (bundle B) */
  refunds: V3Refund[];
  /** Goals marked as reached at the update (bundle J) */
  goals?: number[];
  /** Old stations replaced (bundle C) */
  stations?: number;
  /** The training level not carried over, 1-5 (bundle E; absent for level 0) */
  training?: number;
  /** Net worth before and after the fix of construction costs counted twice (bundle E; only when it went down) */
  assetFix?: { before: number; after: number };
}

/** Something that happened while the company was not connected (bundle I moves these from `sim.companyEvents`) */
export interface EventNotice {
  id: number;
  kind: 'event';
  day: number;
  ev: NoticeEvent;
}

export type CompanyNotice = V3UpgradeNotice | EventNotice;

/** Server -> client: every unread notice of the company (sent at login and whenever one is added) */
export type NoticesMsg = { type: 'notices'; list: CompanyNotice[] };
/** Client -> server: the player closed a notice */
export type NoticeAckMsg = { type: 'notice-ack'; id: number };

/** Whether a v3 update notice has anything to tell (a company with nothing gets no notice) */
export const v3NoticeHasItems = (n: Omit<V3UpgradeNotice, 'id' | 'kind' | 'day'>): boolean =>
  n.refunds.length > 0 || (n.goals?.length ?? 0) > 0 || (n.stations ?? 0) > 0 || (n.training ?? 0) > 0 || n.assetFix !== undefined;
