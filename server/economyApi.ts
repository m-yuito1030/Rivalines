import type { Simulation } from '../src/shared/sim/simulation';
import { assetValue } from '../src/shared/sim/economy/economy';

export { AIRPORT_PRICES, PRICES, facilityValue, vehiclePrice, yen } from '../src/shared/sim/economy/economy';

/** Asset value of a company (facilities, vehicles, depots) */
export const assetValueFor = (sim: Simulation, who: number) => assetValue(sim.map, sim.transit, who);
