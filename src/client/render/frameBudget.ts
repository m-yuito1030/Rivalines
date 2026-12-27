/**
 * The per-frame time budget for drawing (see docs/RENDER_BUDGET.md). Every piece of drawing work that can grow with the world
 * (chunks, stations, facilities, depots, vehicles, labels) must fit in these numbers, or be split over several frames.
 */
export const FRAME_BUDGET = {
  /** One frame at 60 fps. The whole frame (drawing, updates and the browser's own work) should stay under this on a typical phone */
  frameMs: 16.7,
  /** Drawing map chunks in one frame, new and changed ones together (nearest first; a chunk that is not finished goes on in the next frame) */
  chunkBuildMs: 8,
  /** The same while most of the screen is still blank (start, jump to a far place): filling it comes before smoothness */
  chunkBuildBlankMs: 24,
  /** The most a frame may use for map chunks when frames are slow anyway (see chunkBudget) */
  chunkBuildSlowMs: 50,
  /** The same while more than a quarter of the view is blank */
  chunkBuildSlowBlankMs: 80,
  /** One step of the front/back computation for stations, depots and facilities (it continues in the next frame) */
  frontStepMs: 4,
  /** A frame longer than this is "long": the player sees a stall (30 fps) */
  longFrameMs: 33,
  /** A frame longer than this is "very long": the player sees a freeze */
  veryLongFrameMs: 100,
} as const;

/**
 * How long this frame may draw map chunks. frameMs = the time between the last frames, blank = the share of the view with no picture yet (0..1).
 * On a slow device a fixed 8 ms per frame would be a tiny share of the time and new ground would stay blank for long. There it gets half of the
 * frame (the same share as 8 ms at 60 fps), and a little more while a good part of the view is blank.
 */
export function chunkBudget(frameMs: number, blank: number): number {
  const least = blank > 0.5 ? FRAME_BUDGET.chunkBuildBlankMs : FRAME_BUDGET.chunkBuildMs;
  const slow = blank > 0.25 ? Math.min(FRAME_BUDGET.chunkBuildSlowBlankMs, frameMs * 0.6) : Math.min(FRAME_BUDGET.chunkBuildSlowMs, frameMs * 0.5);
  return Math.max(least, slow);
}

/** Counts long frames over a sliding window, so a change can be judged by "how many stalls per 10 seconds" and not only by an average */
export class LongFrames {
  private readonly times: number[] = [];
  private readonly longs: number[] = [];
  private readonly veries: number[] = [];
  worst = 0;

  constructor(private readonly windowMs = 10_000) {}

  /** Record one frame: `nowMs` is when it ended, `frameMs` how long it took */
  add(nowMs: number, frameMs: number): void {
    this.times.push(nowMs);
    this.longs.push(frameMs > FRAME_BUDGET.longFrameMs ? 1 : 0);
    this.veries.push(frameMs > FRAME_BUDGET.veryLongFrameMs ? 1 : 0);
    this.worst = Math.max(frameMs, this.worst * 0.995);
    while (this.times.length && nowMs - this.times[0] > this.windowMs) {
      this.times.shift();
      this.longs.shift();
      this.veries.shift();
    }
  }

  get long(): number {
    return this.longs.reduce((a, b) => a + b, 0);
  }

  get veryLong(): number {
    return this.veries.reduce((a, b) => a + b, 0);
  }

  /** For the debug panel: long frames / very long frames in the window, and the worst recent frame */
  text(): string {
    return `${this.long}/${this.veryLong} worst ${this.worst.toFixed(0)}ms`;
  }
}
