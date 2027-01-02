/**
 * Industry (the iron chain, and from v3 the food and wood chains). Every number to tune is here, like government.ts.
 * Units: cargo is counted in "units" (one unit = one ton, roughly). Money is yen.
 * The chains themselves (which cargo follows which) are in chains.ts.
 */
export type CargoKey = 'ore' | 'steel' | 'goods' | 'crop' | 'fish' | 'food' | 'log' | 'lumber';
/** Every cargo type. The iron chain comes first (the order cargo is loaded in) */
export const CARGO_KEYS: readonly CargoKey[] = ['ore', 'steel', 'goods', 'crop', 'fish', 'food', 'log', 'lumber'];

/** Cargo a town takes (final demand) */
export type TownCargo = 'goods' | 'food' | 'lumber';
export const TOWN_CARGO: readonly TownCargo[] = ['goods', 'food', 'lumber'];
export const isTownCargo = (k: CargoKey): k is TownCargo => (TOWN_CARGO as readonly CargoKey[]).includes(k);

export type IndustryKind = 'mine' | 'mill' | 'factory' | 'farm' | 'port' | 'foodplant' | 'forest' | 'sawmill';

export interface IndustrySpec {
  /** Japanese name (shown through tr()) */
  name: string;
  /** The cargo it takes in (none for a primary industry; any one of them is enough) and the cargo it gives out */
  inputs?: CargoKey[];
  output: CargoKey;
  /** Output per production step at a working rate of 1 (primary), or the most it can process per step (secondary) */
  base: number;
  /** Secondary: units of output per unit of input */
  yield: number;
}

export const INDUSTRY_SPECS: Record<IndustryKind, IndustrySpec> = {
  mine: { name: '鉄鉱山', output: 'ore', base: 20, yield: 1 },
  mill: { name: '製鋼所', inputs: ['ore'], output: 'steel', base: 24, yield: 1 },
  factory: { name: '工場', inputs: ['steel'], output: 'goods', base: 24, yield: 1 },
  // v3: the food and wood chains
  farm: { name: '農場', output: 'crop', base: 20, yield: 1 },
  port: { name: '漁港', output: 'fish', base: 20, yield: 1 },
  foodplant: { name: '食品工場', inputs: ['crop', 'fish'], output: 'food', base: 24, yield: 1 },
  forest: { name: '森林', output: 'log', base: 20, yield: 1 },
  sawmill: { name: '製材工場', inputs: ['log'], output: 'lumber', base: 24, yield: 1 },
};

/** Cargo names (shown through tr()) */
export const CARGO_NAMES: Record<CargoKey, string> = { ore: '鉄鉱石', steel: '鋼材', goods: '商品', crop: '農産物', fish: '水産物', food: '食品', log: '原木', lumber: '木材' };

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
/** Days of deliveries a town's supply is measured over (townSupply), and the lumber a town uses for one extra house (consumeWood. Provisional) */
export const SUPPLY_DAYS = 30;
export const WOOD_PER_HOUSE = 5;

/** Fares for cargo are in network/fares.ts (CARGO_FARE), next to the passenger fares */

/** Cargo waiting at one stop, per cargo type (beyond it, new cargo is lost) */
export const CARGO_WAIT_CAP = 2000;

/** Placement per 1024x1024 region: how many of each, and the distances (tiles) */
export const PER_REGION: Record<IndustryKind, number> = { mine: 2, mill: 1, factory: 1, farm: 2, port: 1, foodplant: 1, forest: 2, sawmill: 1 };
/**
 * The id slot of the first of each v3 kind in a region (id = region key * 16 + slot). Fixed whether or not it could be placed,
 * so an id never depends on what else was placed. The iron chain keeps 1..4 (in the order placed)
 */
export const FIRST_SLOT: Partial<Record<IndustryKind, number>> = { farm: 5, port: 7, foodplant: 8, forest: 9, sawmill: 11 };
/** Region size (same as the town regions) */
export const IND_REGION = 1024;
/** Keep this far from any town centre (mine, mill, farm, food plant, forest, sawmill) */
export const AWAY_FROM_TOWN = 28;
/** A mill is placed within this distance of a mine */
export const MILL_NEAR_MINE = 160;
/** A factory is placed this far from a town (between the two) */
export const FACTORY_TOWN_MIN = 22;
export const FACTORY_TOWN_MAX = 70;
/** A food plant or a sawmill is placed about this far from the first farm or forest (and within MILL_NEAR_MINE) */
export const PLANT_DIST = 70;
/** A forest likes land this far above the sea (lower than the highest ground, where mines go) */
export const FOREST_ABOVE_SEA = 48;
/**
 * A fishing port: its whole site is land, and sea is within PORT_SEA_REACH tiles of it. A sea tile is at sea level before the rivers are dug,
 * with at least PORT_SEA_MIN such tiles within PORT_SEA_RADIUS (so a lake or a wide river does not count)
 */
export const PORT_SEA_REACH = 3;
export const PORT_SEA_RADIUS = 8;
export const PORT_SEA_MIN = 40;
/** Industries keep at least this far apart */
export const IND_SPACING = 24;
/** Footprint drawn on the map and used for catchment (tiles, square) */
export const IND_SIZE: Record<IndustryKind, number> = { mine: 2, mill: 4, factory: 3, farm: 3, port: 2, foodplant: 3, forest: 3, sawmill: 3 };
export const MAX_IND_SIZE = Math.max(...Object.values(IND_SIZE));

/** Month-to-month output variation around the base amount for a mine */
export const MINE_OUTPUT_VARIATION = 0.1;
