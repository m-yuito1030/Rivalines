import type { Mode } from '../../data/models';
import type { CargoKey } from '../industry/config';

/** Fares: a base fare per boarding + a fare per tile travelled */
export const FARE: Record<Mode, { base: number; perTile: number }> = {
  road: { base: 60, perTile: 5 },
  rail: { base: 80, perTile: 8 },
  air: { base: 1500, perTile: 40 },
};

/** Per-route fare multiplier (1 = standard). A higher value raises income per person but reduces passenger generation at stops */
export const FARE_MUL_MIN = 0.5;
export const FARE_MUL_MAX = 2.5;
export const clampFareMul = (m: unknown): number => {
  const n = Number(m);
  if (!Number.isFinite(n)) return 1;
  return Math.round(Math.max(FARE_MUL_MIN, Math.min(FARE_MUL_MAX, n)) * 10) / 10;
};
export const fareMulOf = (r: { fareMul?: number } | undefined): number => (r?.fareMul === undefined ? 1 : clampFareMul(r.fareMul));
/** Demand multiplier for a fare multiplier: falls exponentially (1 at standard). Income (multiplier x demand) peaks near a multiplier of 1/0.9 */
export const FARE_ELASTICITY = 0.9;
export const fareDemand = (mul: number): number => Math.max(0.1, Math.min(1.8, Math.exp(-FARE_ELASTICITY * (mul - 1))));

/**
 * Cargo (industry): a fare per unit = (base + per tile x distance) x the price multiplier of whoever receives it (0.5..2, moved by supply and demand).
 * The whole fare is paid when the cargo is delivered to a stop that takes it.
 */
export const CARGO_FARE: Record<CargoKey, { base: number; perTile: number }> = {
  ore: { base: 20, perTile: 4 },
  steel: { base: 30, perTile: 6 },
  goods: { base: 40, perTile: 8 },
  // v3 (provisional): raw materials like iron ore, processed cargo like steel
  crop: { base: 20, perTile: 4 },
  fish: { base: 20, perTile: 4 },
  log: { base: 20, perTile: 4 },
  food: { base: 30, perTile: 6 },
  lumber: { base: 30, perTile: 6 },
};
export const cargoFare = (type: CargoKey, units: number, tiles: number, priceMul: number): number =>
  units * (CARGO_FARE[type].base + CARGO_FARE[type].perTile * Math.max(0, tiles)) * priceMul;

/** Maglev: the distance fare is 1.5 times for a short leg and up to 2.5 times for a long one (the faster it gets you far, the more it earns) */
export const LINEAR_FAR = 80;
export const linearFareMul = (tiles: number): number => 1.5 + Math.min(1, Math.max(0, tiles) / LINEAR_FAR);
