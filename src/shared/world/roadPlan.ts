import { DX, DY } from './directions';
import type { GameMap } from './gameMap';
import { townRadius, townTier, type Town } from './town';

/**
 * The road plan of a town (R-13, H-towns.md 8). The shape follows the town's size: a village gets one or two high streets with short lanes,
 * a town gets main streets to the four sides with lanes every few tiles, and a city (and up) a grid near the centre.
 * It depends only on the centre, the tier, the extent and the world's seed, so the same seed gives the same plan. It is not saved.
 */
export interface PlannedSeg {
  /** The first tile (it joins a road already laid: the centre, a main street, or the piece before it on the same line) */
  x: number;
  y: number;
  /** Direction (0=N 1=E 2=S 3=W) and the number of tiles to lay after the first */
  d: number;
  len: number;
  /** 0: a main street (laid first; moved over a tile when blocked). 1: a lane or the grid */
  rank: number;
  /** The last piece of its line (nothing carries it on) */
  last: boolean;
}

/** Tiles of one piece of a main street or a lane (a line is laid a piece at a time, from the centre out. Provisional) */
export const PIECE = 5;
/** Spacing of the village's lanes, and their length (3 or 4) */
export const VILLAGE_LANE_GAP = 6;
/** Spacing of the lanes off the main streets (town and up) */
export const LANE_GAP = 5;
/** Spacing of the grid at the centre of a city (and up), which covers this share of the extent */
export const GRID_GAP = 4;
export const GRID_SHARE = 1 / 3;

/** A number from the world's seed and the town's centre (the same town always gets the same plan) */
const hashOf = (seed: number, x: number, y: number, k = 0): number => {
  let h = (seed ^ Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
};

export function planRoads(map: GameMap, town: Town): PlannedSeg[] {
  const tier = townTier(town);
  const R = townRadius(town);
  const cx = town.x;
  const cy = town.y;
  const segs: (PlannedSeg & { dist: number })[] = [];
  const inside = (x: number, y: number) => map.inBounds(x, y) && (x - cx) * (x - cx) + (y - cy) * (y - cy) <= R * R;
  /** A straight line from (x,y) in direction d, up to `len` tiles (cut where it leaves the extent), in pieces of `piece` tiles. Lines shorter than 3 are dropped */
  const line = (x: number, y: number, d: number, len: number, piece: number, rank: number) => {
    let n = 0;
    while (n < len && inside(x + DX[d] * (n + 1), y + DY[d] * (n + 1))) n++;
    if (n < 3) return;
    for (let s = 0; s < n; s += piece) {
      const px = x + DX[d] * s;
      const py = y + DY[d] * s;
      segs.push({ x: px, y: py, d, len: Math.min(piece, n - s), rank, last: s + piece >= n, dist: Math.hypot(px - cx, py - cy) });
    }
  };
  const h = hashOf(map.seed, cx, cy);
  const far = Math.ceil(R);
  if (tier === 0) {
    // A village: one high street through the centre (east-west or north-south), sometimes a second one across it, and short lanes off them
    const axes = [h & 1, h & 2 ? 1 - (h & 1) : -1].filter((a) => a >= 0);
    for (const a of axes) {
      const along = a === 0 ? [1, 3] : [0, 2];
      const across = a === 0 ? [0, 2] : [1, 3];
      for (const d of along) {
        line(cx, cy, d, far, PIECE, 0);
        for (let o = VILLAGE_LANE_GAP; o <= far; o += VILLAGE_LANE_GAP) {
          const bx = cx + DX[d] * o;
          const by = cy + DY[d] * o;
          for (const e of across) line(bx, by, e, 3 + (hashOf(map.seed, bx, by, e) & 1), PIECE, 1);
        }
      }
    }
  } else {
    // A town: main streets to the four sides. A city and up: a grid at the centre
    const grid = tier >= 2 ? Math.floor(R * GRID_SHARE) : 0;
    for (let d = 0; d < 4; d++) line(cx, cy, d, far, PIECE, 0);
    if (grid >= GRID_GAP) {
      for (let o = GRID_GAP; o <= grid; o += GRID_GAP) {
        for (const s of [-1, 1]) {
          // Lines of the grid run out from the main streets, a node (every GRID_GAP tiles) at a time
          line(cx + s * o, cy, 0, grid, GRID_GAP, 1);
          line(cx + s * o, cy, 2, grid, GRID_GAP, 1);
          line(cx, cy + s * o, 1, grid, GRID_GAP, 1);
          line(cx, cy + s * o, 3, grid, GRID_GAP, 1);
        }
      }
    }
    // Lanes off the main streets, all parallel and evenly spaced, out to the edge of the extent (beyond the grid)
    for (let o = LANE_GAP; o <= far; o += LANE_GAP) {
      if (o <= grid) continue;
      for (const s of [-1, 1]) {
        line(cx + s * o, cy, 0, far, PIECE, 1);
        line(cx + s * o, cy, 2, far, PIECE, 1);
        line(cx, cy + s * o, 1, far, PIECE, 1);
        line(cx, cy + s * o, 3, far, PIECE, 1);
      }
    }
  }
  // Main streets first, then the rest, each from the centre out (a piece always comes after the one it starts from)
  segs.sort((a, b) => a.rank - b.rank || a.dist - b.dist || a.y - b.y || a.x - b.x || a.d - b.d);
  return segs.map(({ x, y, d, len, rank, last }) => ({ x, y, d, len, rank, last }));
}

/** A town's plan with how far it has been laid. Kept per town (not saved; made again when the tier or the extent changes, and after a restart) */
export interface RoadPlan {
  /** What the plan was made for: the tier, the extent (rounded) and the centre */
  tier: number;
  radius: number;
  x: number;
  y: number;
  segs: PlannedSeg[];
  /** The pieces already laid */
  done: Uint8Array;
  /** The next piece to look at (so a call does not go over the whole plan again) */
  cursor: number;
  /** Whether the pass now going laid anything (a pass that laid nothing ends the plan until it is made again) */
  laidInPass: boolean;
  /** The tiles the plan puts a road on (no building goes there first) */
  tiles: Set<number>;
}
const plans = new WeakMap<Town, RoadPlan>();

export function roadPlanOf(map: GameMap, town: Town): RoadPlan {
  const tier = townTier(town);
  const radius = Math.round(townRadius(town));
  let p = plans.get(town);
  if (!p || p.tier !== tier || p.radius !== radius || p.x !== town.x || p.y !== town.y) {
    const segs = planRoads(map, town);
    const tiles = new Set<number>();
    for (const s of segs) for (let i = 0; i <= s.len; i++) tiles.add(map.idx(s.x + DX[s.d] * i, s.y + DY[s.d] * i));
    p = { tier, radius, x: town.x, y: town.y, segs, done: new Uint8Array(segs.length), cursor: 0, laidInPass: false, tiles };
    plans.set(town, p);
  }
  return p;
}
