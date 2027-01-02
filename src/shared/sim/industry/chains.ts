import { cargoFare } from '../network/fares';
import { GOODS_MIN_POP, IND_SIZE, INDUSTRY_SPECS, isTownCargo, STEPS_PER_DAY, type CargoKey } from './config';
import type { Industry } from './types';

export type ChainId = 'iron' | 'food' | 'wood';

/**
 * The cargo chains, from raw material to what a town takes. One step may have more than one raw material
 * (a food plant works on crops or fish). Goals that count "one chain" or "all three chains" read this table.
 */
export const CHAINS: { id: ChainId; steps: CargoKey[][] }[] = [
  { id: 'iron', steps: [['ore'], ['steel'], ['goods']] },
  { id: 'food', steps: [['crop', 'fish'], ['food']] },
  { id: 'wood', steps: [['log'], ['lumber']] },
];

/** One cargo an AI company could carry: from an industry that makes it to the nearest place that takes it (G-6) */
export interface FreightLeg {
  /** The industry the cargo comes from */
  from: number;
  cargo: CargoKey;
  /** A processor that takes the cargo, or a town (population GOODS_MIN_POP or more) for town cargo */
  to: { kind: 'industry' | 'town'; id: number };
  /** Tiles between the two (centre to centre) */
  dist: number;
  /** Output last month × the fare for one unit over `dist` ÷ `dist` (provisional). Halved when some company's freight route already stops at the industry */
  score: number;
}

/** What freightLegs reads: the industries around a rectangle (Industries.near), the towns to consider, and the industries a freight route already stops at */
export interface FreightSource {
  near(x0: number, y0: number, x1: number, y1: number): Industry[];
  towns: readonly { id: number; x: number; y: number; pop: number }[];
  served?: ReadonlySet<number>;
}

const centreOf = (i: Industry) => ({ x: i.x + (IND_SIZE[i.kind] - 1) / 2, y: i.y + (IND_SIZE[i.kind] - 1) / 2 });
/** A month of output at the current working rate, for an industry that has not finished a month yet */
const monthOutput = (i: Industry) => INDUSTRY_SPECS[i.kind].base * i.rate * STEPS_PER_DAY * 30;

/**
 * The cargo worth carrying near `origin` (read only; for the AI companies). Every producing industry within `maxDist` (a primary one,
 * or a processor with input in stock) is paired with the nearest place that takes its output, also within `maxDist` of it. Best score first.
 */
export function freightLegs(src: FreightSource, origin: { x: number; y: number }, maxDist: number): FreightLeg[] {
  const all = src.near(origin.x - 2 * maxDist, origin.y - 2 * maxDist, origin.x + 2 * maxDist, origin.y + 2 * maxDist);
  const out: FreightLeg[] = [];
  for (const ind of all) {
    const spec = INDUSTRY_SPECS[ind.kind];
    if (spec.inputs && ind.stock <= 0) continue;
    const c = centreOf(ind);
    if (Math.hypot(c.x - origin.x, c.y - origin.y) > maxDist) continue;
    const cargo = spec.output;
    let best: { to: FreightLeg['to']; dist: number } | null = null;
    const consider = (to: FreightLeg['to'], x: number, y: number) => {
      const d = Math.hypot(x - c.x, y - c.y);
      if (d > 0 && d <= maxDist && (!best || d < best.dist)) best = { to, dist: d };
    };
    if (isTownCargo(cargo)) {
      for (const t of src.towns) if (t.pop >= GOODS_MIN_POP) consider({ kind: 'town', id: t.id }, t.x, t.y);
    } else {
      for (const r of all) {
        if (!INDUSTRY_SPECS[r.kind].inputs?.includes(cargo)) continue;
        const rc = centreOf(r);
        consider({ kind: 'industry', id: r.id }, rc.x, rc.y);
      }
    }
    const b = best as { to: FreightLeg['to']; dist: number } | null;
    if (!b) continue;
    const prod = ind.lastProd > 0 ? ind.lastProd : monthOutput(ind);
    const score = ((prod * cargoFare(cargo, 1, b.dist, 1)) / b.dist) * (src.served?.has(ind.id) ? 0.5 : 1);
    out.push({ from: ind.id, cargo, to: b.to, dist: b.dist, score });
  }
  return out.sort((a, b) => b.score - a.score || a.from - b.from);
}
