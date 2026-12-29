import { SPAN_VIADUCT, viaductLevel } from '../../shared/world/spans';
import type { GameMap } from '../../shared/world/gameMap';

/** Tiles in front of a tile over which a viaduct deck reaches up to it on the screen (a deck is about two tiles high there) */
const IN_FRONT: [number, number][] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [2, 1],
  [1, 2],
];

/** The viaduct tiles (indexes) that stand in front of any of these tiles and higher than them, so that their deck hides what is on the tiles */
export function viaductsInFront(map: GameMap, tiles: [number, number][]): number[] {
  const out = new Set<number>();
  for (const [x, y] of tiles) {
    const lvl = map.surfaceLevel(x, y);
    for (const [dx, dy] of IN_FRONT) {
      if (!map.inBounds(x + dx, y + dy)) continue;
      const k = map.idx(x + dx, y + dy);
      if (viaductLevel(map, k) > lvl && !(map.span.get(map.idx(x, y)) & SPAN_VIADUCT)) out.add(k);
    }
  }
  return [...out];
}
