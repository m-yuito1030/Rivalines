/**
 * Events of one company, sent to it in `frame.ev` while it is connected, or kept in `Company.notices` while it is not
 * (docs/design/v3/00-interfaces.md 1.5 and 3, I-crossing-passengers.md 4.4). Each bundle adds its own kinds to `CompanyEvent`.
 * Not the same as the other two events.ts: `sim/world/events.ts` is the calendar (weather, festivals), `sim/events.ts` is `sim.bus`
 */

/** Why a vehicle waited (I-crossing-passengers.md 5.5) */
export type DelayReason = 'crossing' | 'jam' | 'signal' | 'accident' | 'breakdown';

export type CompanyEvent =
  | {
      kind: 'crossingAccident';
      tick: number;
      crossing: { x: number; y: number };
      /** Which side this company was on */
      role: 'train' | 'bus';
      /** The other company, and its name at the time (readable even after it is gone) */
      counterpartId: number;
      counterpartName: string;
      /** This company's routes involved */
      routeIds: number[];
      /** Buses, passengers and freight (tons) lost. 0 on the train's side */
      lostBuses: number;
      lostPassengers: number;
      lostFreight: number;
      /** How long the train stops (ticks) */
      haltTicks: number;
    }
  | {
      kind: 'bigDelay';
      tick: number;
      routeId: number;
      /** The stop where the delay passed 30 minutes */
      stopId: number;
      /** Game minutes */
      lateMin: number;
      /** The reason of the longest wait on that leg, or null when it is not known */
      mainReason: DelayReason | null;
    }
  | {
      /** Bundle E (R-35): a major repair is due. The shape is E-staff-money.md 8 */
      kind: 'majorRepairDue';
      tick: number;
      target: { kind: 'stop' | 'depot' | 'facility' | 'vehicle'; id: number };
      /** The day it is due (the same as `RepairDue.due`) */
      due: number;
      cost: number;
    };

/** What bundle I adds to `frame`: the company's events since the last frame (never sent to watchers) */
export interface FrameEvents {
  ev?: CompanyEvent[];
}
