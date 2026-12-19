import { CONN, DX, DY } from '../../world/directions';

/**
 * Bus stop forms (what the player picks in the bus stop dialog).
 *   left / right: a normal stop with a pull-in bay, on the left or right side of a straight road
 *   through:      a stop on a straight road with a painted stopping box in the lane (no bay)
 *   end:          a stop at the end of a dead-end road (a small plaza at the end)
 * A stop without a form (every stop built before, and the ones the route tool makes) is drawn by the road pattern alone.
 */
export const STOP_FORMS = ['left', 'right', 'through', 'end'] as const;
export type StopForm = (typeof STOP_FORMS)[number];

export const isStopForm = (v: unknown): v is StopForm => typeof v === 'string' && (STOP_FORMS as readonly string[]).includes(v);

/** Names (Japanese; shown through tr()) */
export const STOP_FORM_NAMES: Record<StopForm, string> = { left: '通常型・左側', right: '通常型・右側', through: '通過型', end: '道路端型' };

const EW = CONN(1) | CONN(3);
const NS = CONN(0) | CONN(2);

/** The connection bits of a road tile (`map.road.get(idx) & 15`) -> the shape: a straight road (axis 'x' or 'y'), a dead end (the direction it leads to), or something else */
export function roadShape(roadBits: number): { shape: 'straight'; axis: 'x' | 'y' } | { shape: 'end'; dir: number } | { shape: 'other' } {
  const rc = roadBits & 15;
  if (rc === EW) return { shape: 'straight', axis: 'x' };
  if (rc === NS) return { shape: 'straight', axis: 'y' };
  for (let d = 0; d < 4; d++) if (rc === CONN(d)) return { shape: 'end', dir: d };
  return { shape: 'other' };
}

/** Whether this form can go on a road tile with these connections: normal and through on a straight road, the road end form on a dead end */
export function canPlaceForm(form: StopForm, roadBits: number): boolean {
  const s = roadShape(roadBits);
  return form === 'end' ? s.shape === 'end' : s.shape === 'straight';
}

/** One box of a stop, in tile coordinates (0..1). `accent` is the company colour (the band of the sign) */
export interface StopBox {
  cu: number;
  cv: number;
  ax: number;
  ay: number;
  len: number;
  wid: number;
  h: number;
  color: number | 'accent';
  z: number;
}

/** Where the waiting people line up: the first spot and the step between spots along the line (tile coordinates) */
export interface StopQueue {
  u: number;
  v: number;
  du: number;
  dv: number;
}

export interface StopLayout {
  boxes: StopBox[];
  queue: StopQueue;
}

const PAD = 0x77736b;
const PAD_TOP = 0x9b9a91;
const ASPHALT = 0x45484d;
const PAINT = 0xf2f2ee;
const STEEL = 0x4f5966;
const ROOF = 0x315c88;
const GLASS = 0x8fb5c9;
const WOOD = 0x765335;
const POLE = 0x4a4a45;
const PLATE = 0xe6e0c8;
const RAIL = 0x9aa3ab;

/**
 * The boxes of a stop of this form on a road tile with these connections (back to front, so they can be drawn in order).
 * Returns null when the form does not fit the road (the caller draws the stop by the road pattern instead).
 */
export function stopLayout(form: StopForm, roadBits: number): StopLayout | null {
  if (!canPlaceForm(form, roadBits)) return null;
  const s = roadShape(roadBits);
  const boxes: StopBox[] = [];
  const add = (cu: number, cv: number, ax: number, ay: number, len: number, wid: number, h: number, color: number | 'accent', z = 0) =>
    boxes.push({ cu, cv, ax, ay, len, wid, h, color, z });
  /** A shelter (roof on four posts, a glass back wall and a bench) centred at (cu,cv), long axis (ax,ay); `back` = the unit vector to the back wall */
  const shelter = (cu: number, cv: number, ax: number, ay: number, bu: number, bv: number) => {
    const px = -ay;
    const py = ax;
    for (const [la, wa] of [
      [-0.2, -0.1],
      [-0.2, 0.1],
      [0.2, -0.1],
      [0.2, 0.1],
    ])
      add(cu + ax * la + px * wa, cv + ay * la + py * wa, ax, ay, 0.035, 0.035, 11, STEEL, 2.5);
    add(cu + bu * 0.1, cv + bv * 0.1, ax, ay, 0.44, 0.03, 9, GLASS, 2.5);
    add(cu + bu * 0.06, cv + bv * 0.06, ax, ay, 0.3, 0.08, 3, WOOD, 2.5);
    add(cu, cv, ax, ay, 0.5, 0.26, 2, ROOF, 13.5);
  };
  /** The sign (pole, plate and the company colour band) */
  const sign = (cu: number, cv: number) => {
    add(cu, cv, 1, 0, 0.05, 0.05, 20, POLE, 2.5);
    add(cu, cv, 1, 0, 0.22, 0.16, 3, PLATE, 22.5);
    add(cu, cv, 1, 0, 0.2, 0.05, 2, 'accent', 25.5);
  };

  if (s.shape === 'straight') {
    // a = the long axis, p = the unit vector to the side of the stop. Heading to +x (or +y), the left hand is -y (or +x)
    const ax = s.axis === 'x' ? 1 : 0;
    const ay = s.axis === 'x' ? 0 : 1;
    const leftSide = s.axis === 'x' ? [0, -1] : [1, 0];
    const sg = form === 'right' ? -1 : 1;
    const pu = leftSide[0] * sg;
    const pv = leftSide[1] * sg;
    const side = form === 'through' ? 0.34 : 0.32;
    const padW = form === 'through' ? 0.3 : 0.36;
    const cu = 0.5 + pu * side;
    const cv = 0.5 + pv * side;
    add(cu, cv, ax, ay, 1, padW, 2, PAD);
    add(cu, cv, ax, ay, 0.92, padW - 0.06, 0.5, PAD_TOP, 2);
    if (form === 'through') {
      // A painted stopping box across the lane, with two dashed bars
      const lu = 0.5 - pu * 0.1;
      const lv = 0.5 - pv * 0.1;
      add(lu, lv, ax, ay, 0.62, 0.025, 0.3, PAINT);
      add(lu - pu * 0.2, lv - pv * 0.2, ax, ay, 0.62, 0.025, 0.3, PAINT);
      for (const t of [-0.26, -0.1, 0.06, 0.22]) add(lu - pu * 0.1 + ax * t, lv - pv * 0.1 + ay * t, ax, ay, 0.1, 0.19, 0.3, PAINT);
    } else {
      // A bay (the lane pulls in beside the pavement) with its white border
      const bu = 0.5 + pu * 0.08;
      const bv = 0.5 + pv * 0.08;
      add(bu, bv, ax, ay, 0.8, 0.2, 0.3, ASPHALT);
      add(bu - pu * 0.11, bv - pv * 0.11, ax, ay, 0.8, 0.02, 0.4, PAINT);
      add(bu, bv, ax, ay, 0.02, 0.2, 0.4, PAINT);
    }
    shelter(cu, cv, ax, ay, pu, pv);
    // The sign stands at the end of the pavement, the bench side
    sign(cu + ax * 0.4 - pu * 0.02, cv + ay * 0.4 - pv * 0.02);
    return { boxes: sortBoxes(boxes), queue: { u: cu - ax * 0.3 - pu * 0.06, v: cv - ay * 0.3 - pv * 0.06, du: ax * 0.085, dv: ay * 0.085 } };
  }

  // A dead end: the road goes toward (DX,DY) of `dir`; the plaza is at the open end behind it
  const dir = s.shape === 'end' ? s.dir : 0;
  const eu = DX[dir];
  const ev = DY[dir];
  const ax = Math.abs(eu);
  const ay = Math.abs(ev);
  const pu = -eu * 0.16;
  const pv = -ev * 0.16;
  const cu = 0.5 + pu;
  const cv = 0.5 + pv;
  // The plaza: long axis across the road, 0.3 deep; it keeps a 0.19 margin from the tile edge so it does not run into the next tile's building
  add(cu, cv, ay, ax, 0.8, 0.3, 2, PAD);
  add(cu, cv, ay, ax, 0.74, 0.24, 0.5, PAD_TOP, 2);
  // The stopping box in the road just before the plaza
  const lu = 0.5 + eu * 0.1;
  const lv = 0.5 + ev * 0.1;
  add(lu, lv, ay, ax, 0.5, 0.3, 0.3, ASPHALT);
  add(lu, lv, ay, ax, 0.5, 0.025, 0.4, PAINT);
  add(lu + eu * 0.14, lv + ev * 0.14, ay, ax, 0.5, 0.025, 0.4, PAINT);
  // Railings on the far edge and the two sides
  add(0.5 - eu * 0.31, 0.5 - ev * 0.31, ay, ax, 0.8, 0.03, 6, RAIL, 2);
  add(cu + ay * 0.39, cv + ax * 0.39, ay, ax, 0.03, 0.3, 6, RAIL, 2);
  add(cu - ay * 0.39, cv - ax * 0.39, ay, ax, 0.03, 0.3, 6, RAIL, 2);
  // The shelter on the far side of the plaza, its back to the railing
  shelter(cu - eu * 0.02, cv - ev * 0.02, ay, ax, -eu, -ev);
  sign(cu + ay * 0.29, cv + ax * 0.29);
  return { boxes: sortBoxes(boxes), queue: { u: cu - ay * 0.3 + eu * 0.1, v: cv - ax * 0.3 + ev * 0.1, du: ay * 0.085, dv: ax * 0.085 } };
}

/** Back to front: the smaller u+v first, the lower first among equals (stable) */
function sortBoxes(list: StopBox[]): StopBox[] {
  return list
    .map((b, i) => ({ b, i }))
    .sort((p, q) => p.b.cu + p.b.cv - (q.b.cu + q.b.cv) || p.b.z - q.b.z || p.i - q.i)
    .map((e) => e.b);
}
