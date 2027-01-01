import type { CargoKey } from './config';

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
