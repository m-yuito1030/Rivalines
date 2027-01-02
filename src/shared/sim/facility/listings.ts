import { type Facility, removeFacility } from '../../world/facilities';
import type { GameMap } from '../../world/gameMap';
import { facilityValue } from '../economy/economy';

/**
 * Listed properties (real estate): facilities owned by no company. Facilities sold by players and private facilities built by towns become these.
 * Anyone can buy one at its valuation. If no buyer comes for LISTING_DAYS days, it is demolished and the land is cleared.
 */
export const LISTING_DAYS = 28;

/** Whether it is listed (a private facility with no owner. Excludes facilities owned by rival companies, public facilities, and the company's own / other players' facilities) */
export const isForSale = (f: Pick<Facility, 'owner' | 'ownerId'>): boolean => f.owner === 'city' && f.ownerId === undefined;

/** Whether anyone can buy it now. Since v3 a purchase takes effect at once (R-34), so this is the same as being listed */
export const isOpenForSale = isForSale;

/** Days left on the listing (decreases with time since the listing date; for a property with no date yet, the full term) */
export const listingLeft = (f: Pick<Facility, 'listedDay'>, day: number): number => (f.listedDay === undefined ? LISTING_DAYS : Math.max(0, LISTING_DAYS - (day - f.listedDay)));

/** Asking price (valuation) */
export const askingPrice = (f: Facility): number => facilityValue(f);

/** List of properties currently for sale */
export const listedFacilities = (map: Pick<GameMap, 'facilities'>): Facility[] => map.facilities.filter(isForSale);

/**
 * Day close (day = the running day number): set a listing date on newly listed properties (built by a town, or from an old save),
 * clear the date of properties no longer listed, and demolish properties past their deadline, clearing the land. Returns the demolished facilities
 */
export function processListings(map: GameMap, day: number): Facility[] {
  const removed: Facility[] = [];
  for (const f of [...map.facilities]) {
    if (!isForSale(f)) {
      if (f.listedDay !== undefined) f.listedDay = undefined;
      continue;
    }
    if (f.listedDay === undefined) {
      f.listedDay = day;
      map.facilityVer++;
    } else if (listingLeft(f, day) <= 0) {
      removeFacility(map, f);
      removed.push(f);
    }
  }
  return removed;
}

/** The company of a facility for `facilityTraded` (0 = no company: listed, a town's, or public) */
const holder = (f: Facility): number => ((f.owner ?? 'player') === 'player' ? (f.playerId ?? 0) : 0);

/**
 * R-34: a company buys a facility. It changes hands at once, so its visitor sales and costs are the buyer's from the next step.
 * `built`, `repairedAt` and `cond` stay with the facility. Returns the company it was bought from (0 = none)
 */
export function buyFacility(map: Pick<GameMap, 'facilityVer'>, f: Facility, buyer: number): number {
  const from = holder(f);
  f.owner = 'player';
  f.ownerId = undefined;
  f.playerId = buyer;
  f.listedDay = undefined;
  map.facilityVer++;
  return from;
}

/** R-34: a company sells its facility. It is listed at once (from `day`), so its sales and costs stop being the seller's from the next step */
export function listFacility(map: Pick<GameMap, 'facilityVer'>, f: Facility, day: number): void {
  f.owner = 'city';
  f.ownerId = undefined;
  f.playerId = undefined;
  f.listedDay = day;
  map.facilityVer++;
}

/**
 * A save from before v3 may hold trades that waited for the day close (`buyer`, `selling`): finish them when it is read.
 * A purchase by a company that no longer exists is dropped and the property stays listed. `companies` = the companies that exist
 */
export function settleOldTrades(map: Pick<GameMap, 'facilities' | 'facilityVer'>, day: number, companies: { has(id: number): boolean }): void {
  for (const f of map.facilities) {
    const old = f as Facility & { buyer?: number; selling?: boolean };
    const buyer = old.buyer;
    const selling = old.selling;
    if (buyer === undefined && selling === undefined) continue;
    delete old.buyer;
    delete old.selling;
    if (buyer !== undefined && companies.has(buyer) && isForSale(f)) buyFacility(map, f, buyer);
    else if (selling) listFacility(map, f, day);
    else map.facilityVer++;
  }
}
