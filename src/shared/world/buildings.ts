/**
 * Format of the building byte: bits 0-1 = tier (1 = S, 2 = M, 3 = L (2x2). 0 is an attached tile of a 2x2 building)
 *                              bits 2-6 = kind (0..24)  bit 7 = office
 * Attached tile: 0x40 | (code << 2). The anchor is the frontmost tile (largest x,y) of the block. Code 1-3 = dx + 2*dy to the anchor of a 2x2 block;
 * code 5-12 = 4 + dx + 3*dy to the anchor of a 3x3 block (housing-complex blocks only).
 * Housing-complex blocks (danchi) are marked by the variant: DANCHI_S_VARIANT (a 1x1 block, level 2), DANCHI_VARIANT (2x2, level 3),
 * DANCHI_L_VARIANT (3x3, level 3). They have their own sprites (DANCHI_DESIGNS designs in each of three sizes, one design picked when drawn).
 */
export const SPRITE_VARIANTS = 25;
export const OFFICE_BIT = 128;
export const DANCHI_S_VARIANT = 29;
export const DANCHI_L_VARIANT = 30;
export const DANCHI_VARIANT = 31;
export const DANCHI_DESIGNS = 120;
export const buildingLevel = (b: number) => b & 3;
export const buildingVariant = (b: number) => ((b >> 2) & 31) % SPRITE_VARIANTS;
export const isOffice = (b: number) => (b & OFFICE_BIT) !== 0;
const rawVariant = (b: number) => (b >> 2) & 31;
/** Which size of housing-complex block a building is (null if it is not one). Only the anchor tile of a block has a level, so fillers are never one */
export const danchiSize = (b: number): 'S' | 'M' | 'L' | null => {
  if (isOffice(b) || (b & 3) === 0) return null;
  const v = rawVariant(b);
  return v === DANCHI_S_VARIANT && (b & 3) === 2 ? 'S' : v === DANCHI_VARIANT && (b & 3) === 3 ? 'M' : v === DANCHI_L_VARIANT && (b & 3) === 3 ? 'L' : null;
};
/** A block of a housing-complex district (any size) */
export const isDanchi = (b: number) => danchiSize(b) !== null;
/** How many tiles a building's side is (looking at its anchor tile): 1, 2 (a level-3 building), or 3 (a large housing-complex block) */
export const footprintOf = (b: number): 1 | 2 | 3 => (danchiSize(b) === 'L' ? 3 : (b & 3) === 3 ? 2 : 1);
/** The people a building holds, in units of POP_PER_LEVEL: a large (3x3) housing-complex block holds twice what a 2x2 block does */
export const popFactorOf = (b: number): number => (danchiSize(b) === 'L' ? 2 : 1);
export const makeBuilding = (level: number, variant: number, office: boolean) => level | (variant << 2) | (office ? OFFICE_BIT : 0);
export const fillerOf = (dxToAnchor: number, dyToAnchor: number) => 0x40 | ((dxToAnchor + 2 * dyToAnchor) << 2);
/** An attached tile of a 3x3 block */
export const fillerOf3 = (dxToAnchor: number, dyToAnchor: number) => 0x40 | ((4 + dxToAnchor + 3 * dyToAnchor) << 2);
export const fillerAnchorOffset = (b: number): [number, number] => {
  const code = (b >> 2) & 15;
  if (code >= 4) return [(code - 4) % 3, Math.floor((code - 4) / 3)];
  return [code & 1, code >> 1];
};
