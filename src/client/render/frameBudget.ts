/**
 * The per-frame time budget for drawing (see docs/RENDER_BUDGET.md). Every piece of drawing work that can grow with the world
 * (chunks, stations, facilities, depots, vehicles, labels) must fit in these numbers, or be split over several frames.
 */
export const FRAME_BUDGET = {
  /** One frame at 60 fps. The whole frame (drawing, updates and the browser's own work) should stay under this on a typical phone */
  frameMs: 16.7,
  /** New map chunks built in one frame (nearest first; the rest wait for the next frame) */
  chunkBuildMs: 8,
  /** One step of the front/back computation for stations, depots and facilities (it continues in the next frame) */
  frontStepMs: 4,
  /** A frame longer than this is "long": the player sees a stall (30 fps) */
  longFrameMs: 33,
  /** A frame longer than this is "very long": the player sees a freeze */
  veryLongFrameMs: 100,
} as const;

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
