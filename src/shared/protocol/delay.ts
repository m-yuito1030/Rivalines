/**
 * The route window asks for the delays of a route (I-crossing-passengers.md 5.5, R-40). Answered like a command:
 * `{ type: 'res', req, res: { ok: true, data: RouteDelayData } }`. Only the company's own routes; watchers are not answered
 */

/** The delays of one route */
export interface RouteDelayMsg {
  type: 'routeDelay';
  req: number;
  routeId: number;
}

/** One stop of the route: how late its vehicles were there (timetable routes only), and how long they waited per arrival for each reason */
export interface RouteDelayRow {
  order: number;
  stopId: number;
  /** Game minutes behind the timetable, or null when the route has no timetable there */
  lateMin: number | null;
  /** Game minutes per arrival, in the order of DelayReason: crossing, jam, signal, accident, breakdown */
  waitMin: number[];
}

/** `res.data` of the answer to routeDelay */
export interface RouteDelayData {
  routeId: number;
  rows: RouteDelayRow[];
}

/**
 * The map's delay display was switched on or off on this device (I-crossing-passengers.md 5.5). Kept per connection, never saved:
 * while on, this connection alone gets `dl` on the company's own vehicles. Sent again right after reconnecting when it is on
 */
export interface SetDelayOverlayMsg {
  type: 'setDelayOverlay';
  on: boolean;
}

/** Added to a vehicle in a frame (VehMsg / VehDelta) */
export interface VehDelayField {
  /** Game minutes the vehicle is late now. Only the company's own vehicles, only to a connection whose delay display is on */
  dl?: number;
}
