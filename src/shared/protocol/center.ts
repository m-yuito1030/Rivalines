import type { CenterShape } from '../world/vehicleCenter';

/** Build a vehicle center with its entrance at (x,y). under: in the subway, at depth z. shape.left: the tracks spread to the left */
export type BuildCenterCmd = { t: 'buildCenter'; x: number; y: number; shape: CenterShape; under?: boolean; z?: number };
