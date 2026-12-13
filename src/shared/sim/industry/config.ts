/**
 * Industry (phase 1: the iron chain). Every number to tune is here, like government.ts.
 * Units: cargo is counted in "units" (one unit = one ton, roughly). Money is yen.
 */
export type CargoKey = 'ore' | 'steel' | 'goods';
export const CARGO_KEYS: readonly CargoKey[] = ['ore', 'steel', 'goods'];

export type IndustryKind = 'mine' | 'mill' | 'factory';

export interface IndustrySpec {
  /** Japanese name (shown through tr()) */
  name: string;
  /** The cargo it takes in (none for a primary industry) and the cargo it gives out */
  input?: CargoKey;
  output: CargoKey;
  /** Output per production step at a working rate of 1 (primary), or the most it can process per step (secondary) */
  base: number;
  /** Secondary: units of output per unit of input */
  yield: number;
}

export const INDUSTRY_SPECS: Record<IndustryKind, IndustrySpec> = {
  mine: { name: '鉄鉱山', output: 'ore', base: 20, yield: 1 },
  mill: { name: '製鋼所', input: 'ore', output: 'steel', base: 24, yield: 1 },
  factory: { name: '工場', input: 'steel', output: 'goods', base: 24, yield: 1 },
};

export const CARGO_NAMES: Record<CargoKey, string> = { ore: '鉄鉱石', steel: '鋼材', goods: '商品' };

/** Production runs every this many ticks (600 ticks = 1 real minute at x1, about 48 in-game minutes) */
export const IND_EVERY = 600;
export const STEPS_PER_DAY = (30 * 60 * 10) / IND_EVERY;

/** Working rate (稼働率): where it starts, its floor, and how far it moves toward its target each month (0..1) */
export const RATE_START = 0.6;
export const RATE_MIN = 0.1;
export const RATE_SPEED = 0.5;

/** Price multiplier of what an industry (or town) buys: its range and the step per month */
export const PRICE_MIN = 0.5;
export const PRICE_MAX = 2;
export const PRICE_STEP = 0.1;
/** Stock (in days of processing / consumption) above which the price falls, and below which it rises */
export const STOCK_HIGH_DAYS = 3;
export const STOCK_LOW_DAYS = 0.5;
/** Most input a processor keeps (days of processing). Deliveries beyond it are still paid, but thrown away */
export const STOCK_MAX_DAYS = 20;

/** Towns: goods taken per resident per month, the least population that takes goods, and growth credit per unit delivered */
export const GOODS_PER_POP_MONTH = 0.6;
export const GOODS_MIN_POP = 300;
export const GOODS_GROWTH = 0.5;

/** Fares for cargo are in network/fares.ts (CARGO_FARE), next to the passenger fares */

/** Cargo waiting at one stop, per cargo type (beyond it, new cargo is lost) */
export const CARGO_WAIT_CAP = 2000;

/** Placement per 1024x1024 region: how many of each, and the distances (tiles) */
export const PER_REGION: Record<IndustryKind, number> = { mine: 2, mill: 1, factory: 1 };
/** Region size (same as the town regions) */
export const IND_REGION = 1024;
/** Keep this far from any town centre (mine, mill) */
export const AWAY_FROM_TOWN = 28;
/** A mill is placed within this distance of a mine */
export const MILL_NEAR_MINE = 160;
/** A factory is placed this far from a town (between the two) */
export const FACTORY_TOWN_MIN = 22;
export const FACTORY_TOWN_MAX = 70;
/** Industries keep at least this far apart */
export const IND_SPACING = 24;
/** Footprint drawn on the map and used for catchment (tiles, square) */
export const IND_SIZE = 3;

/** Primary industries run out and move: lifetime per site (months) and the months of decline at its end */
export const LIFE_MIN_MONTHS = 36;
export const LIFE_MAX_MONTHS = 84;
export const DECLINE_MONTHS = 12;
/** Number of alternative sites kept for a primary industry (it moves through them in turn) */
export const SITES_PER_PRIMARY = 3;
