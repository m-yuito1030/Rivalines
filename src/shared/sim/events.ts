import type { CargoKey } from './industry/config';

/**
 * Events passed between the parts of the simulation (docs/design/v3/00-interfaces.md 1.1 and 5.1).
 * Synchronous and typed. A receiver only adds the value to its own records and does the real work at its own step of the day close.
 * Receivers must not use random numbers. Nothing here is saved.
 * To add an event, first add a line to 00-interfaces.md 5.1, then add it here.
 */
export interface SimEvents {
  /** G (inside cargoUnload) -> H (to.kind === 'town'), J (goals 6, 7, 10) */
  cargoDelivered: { companyId: number; cargo: CargoKey; units: number; to: { kind: 'industry' | 'town'; id: number }; tick: number };
  /** G (an invested construction finished) -> J (goal 14) */
  investStage: { industryId: number; companyId: number; stage: number; maxStage: number; day: number };
  /** H -> J (goals 8, 12, 16) */
  townTierUp: { townId: number; from: number; to: number; day: number };
  /** H (only when a town's everServed turns from false to true; once per town) -> J (rural subsidy) */
  townFirstService: { townId: number; companyId: number; day: number };
  /** H -> J (goal 11) */
  redevelopmentDone: { townId: number; districtId: number; companyId: number; day: number };
  /** J -> J (goal 13), H (town growth) */
  landmarkDone: { structureId: number; companyId: number; type: string; day: number };
  /** The map (map.onCrossing, wired by Simulation) -> I (the crossing list) */
  crossingAdded: { x: number; y: number };
  /** I -> I (delay records and the notice of a large delay) */
  crossingAccident: { crossing: { x: number; y: number }; trainCompanyId: number; busCompanyId: number; routeIds: number[]; lostPassengers: number; tick: number };
  /** E -> E (visitor sales), J */
  facilityTraded: { facilityId: number; from: number; to: number; tick: number };
  /** F (removal for a vehicle center) -> H (population lost to the removal) */
  buildingDemolished: { townId: number; x: number; y: number; pop: number; cause: 'center' };
}

export type SimEventName = keyof SimEvents;
export type SimEventHandler<K extends SimEventName> = (payload: SimEvents[K]) => void;

/** The event bus of one simulation. Handlers run in the order they were registered */
export class SimBus {
  private readonly handlers = new Map<SimEventName, SimEventHandler<never>[]>();

  on<K extends SimEventName>(name: K, fn: SimEventHandler<K>): void {
    const list = this.handlers.get(name);
    if (list) list.push(fn as SimEventHandler<never>);
    else this.handlers.set(name, [fn as SimEventHandler<never>]);
  }

  emit<K extends SimEventName>(name: K, payload: SimEvents[K]): void {
    const list = this.handlers.get(name);
    if (!list) return;
    for (const fn of list) (fn as SimEventHandler<K>)(payload);
  }
}

/** A bus that does nothing (for parts made without a simulation, e.g. in unit tests) */
class NullBus extends SimBus {
  override on(): void {}
  override emit(): void {}
}
export const NULL_BUS: SimBus = new NullBus();
