import { hash01 } from '../world/events';
import {
  GOODS_PER_POP_MONTH,
  INDUSTRY_SPECS,
  MINE_OUTPUT_VARIATION,
  PRICE_MAX,
  PRICE_MIN,
  PRICE_STEP,
  RATE_MIN,
  RATE_SPEED,
  STEPS_PER_DAY,
  STOCK_HIGH_DAYS,
  STOCK_LOW_DAYS,
  STOCK_MAX_DAYS,
} from './config';
import type { Industry, TownCargoState } from './types';

/** Pure rules of production, working rate, and prices. No state of their own */

/** Month index: 0 = April 2026 (the month the world starts) */
export const monthIndex = (year: number, month: number): number => (year - 2026) * 12 + (month - 4);

/** A mine's monthly output multiplier, repeatable from the world seed, mine id, and month. */
export function mineOutputMultiplier(seed: number, id: number, month: number): number {
  return 1 + (2 * hash01(seed, id, month) - 1) * MINE_OUTPUT_VARIATION;
}

/** Units a processor can handle per production step at its current working rate */
export const processCapacity = (ind: Industry): number => INDUSTRY_SPECS[ind.kind].base * Math.max(RATE_MIN, ind.rate);

/** Most input a processor keeps in stock */
export const stockMax = (ind: Industry): number => INDUSTRY_SPECS[ind.kind].base * STEPS_PER_DAY * STOCK_MAX_DAYS;

/**
 * One production step. Returns the whole units of output made (the fraction is carried in ind.frac).
 * Primary: base x working rate x monthly output multiplier. Secondary: only what its input stock allows (none in stock = it stands still).
 */
export function produce(ind: Industry, outputMultiplier = 1): number {
  const spec = INDUSTRY_SPECS[ind.kind];
  let made: number;
  if (!spec.inputs) {
    made = spec.base * ind.rate * outputMultiplier;
  } else {
    const used = Math.min(ind.stock, processCapacity(ind));
    ind.idle = used <= 0;
    ind.stock -= used;
    made = used * spec.yield;
  }
  const total = made + ind.frac;
  const whole = Math.floor(total);
  ind.frac = total - whole;
  ind.mProd += whole;
  return whole;
}

/** Input arrives at a processor. The stock is capped (the rest is thrown away). Returns the units kept */
export function receive(ind: Industry, units: number): number {
  const kept = Math.max(0, Math.min(units, stockMax(ind) - ind.stock));
  ind.stock += kept;
  ind.mGot += units;
  return kept;
}

/** Monthly: the working rate moves toward the share of the month's output that was carried away */
export function updateRate(ind: Industry): void {
  const share = ind.mProd > 0 ? Math.min(1, ind.mShip / ind.mProd) : 0;
  ind.lastShare = share;
  ind.lastProd = ind.mProd;
  const next = ind.rate + (share - ind.rate) * RATE_SPEED;
  ind.rate = Math.max(RATE_MIN, Math.min(1, next));
  ind.mProd = 0;
  ind.mShip = 0;
  ind.mGot = 0;
}

/** Move a price multiplier one step: up when short, down when there is too much, kept within PRICE_MIN..PRICE_MAX */
export function stepPrice(price: number, stockDays: number): number {
  let p = price;
  if (stockDays > STOCK_HIGH_DAYS) p *= 1 - PRICE_STEP;
  else if (stockDays < STOCK_LOW_DAYS) p *= 1 + PRICE_STEP;
  return Math.round(Math.max(PRICE_MIN, Math.min(PRICE_MAX, p)) * 1000) / 1000;
}

/** Monthly: a processor's price follows its input stock (measured in days of processing at full rate) */
export function updateProcessorPrice(ind: Industry): void {
  if (!INDUSTRY_SPECS[ind.kind].inputs) return;
  const perDay = INDUSTRY_SPECS[ind.kind].base * STEPS_PER_DAY;
  ind.price = stepPrice(ind.price, ind.stock / perDay);
}

/** Goods (and each other town cargo) a town takes in a month */
export const townDemandOf = (pop: number): number => Math.max(1, pop * GOODS_PER_POP_MONTH);

/** Monthly: a town uses up one cargo type, and its price follows what is left (in days of its use) */
export function updateTown(d: TownCargoState, pop: number): void {
  const monthly = townDemandOf(pop);
  d.stock = Math.max(0, d.stock - monthly);
  d.price = stepPrice(d.price, d.stock / (monthly / 30));
  d.lastGot = d.mGot;
  d.mGot = 0;
}
