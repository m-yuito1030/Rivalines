import type { GameMap } from '../../shared/world/gameMap';
import { LEVEL_PX } from '../../shared/world/constants';
import { SPAN_VIADUCT } from '../../shared/world/spans';
import { Camera } from './camera';

/** The tile seen at a point (world coordinates), or null outside the map. A viaduct is picked where its deck is drawn, not on the ground below it */
export function pickTile(map: GameMap, wx: number, wy: number): { x: number; y: number } | null {
  let tile = Camera.worldToTile(wx, wy);
  for (let i = 0; i < 3; i++) {
    const lvl = map.inBounds(Math.floor(tile.x), Math.floor(tile.y)) ? map.levelAt(Math.floor(tile.x), Math.floor(tile.y)) : 0;
    tile = Camera.worldToTile(wx, wy + lvl * LEVEL_PX);
  }
  const x = Math.floor(tile.x);
  const y = Math.floor(tile.y);
  // The deck is drawn higher than the ground, so the viaduct tile that covers this point is up to a few tiles in front of the ground tile (highest deck first)
  for (let lvl = 15; lvl > 0; lvl--) {
    const t = Camera.worldToTile(wx, wy + lvl * LEVEL_PX);
    const dx = Math.floor(t.x);
    const dy = Math.floor(t.y);
    if (map.inBounds(dx, dy) && map.span.get(map.idx(dx, dy)) & SPAN_VIADUCT && map.surfaceLevel(dx, dy) === lvl) return { x: dx, y: dy };
  }
  return map.inBounds(x, y) ? { x, y } : null;
}
