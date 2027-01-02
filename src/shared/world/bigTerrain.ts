import { CHUNK } from './tileLayer';
import { SEA_LEVEL } from './constants';
import { GameMap } from './gameMap';

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const smooth = (t: number) => t * t * (3 - 2 * t);
/** One noise field. It remembers the corners of the last cell it was asked about: neighbouring tiles nearly always fall in the same cell, so the hashes are rarely recomputed */
interface Field {
  readonly seed: number;
  xi: number;
  yi: number;
  a: number;
  b: number;
  c: number;
  d: number;
}
const field = (seed: number): Field => ({ seed, xi: NaN, yi: NaN, a: 0, b: 0, c: 0, d: 0 });
function valueNoise(x: number, y: number, f: Field): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  if (xi !== f.xi || yi !== f.yi) {
    f.xi = xi;
    f.yi = yi;
    f.a = hash(xi, yi, f.seed);
    f.b = hash(xi + 1, yi, f.seed);
    f.c = hash(xi, yi + 1, f.seed);
    f.d = hash(xi + 1, yi + 1, f.seed);
  }
  const { a, b, c, d } = f;
  const fx = smooth(x - xi);
  const fy = smooth(y - yi);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Wavelength of the continents (tiles). Constant regardless of map size, so density is the same however large it is */
const CONTINENT = 1536;
const OCTAVES = 9; // shortest wavelength ~6 tiles

/** How much land there is. The larger, the less sea (0.54 gives about 50% land, 0.47 about 70%) */
const LAND_BIAS = 0.47;

/** The noise fields of one world */
interface Fields {
  readonly seed: number;
  readonly octaves: Field[];
  readonly ridge: Field;
  readonly mask: Field;
  readonly warpX: Field;
  readonly warpY: Field;
  readonly course: Field;
  readonly course2: Field;
  readonly width: Field;
}
let current: Fields | null = null;
/** The fields for a seed. Only the last seed is kept (a server or a screen has one world) */
function fieldsOf(seed: number): Fields {
  if (current?.seed === seed) return current;
  return (current = {
    seed,
    octaves: Array.from({ length: OCTAVES }, (_, o) => field(seed + o * 101)),
    ridge: field(seed + 997),
    mask: field(seed + 3011),
    warpX: field(seed + 3001),
    warpY: field(seed + 3002),
    course: field(seed + 3003),
    course2: field(seed + 3003 + 7),
    width: field(seed + 3021),
  });
}

/** The noise whose 0.5 line is the course of the rivers */
function riverCourse(px: number, py: number, w: Fields): number {
  const x = px / 650;
  const y = py / 650;
  return (valueNoise(x, y, w.course) * 2 + valueNoise(x * 2.3, y * 2.3, w.course2)) / 3;
}

/** Height of a river bank (level 1). Rivers are dug down to sea level and the banks are lowered so bridges are easy to build */
const BANK = SEA_LEVEL + 10;
/** No rivers are dug above this height (about level 5) (they fade out naturally in the mountains) */
const RIVER_MAX = SEA_LEVEL + 75;

/**
 * An estimate of the distance to a river (tiles), and the river's half-width. Decided from coordinates alone, so it connects across chunks.
 * The river course is the line where low-frequency noise equals 0.5 (meandering gently); other noise separates stretches with a river from stretches without.
 */
function river(x: number, y: number, w: Fields): { dist: number; half: number } | null {
  const mask = valueNoise(x / 2000, y / 2000, w.mask);
  if (mask < 0.3) return null;
  const taper = smooth(Math.min(1, (mask - 0.3) / 0.12)); // both ends of a river thin out and vanish
  const wx = x + (valueNoise(x / 400, y / 400, w.warpX) - 0.5) * 300;
  const wy = y + (valueNoise(x / 400 + 41, y / 400 + 17, w.warpY) - 0.5) * 300;
  const v = riverCourse(wx, wy, w);
  const gx = Math.abs(riverCourse(wx + 3, wy, w) - v) / 3;
  const gy = Math.abs(riverCourse(wx, wy + 3, w) - v) / 3;
  const g = Math.max(1e-5, Math.hypot(gx, gy));
  return { dist: Math.abs(v - 0.5) / g, half: (1.4 + 1.6 * valueNoise(x / 300, y / 300, w.width)) * taper };
}

/**
 * Height (0..255) at one point. Always identical for the same seed (decided by coordinates alone).
 * Fewer octaves omit the fine detail and the rivers (for coarse lookups). noRiver omits only the rivers, keeping the detail
 * (to tell the sea from a river: a river is land dug down to sea level).
 */
export function bigHeight(x: number, y: number, seed: number, octaves = OCTAVES, noRiver?: boolean): number {
  const w = fieldsOf(seed);
  let amp = 1;
  let freq = 1 / CONTINENT;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x * freq, y * freq, w.octaves[o]) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  let n = sum / norm;
  const rf = 1 / (CONTINENT * 0.7);
  const r = 1 - Math.abs(valueNoise(x * rf, y * rf, w.ridge) * 2 - 1);
  const t = (n - LAND_BIAS) * 2.2 + 0.5;
  n = t + (t > 0.5 ? Math.pow(r, 4) * 0.25 * (t - 0.4) : 0);
  let h = Math.round(n * 255);
  h = h < 0 ? 0 : h > 255 ? 255 : h;
  if (!noRiver && octaves >= OCTAVES && h > SEA_LEVEL && h <= RIVER_MAX + 30) {
    const rv = river(x, y, w);
    if (rv) {
      if (rv.dist < rv.half && h <= RIVER_MAX) h = SEA_LEVEL;
      else if (rv.dist < rv.half + 2 && h > BANK) h = BANK;
    }
  }
  return h;
}

/** Heights of a chunk (64x64) */
export function bigChunk(cx: number, cy: number, seed: number): Uint8Array {
  const out = new Uint8Array(CHUNK * CHUNK);
  for (let ly = 0; ly < CHUNK; ly++) for (let lx = 0; lx < CHUNK; lx++) out[ly * CHUNK + lx] = bigHeight(cx * CHUNK + lx, cy * CHUNK + ly, seed);
  return out;
}

/** Build a map with the same terrain on the server and the client (decided by coordinates and seed alone, so they agree without any communication) */
export function makeWorldMap(size: number, seed: number): GameMap {
  return new GameMap(
    size,
    seed,
    (cx, cy) => bigChunk(cx, cy, seed),
    (x, y) => bigHeight(x, y, seed, 5),
    (x, y) => bigHeight(x, y, seed),
  );
}
