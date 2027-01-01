import { isHoliday, weatherOf } from '../world/events';
import { OFFICE_HOLIDAY, OFFICE_WEEKDAY, RESIDENT_HOLIDAY, RESIDENT_WEEKDAY, WEATHER_PAX } from './types';
import type { Stop } from './types';

/** A multiplier another part of the game puts on a stop's passengers (e.g. a landmark project). hour is 0..23 */
export type StopMulFn = (stopId: number, hour: number, holiday: boolean) => number;

/** What a stop's catchment is made of. Recounted by refreshCatchment; not saved (it is rebuilt within 100 ticks after loading) */
interface StopMix {
  /** Population of the office buildings in the catchment (part of s.pop) */
  opop: number;
  /** Share of offices in the catchment population (0..1) */
  office: number;
  /** The stop is in the centre of a city or larger (within a third of the town's radius) */
  centre: boolean;
}

/** The time multipliers of one hour of one day (weather included) */
interface HourMul {
  key: number;
  holiday: boolean;
  res: number;
  off: number;
}

/**
 * Per-stop figures kept apart from Stop, so the stop list sent to everyone (structSync) does not grow.
 * This PR holds the home/office split and the passenger multipliers; later PRs add the boarding records and the share between companies.
 */
export class StopStats {
  private mix = new Map<number, StopMix>();
  private muls = new Map<string, StopMulFn>();
  private extra = new Map<number, number>();
  private extraVer = -1;
  private hour: HourMul = { key: -1, holiday: false, res: 1, off: 1 };

  constructor(private readonly stop: (id: number) => Stop | undefined) {}

  /** Record the home/office split of a stop's catchment (called from refreshCatchment) */
  setMix(stopId: number, pop: number, opop: number, centre: boolean): void {
    this.mix.set(stopId, { opop, office: pop > 0 ? opop / pop : 0, centre });
  }

  drop(stopId: number): void {
    this.mix.delete(stopId);
  }

  /** Office population in a stop's catchment (0 until the catchment is first counted) */
  opop(stopId: number): number {
    return this.mix.get(stopId)?.opop ?? 0;
  }

  /** Share of offices in a stop's catchment (0..1) */
  officeShare(stopId: number): number {
    return this.mix.get(stopId)?.office ?? 0;
  }

  /** Share of homes in a stop's catchment (0..1; 0 when nobody lives nearby) */
  residentShare(stopId: number): number {
    const s = this.stop(stopId);
    if (!s || s.pop <= 0) return 0;
    return 1 - this.officeShare(stopId);
  }

  isCentre(stopId: number): boolean {
    return this.mix.get(stopId)?.centre ?? false;
  }

  /**
   * The multipliers on homes and offices for one hour of one day: the weekday or holiday table times the weather.
   * Worked out once on the first call of each hour, not for each stop.
   */
  hourMul(seed: number, day: number, hour: number): HourMul {
    const key = day * 24 + hour;
    if (this.hour.key !== key) {
      const holiday = isHoliday(day);
      const w = WEATHER_PAX[weatherOf(seed, day)];
      this.hour = {
        key,
        holiday,
        res: (holiday ? RESIDENT_HOLIDAY : RESIDENT_WEEKDAY)[hour] * w,
        off: (holiday ? OFFICE_HOLIDAY : OFFICE_WEEKDAY)[hour] * w,
      };
    }
    return this.hour;
  }

  /**
   * Add a multiplier on stops' passengers. A second call with the same source replaces the first.
   * The result is kept per stop and hour until transit.version changes. When a multiplier changes, register it again under the same source.
   */
  registerStopMul(source: string, fn: StopMulFn): void {
    this.muls.set(source, fn);
    this.extraVer = -1;
  }

  /** The product of the multipliers added with registerStopMul (1 when there are none) */
  extraMul(stopId: number, hour: number, holiday: boolean, version: number): number {
    if (this.muls.size === 0) return 1;
    if (this.extraVer !== version) {
      this.extra.clear();
      this.extraVer = version;
    }
    const key = stopId * 48 + hour * 2 + (holiday ? 1 : 0);
    let m = this.extra.get(key);
    if (m === undefined) {
      m = 1;
      for (const fn of this.muls.values()) m *= fn(stopId, hour, holiday);
      this.extra.set(key, m);
    }
    return m;
  }

  /**
   * A stop's passenger multiplier for an hour (weather not included): the mix of the home and office tables by the catchment's split,
   * times the multipliers added with registerStopMul. 1 is the old even spread.
   */
  stopDemandMul(stopId: number, hour: number, holiday: boolean, version: number): number {
    const off = this.officeShare(stopId);
    const res = (holiday ? RESIDENT_HOLIDAY : RESIDENT_WEEKDAY)[hour] * (1 - off) + (holiday ? OFFICE_HOLIDAY : OFFICE_WEEKDAY)[hour] * off;
    return res * this.extraMul(stopId, hour, holiday, version);
  }

  /** How strongly passengers choose a stop as their destination in a time band, on top of its population (R-38; provisional) */
  destMul(stopId: number, band: number): number {
    if (band === 0) return (1 + 1.5 * this.officeShare(stopId)) * (this.isCentre(stopId) ? 1.3 : 1);
    if (band === 2) return 1 + 1.5 * this.residentShare(stopId);
    return 1;
  }
}
