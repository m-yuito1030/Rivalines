/** The character of a part of a town: a housing complex (rows of the same big apartment blocks), an office district, or a shopping street */
export type DistrictKind = 'danchi' | 'office' | 'shop';

/** A rectangle of a town (tiles, both ends included) with its own character. Old buildings inside are rebuilt to fit it (redevelopment) */
export interface District {
  id: number;
  kind: DistrictKind;
  name: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** planned: nothing built yet / building: under redevelopment / done: finished */
  state: 'planned' | 'building' | 'done';
  /** Buildings put up under this district's rules so far (the district is finished when it reaches the kind's target) */
  placed: number;
}

export interface Town {
  id: number; // 1-based (stored in map.owner)
  name: string;
  x: number; // centre tile
  y: number;
  pop: number;
  houses: number;
  /** Road tiles this town laid (index = y*size+x). For random picks when growing */
  roads: number[];
  nextGrowth: number; // the simulation tick of the next growth
  /** Recent transport results (boardings and alightings, decaying daily). Speeds up growth */
  pax: number;
  /** Town tier (0 village, 1 town, 2 city, 3 metropolis, 4 capital). Decided at birth; it grows only within that tier's population range. Absent in old saves, where it is decided from population */
  tier?: number;
  /** Districts with their own character (absent in old saves: they are planned when the town next grows) */
  districts?: District[];
  /** How many population milestones the town has passed (for the news) */
  milestone?: number;
  /** The current population multiplier per building (R-09). Absent: TIERS[tier].mul */
  mul?: number;
  /** The 30 days after a tier rise, while the multiplier (and later the extent) moves to the new tier's values */
  rise?: { day: number; fromMul: number; fromRadius: number; /** How far the rise has gone (0..1), moved each day close; the extent widens with it */ p?: number };
  /** The lowest population a decline may take the town to (set on a tier rise: min(TIERS[new].min, pop that day)) */
  floor?: number;
  /** The last 30 days (R-10, R-11): riders and cargo units per day, oldest first, at most 30 each. Not sent to the screen */
  log?: { pax: number[]; cargo: number[] };
  /** Today's riders (boardings and alightings) and cargo units delivered. Moved to log and reset at the day close. Not sent to the screen */
  dayPax?: number;
  dayCargo?: number;
  /** The companies that carried riders here today (ids, in the order first seen). Moved into lastServed at the day close. Not sent to the screen */
  dayBy?: number[];
  /** Each company's last day (day number) of carrying riders here (for servedBy). Not sent to the screen */
  lastServed?: Record<number, number>;
  /** Whether any rider was ever carried here. Absent in old saves: decided from pax on loading */
  everServed?: boolean;
  /**
   * The decline (R-11). streak: days in a row without enough service. budget: people the decline may still take away.
   * noticed: whether the start of the decline was told (the news is H4's). on: declining, decided at the day close (see isDeclining). Not sent to the screen
   */
  decline?: { streak: number; budget: number; noticed: boolean; on?: boolean };
  /** People lost to a company's demolition (cause 'center') not yet made up by new buildings. Left out of the decline's floor check. Not sent to the screen */
  razed?: number;
}

/** Population per building level (1..3) (the baseline for villages and towns; bigger cities have more people per building = taller buildings: popMul) */
export const POP_PER_LEVEL = [0, 6, 16, 36] as const;

/**
 * Town tiers. min is the population at birth, max (exclusive) is the upper limit of growth at that tier.
 * weight is the share born (sums to 1), mul is the population multiplier per building, radius is the town's extent (tiles), roads is the cap on road tiles.
 * Town design: maxLevel is the maximum building height (1=S 2=M 3=L), l1/l2 are cumulative shares of low and mid rise (the rest is high rise), office is how many office buildings (more toward the centre). Villages have only low houses; high-rises and office districts start at cities.
 */
export const TIERS = [
  { name: '村', min: 100, max: 1000, weight: 0.6, mul: 1, radius: 10, roads: 4000, maxLevel: 1, l1: 1, l2: 1, office: 0 },
  { name: '街', min: 1000, max: 10000, weight: 0.265, mul: 1, radius: 22, roads: 4000, maxLevel: 2, l1: 0.72, l2: 1, office: 0.25 },
  { name: '都市', min: 10000, max: 100000, weight: 0.1, mul: 2, radius: 45, roads: 9000, maxLevel: 3, l1: 0.4, l2: 0.75, office: 0.7 },
  { name: '特大都市', min: 100000, max: 300000, weight: 0.03, mul: 5, radius: 70, roads: 16000, maxLevel: 3, l1: 0.2, l2: 0.5, office: 0.85 },
  { name: '首都', min: 300000, max: 500000, weight: 0.005, mul: 8, radius: 90, roads: 24000, maxLevel: 3, l1: 0.1, l2: 0.35, office: 0.95 },
] as const;

export const tierOfPop = (pop: number): number => {
  let t = 0;
  for (let i = 1; i < TIERS.length; i++) if (pop >= TIERS[i].min) t = i;
  return t;
};
export const townTier = (t: Pick<Town, 'pop' | 'tier'>): number => t.tier ?? tierOfPop(t.pop);
/** Multiplier on population per building (by town tier) */
export const popMul = (t: Pick<Town, 'pop' | 'tier' | 'mul'> | undefined): number => (t ? (t.mul ?? TIERS[townTier(t)].mul) : 1);
/** The town's extent in tiles. During a rise it widens from the old tier's extent to the new one's at the same pace as the multiplier */
export const townRadius = (t: Pick<Town, 'pop' | 'tier' | 'rise'>): number => {
  const R = TIERS[townTier(t)].radius;
  const r = t.rise;
  return r ? r.fromRadius + (R - r.fromRadius) * (r.p ?? 0) : R;
};
/** How many days of records a town keeps (R-10) */
export const LOG_DAYS = 30;
/** No road or building of a town goes within this many tiles of another town's centre (provisional) */
export const TOWN_CENTRE_GAP = 10;
/** Riders per day (the 30-day average) a town of each tier needs to rise one tier (provisional; index = the current tier) */
export const PAX_NEED = [40, 200, 1000, 4000] as const;
/** Cargo units over 30 days a town of each tier needs to rise one tier (provisional; none from village to town) */
export const CARGO_NEED = [0, 100, 600, 2400] as const;
/** A town is a candidate to rise once its population reaches this share of its tier's upper limit (provisional) */
export const RISE_POP_SHARE = 0.95;

/** The town as the screen gets it: without the road list, the day-by-day records and the decline's counts, plus whether it is declining */
export function townForClient(t: Town, declining: boolean): Omit<Town, 'log' | 'dayPax' | 'dayCargo' | 'dayBy' | 'lastServed' | 'decline' | 'razed'> & { declining: boolean } {
  const { log: _log, dayPax: _dp, dayCargo: _dc, dayBy: _db, lastServed: _ls, decline: _de, razed: _rz, ...rest } = t;
  return { ...rest, roads: [], declining };
}
/** Riders and cargo units a day that count as a served day for a town of each tier (R-11; provisional; index = tier) */
export const SERVED_MIN = [2, 10, 50, 200, 500] as const;
/** Days in a row without service after which a town declines (R-11; provisional). Food stretches it by up to DECLINE_FOOD_STRETCH */
export const DECLINE_DAYS = 30;
export const DECLINE_FOOD_STRETCH = 0.5;
/** Share of the population a declining town may lose a day (R-11; provisional). Halved while food reaches it */
export const DECLINE_SHARE = 0.01;
export const DECLINE_FOOD_SHARE_MUL = 0.5;
/** Tiles by the roads looked at for a building to pull down each day (R-11; provisional) */
export const DECLINE_PICKS = 40;
/** A company whose last login is at most this many real days ago is protected (00-interfaces 8) */
export const PROTECT_DAYS = 14;
/** Extra growth speed at full food supply (H-towns.md 12; provisional) */
export const FOOD_GROWTH = 0.5;
/** Days over which the multiplier (and extent) moves to the new tier's values after a rise */
export const RISE_DAYS = 30;
