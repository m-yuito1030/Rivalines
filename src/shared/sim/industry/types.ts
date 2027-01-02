import type { IndustryKind, TownCargo } from './config';

/** One industry. Its position is the top-left tile of a square whose size depends on the industry kind */
export interface Industry {
  /** Stable id: decided by the region and the order of placement, so it does not depend on which regions were discovered first */
  id: number;
  kind: IndustryKind;
  x: number;
  y: number;
  /** Working rate (稼働率) 0..1: moves each month toward the share of the output that was carried away */
  rate: number;
  /** Secondary: price multiplier it pays for its input (0.5..2 of the base) */
  price: number;
  /** Secondary: input in stock (units) */
  stock: number;
  /** Fraction carried over between steps (so small outputs are not lost to rounding) */
  frac: number;
  /** Secondary: it had no input at the last production step (it is standing still) */
  idle?: boolean;
  /** This month so far: produced, sent to stops, input received */
  mProd: number;
  mShip: number;
  mGot: number;
  /** Last month: produced, and the share of it that was carried away (for the screen) */
  lastProd: number;
  lastShare: number;
}

/** A town's stock and price of one cargo type */
export interface TownCargoState {
  /** In stock (used up each month in proportion to the population) */
  stock: number;
  /** Price multiplier the town pays */
  price: number;
  /** This month so far / last month: received */
  mGot: number;
  lastGot: number;
}

/** The final demand of a town (only towns that have received cargo have one; only cargo it has received has an entry) */
export interface TownDemand {
  /** Town id */
  id: number;
  by: Partial<Record<TownCargo, TownCargoState>>;
  /** Received per day over the last 30 finished days and today, per cargo (newest last: today so far). Moved on a day by Industries.daily */
  got30: Record<TownCargo, number[]>;
}

type SavedIndustry = Industry & { sites?: [number, number][]; gen?: number; life?: number };

export interface IndustrySave {
  v: 2;
  /** Older saves may include a mine's relocation sites, generation, and remaining yield. */
  list: SavedIndustry[];
  towns: TownDemand[];
  /** Regions whose industries have been placed (region key = ry * n + rx) */
  regions: number[];
  /** Regions whose v3 kinds (food and wood chains) have been placed (absent in saves from before them) */
  regions3?: number[];
  /** The month index the monthly update last ran for */
  month: number;
}

/** The save of v2.x (iron chain only: a town holds goods only) */
export interface IndustrySaveV1 {
  v: 1;
  list: SavedIndustry[];
  towns: ({ id: number } & TownCargoState)[];
  regions: number[];
  month: number;
}

/** What the screen gets for one industry */
export interface IndustryView {
  id: number;
  kind: IndustryKind;
  x: number;
  y: number;
  /** Working rate in percent */
  rate: number;
  /** Price multiplier (x100) for what it buys (secondary), 100 for a primary */
  price: number;
  /** Input in stock (secondary) */
  stock: number;
  /** Produced last month, and the percent of it carried away */
  prod: number;
  share: number;
  /** A processor is standing still for lack of input. */
  idle: boolean;
  /** A legacy site kept in place because no nearby footprint was free. */
  unreserved?: true;
}
