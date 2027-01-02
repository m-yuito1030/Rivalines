/** Level crossings on the screen (I-crossing-passengers.md 3.5) */

/** A crossing whose gates went down (1) or up (0): [tile index, closed] */
export type CrossingChange = [tile: number, closed: 0 | 1];

/** What bundle I adds to `frame`: the crossings in view whose gates changed since the last frame (entering the view counts as closing, leaving it as opening) */
export interface FrameCrossings {
  xc?: CrossingChange[];
}
