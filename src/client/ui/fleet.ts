import type { Route, Transit } from '../../shared/sim/network/transit';

/** Vehicles of a route, on the line and in the depot. The client only has the vehicles in view, so the server's count comes first */
export function fleetOf(t: Transit, r: Route): number {
  return (r.outN ?? t.vehicles.filter((v) => v.routeId === r.id).length) + (r.restN ?? 0);
}
