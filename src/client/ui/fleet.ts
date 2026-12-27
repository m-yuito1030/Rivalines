import type { Route, Transit } from '../../shared/sim/network/transit';

/** Vehicles of a route, on the line and in the depot. The client only has the vehicles in view, so the server's count comes first */
export function fleetOf(t: Transit, r: Route): number {
  return (r.outN ?? t.vehicles.filter((v) => v.routeId === r.id).length) + (r.restN ?? 0);
}

/** How full a route's vehicles are, in percent (null = none on the line). The server's number covers the ones out of view */
export function loadOf(t: Transit, r: Route): number | null {
  if (r.loadPct !== undefined) return r.loadPct < 0 ? null : r.loadPct;
  const vs = t.vehicles.filter((v) => v.routeId === r.id);
  const cap = vs.reduce((s, v) => s + v.cap, 0);
  return cap ? Math.round((vs.reduce((s, v) => s + v.load, 0) / cap) * 100) : null;
}
