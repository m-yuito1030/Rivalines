import type { CargoKey, IndustryKind } from './config';

/** One industry. Its position is the top-left tile of an IND_SIZE x IND_SIZE square */
export interface Industry {
  /** Stable id: decided by the region and the order of placement, so it does not depend on which regions were discovered first */
  id: number;
  kind: IndustryKind;
  x: number;
  y: number;
  /** Primary: the sites it moves through (it is at sites[gen % sites.length]) and its current generation */
  sites?: [number, number][];
  gen?: number;
  /** Primary: production multiplier from running out (1 = full, 0 = exhausted). Recomputed each month from the seed and the month */
  life?: number;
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

/** The final demand of a town (only towns that have received goods have one) */
export interface TownDemand {
  /** Town id */
  id: number;
  /** Goods in stock (consumed each month in proportion to the population) */
  stock: number;
  /** Price multiplier the town pays for goods */
  price: number;
  /** This month so far / last month: goods received */
  mGot: number;
  lastGot: number;
}

export interface IndustrySave {
  v: 1;
  list: Industry[];
  towns: TownDemand[];
  /** Regions whose industries have been placed (region key = ry * n + rx) */
  regions: number[];
  /** The month index the monthly update last ran for */
  month: number;
}

/** A lot of cargo aboard a vehicle: cargo type, units, and the stop it was loaded at (for the distance fare) */
export type FreightLot = [CargoKey, number, number];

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
  /** Secondary: standing still for lack of input. Primary: exhausted */
  idle: boolean;
  /** Primary: production left (percent) as it runs out */
  life?: number;
}
