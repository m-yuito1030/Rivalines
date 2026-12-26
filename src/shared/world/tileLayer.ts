/** A small map up to this many tiles per side is held as a single array. Larger ones use a sparse array of chunks */
export const DENSE_MAX = 2048;
export const CHUNK_SHIFT = 6;
export const CHUNK = 1 << CHUNK_SHIFT; // 64
const MASK = CHUNK - 1;

type Arr = Uint8Array | Uint16Array;

/**
 * A layer of per-tile values. index = y*size + x (exact as a double even at 65535²).
 * Small maps use a single array; large maps use a sparse array of 64x64 chunks (only touched chunks are held in memory).
 */
export class TileLayer<A extends Arr = Uint8Array> {
  private dense: A | null = null;
  private chunks = new Map<number, A>();
  private readonly cw: number;

  constructor(
    readonly size: number,
    private readonly make: (n: number) => A,
  ) {
    this.cw = Math.ceil(size / CHUNK);
    if (size <= DENSE_MAX) this.dense = make(size * size);
  }

  get(i: number): number {
    if (this.dense) return this.dense[i];
    const x = i % this.size;
    const y = (i - x) / this.size;
    const c = this.chunks.get((y >> CHUNK_SHIFT) * this.cw + (x >> CHUNK_SHIFT));
    return c ? c[((y & MASK) << CHUNK_SHIFT) | (x & MASK)] : 0;
  }

  set(i: number, v: number): void {
    if (this.dense) {
      this.dense[i] = v;
      return;
    }
    const x = i % this.size;
    const y = (i - x) / this.size;
    const key = (y >> CHUNK_SHIFT) * this.cw + (x >> CHUNK_SHIFT);
    let c = this.chunks.get(key);
    if (!c) {
      if (v === 0) return;
      c = this.make(CHUNK * CHUNK);
      this.chunks.set(key, c);
    }
    c[((y & MASK) << CHUNK_SHIFT) | (x & MASK)] = v;
  }

  /** Scan tiles with a non-zero value (for saving) */
  forEachNonZero(fn: (i: number, v: number) => void): void {
    if (this.dense) {
      const d = this.dense;
      for (let i = 0; i < d.length; i++) if (d[i]) fn(i, d[i]);
      return;
    }
    for (const [key, c] of this.chunks) {
      const cx = key % this.cw;
      const cy = (key - cx) / this.cw;
      // Most of a chunk is empty, so test four bytes at a time and only look at the cells inside a word that is not zero
      const words = new Uint32Array(c.buffer, c.byteOffset, c.byteLength >> 2);
      const per = c.BYTES_PER_ELEMENT === 1 ? 4 : 2;
      for (let w = 0; w < words.length; w++) {
        if (words[w] === 0) continue;
        for (let l = w * per; l < w * per + per; l++) {
          if (!c[l]) continue;
          const x = (cx << CHUNK_SHIFT) + (l & MASK);
          const y = (cy << CHUNK_SHIFT) + (l >> CHUNK_SHIFT);
          fn(y * this.size + x, c[l]);
        }
      }
    }
  }

  /** Set a whole rectangle (a chunk-aligned range) to 0 */
  clearRect(x0: number, y0: number, w: number, h: number): void {
    if (this.dense) {
      for (let y = y0; y < y0 + h && y < this.size; y++) for (let x = x0; x < x0 + w && x < this.size; x++) this.dense[y * this.size + x] = 0;
      return;
    }
    this.chunks.delete((y0 >> CHUNK_SHIFT) * this.cw + (x0 >> CHUNK_SHIFT));
  }

  /** The values of one chunk (64x64, row by row), or null when they are all 0 on a big map. Only for reading: on a big map it is the layer's own array */
  readChunk(cx: number, cy: number): A | null {
    if (!this.dense) return this.chunks.get(cy * this.cw + cx) ?? null;
    const out = this.make(CHUNK * CHUNK);
    const x0 = cx << CHUNK_SHIFT;
    const w = Math.min(CHUNK, this.size - x0);
    for (let ly = 0; ly < CHUNK; ly++) {
      const from = ((cy << CHUNK_SHIFT) + ly) * this.size + x0;
      out.set(this.dense.subarray(from, from + w), ly * CHUNK);
    }
    return out;
  }

  /** Total number of tiles */
  get length(): number {
    return this.size * this.size;
  }

  /** Copy another layer's contents exactly (same size) */
  copyFrom(o: TileLayer<A>): void {
    this.forEachNonZero((i) => this.set(i, 0));
    o.forEachNonZero((i, v) => this.set(i, v));
  }
}

const mk8 = (n: number) => new Uint8Array(n);
const mk16 = (n: number) => new Uint16Array(n);
export const u8Layer = (size: number) => new TileLayer<Uint8Array>(size, mk8);
export const u16Layer = (size: number) => new TileLayer<Uint16Array>(size, mk16);
