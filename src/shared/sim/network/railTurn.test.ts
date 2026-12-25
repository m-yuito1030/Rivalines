import { describe, expect, it } from 'vitest';
import { GameMap } from '../../world/gameMap';
import { SEA_LEVEL } from '../../world/constants';
import { DX8, DY8 } from '../../world/directions';
import { connectRail } from '../../world/rails';
import { findPath } from './pathfinding';
import { sharpTurn } from '../../world/directions';
import { autoRailPath } from '../../world/rails';
import { layNewSubway } from '../../world/subway';
import { Transit } from './transit';

const flat = () => new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 10));
const dirOf = (dx: number, dy: number): number => [...Array(8).keys()].find((d) => DX8[d] === dx && DY8[d] === dy)!;
/** Lay track tile by tile along a list of points (each step is one tile in some direction) */
function lay(m: GameMap, pts: [number, number][]): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    if (nx === x && ny === y) continue; // a repeated point where two lines meet
    expect(connectRail(m, x, y, dirOf(nx - x, ny - y))).toBe(true);
  }
}
const line = (x0: number, y0: number, x1: number, y1: number): [number, number][] => {
  const out: [number, number][] = [];
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) out.push([x0 + Math.sign(x1 - x0) * i, y0 + Math.sign(y1 - y0) * i]);
  return out;
};

describe('線路の直角の曲がり', () => {
  it('縦と横の直角は線路を置けるが、経路には使えない', () => {
    const m = flat();
    lay(m, [...line(10, 20, 20, 20), ...line(20, 21, 20, 30)]);
    expect(findPath(m, m.idx(10, 20), m.idx(20, 20), true)).not.toBeNull(); // straight is fine
    expect(findPath(m, m.idx(10, 20), m.idx(20, 30), true)).toBeNull(); // the square corner is not
  });
  it('縦や横と斜めの曲がりは使える', () => {
    const m = flat();
    lay(m, [...line(10, 20, 18, 20), ...line(18, 20, 19, 21), ...line(19, 21, 19, 30)]);
    const p = findPath(m, m.idx(10, 20), m.idx(19, 30), true);
    expect(p).not.toBeNull();
  });
  it('sharpTurn: 90度以上なら true', () => {
    expect(sharpTurn(1, 2)).toBe(true); // orthogonal right angle
    expect(sharpTurn(4, 5)).toBe(true); // diagonal right angle
    expect(sharpTurn(1, 6)).toBe(true); // 135 degrees
    expect(sharpTurn(0, 2)).toBe(true); // straight back
    expect(sharpTurn(0, 0)).toBe(false);
    expect(sharpTurn(1, 4)).toBe(false);
    expect(sharpTurn(5, 2)).toBe(false);
    expect(sharpTurn(-1, 3)).toBe(false);
  });
});

type P = [number, number];
/** Corner points of a track, laid on the surface or as a subway */
function track(m: GameMap, pts: P[], under: boolean): void {
  if (!under)
    return lay(
      m,
      pts.slice(1).flatMap((p, i) => line(...pts[i], ...p)),
    );
  const io = { afford: () => true, pay: () => true, msg: (s: string) => expect(s).toBe('') };
  for (let i = 0; i + 1 < pts.length; i++) layNewSubway(m, { x: pts[i][0], y: pts[i][1] }, { x: pts[i + 1][0], y: pts[i + 1][1] }, 1, 1, io);
}
const ids = (...s: { id: number }[]) => s.map((x) => ({ stopId: x.id }));

/** Run the route for a while: which stops the train called at, and whether its head ever turned sharply */
function run(t: Transit, stops: { id: number }[], ticks = 9000): { called: number; sharp: number } {
  const m = t.map;
  const r = t.addRoute(stops.map((s) => s.id))!;
  const v = t.addVehicle(r.id, 0, 0, { cars: 1 })!;
  const called = new Set<number>();
  let sharp = 0;
  for (let k = 1; k < ticks; k++) {
    const head = v.trail[0];
    t.step(k);
    if (v.state === 'load') called.add(r.orders[v.order].stopId);
    if (v.trail[0] === head || v.trail[1] !== head || v.trail.length < 3) continue;
    const d = (a: number, b: number) => dirOf(m.xOf(b) - m.xOf(a), m.yOf(b) - m.yOf(a));
    if (sharpTurn(d(v.trail[2], v.trail[1]), d(v.trail[1], v.trail[0]))) sharp++;
  }
  return { called: called.size, sharp };
}

describe.each([
  ['地上', false],
  ['地下鉄', true],
])('いろいろな形の線路(%s)', (_name, u) => {
  /** [name, tracks, stops, passable] */
  const cases: [string, P[][], P[], boolean][] = [
    [
      'まっすぐ',
      [
        [
          [10, 20],
          [40, 20],
        ],
      ],
      [
        [12, 20],
        [38, 20],
      ],
      true,
    ],
    [
      '45度を2回はさんだ角',
      [
        [
          [10, 20],
          [29, 20],
          [30, 21],
          [30, 40],
        ],
      ],
      [
        [12, 20],
        [30, 38],
      ],
      true,
    ],
    [
      '十字をまっすぐ',
      [
        [
          [10, 20],
          [50, 20],
        ],
        [
          [30, 5],
          [30, 40],
        ],
      ],
      [
        [12, 20],
        [48, 20],
      ],
      true,
    ],
    [
      '縦と横の直角',
      [
        [
          [10, 20],
          [30, 20],
          [30, 40],
        ],
      ],
      [
        [12, 20],
        [30, 38],
      ],
      false,
    ],
    [
      '斜めどうしの直角',
      [
        [
          [5, 40],
          [10, 40],
          [25, 25],
          [40, 40],
          [45, 40],
        ],
      ],
      [
        [6, 40],
        [44, 40],
      ],
      false,
    ],
    [
      '135度',
      [
        [
          [10, 20],
          [30, 20],
          [15, 35],
          [15, 45],
        ],
      ],
      [
        [12, 20],
        [15, 43],
      ],
      false,
    ],
    [
      '階段',
      [
        [
          [10, 20],
          [14, 20],
          [14, 24],
          [24, 24],
        ],
      ],
      [
        [11, 20],
        [23, 24],
      ],
      false,
    ],
    [
      'T字を曲がる',
      [
        [
          [10, 20],
          [50, 20],
        ],
        [
          [30, 20],
          [30, 40],
        ],
      ],
      [
        [12, 20],
        [30, 38],
      ],
      false,
    ],
    [
      '分岐の先で向きを変えて曲がる',
      [
        [
          [10, 20],
          [30, 20],
          [34, 24],
        ],
        [
          [30, 20],
          [30, 40],
        ],
      ],
      [
        [12, 20],
        [30, 38],
      ],
      false,
    ],
    [
      '停車駅が角にある',
      [
        [
          [10, 20],
          [30, 20],
          [30, 40],
        ],
      ],
      [
        [12, 20],
        [30, 20],
        [30, 38],
      ],
      false,
    ],
    [
      '緩い線路があっても、停車駅が角にある',
      [
        [
          [10, 20],
          [30, 20],
          [30, 40],
        ],
        [
          [26, 20],
          [30, 24],
        ],
      ],
      [
        [12, 20],
        [30, 20],
        [30, 38],
      ],
      false,
    ],
    [
      '先の区間だけ直角',
      [
        [
          [10, 20],
          [40, 20],
          [40, 40],
        ],
      ],
      [
        [12, 20],
        [30, 20],
        [40, 38],
      ],
      false,
    ],
  ];
  it.each(cases)('%s', (_n, tracks, at, ok) => {
    const m = flat();
    for (const pts of tracks) track(m, pts, u);
    const t = new Transit(m);
    const stops = at.map(([x, y]) => t.addStop(x, y, 'rail', u)!);
    expect(t.planner.sharpSpots(ids(...stops)).size === 0).toBe(ok);
    const r = run(t, stops);
    expect(r.sharp).toBe(0);
    expect(r.called === stops.length).toBe(ok);
  });
  it('経由点が角にあっても、緩い線路があればそちらを通る。なければ路線にできない', () => {
    for (const bypass of [true, false]) {
      const m = flat();
      track(
        m,
        [
          [10, 20],
          [30, 20],
          [30, 40],
        ],
        u,
      );
      if (bypass)
        track(
          m,
          [
            [26, 20],
            [30, 24],
          ],
          u,
        );
      const t = new Transit(m);
      const stops = [t.addStop(12, 20, 'rail', u)!, t.addWaypoint(30, 20, u)!, t.addStop(30, 38, 'rail', u)!];
      expect(t.planner.sharpSpots(ids(...stops)).size === 0).toBe(bypass);
      expect(run(t, stops)).toEqual({ called: bypass ? 2 : 1, sharp: 0 });
    }
  });
  it('車両基地の引き込み線: 出口や途中が直角なら買えず、緩ければ買える', () => {
    for (const [siding, at, ok] of [
      [
        [
          [25, 20],
          [25, 30],
        ],
        [25, 28],
        false,
      ],
      [
        [
          [25, 20],
          [27, 22],
          [27, 26],
          [33, 26],
        ],
        [31, 26],
        false,
      ],
      [
        [
          [25, 20],
          [27, 22],
          [27, 30],
        ],
        [27, 28],
        true,
      ],
    ] as [P[], P, boolean][]) {
      const m = flat();
      track(
        m,
        [
          [10, 20],
          [40, 20],
        ],
        u,
      );
      track(m, siding, u);
      const t = new Transit(m);
      const r = t.addRoute([t.addStop(12, 20, 'rail', u)!.id, t.addStop(38, 20, 'rail', u)!.id])!;
      const d = t.addDepot(at[0], at[1], 'rail', u).depot!;
      expect(!!t.buyVehicle(d.id, r.id, r.modelId, 1, 0).vehicle).toBe(ok);
    }
  });
});

describe('路線の編集と直角', () => {
  /** A-B and B-C are gentle (a train turns back at B), A-C is joined only by a right angle */
  function hub() {
    const m = flat();
    track(
      m,
      [
        [10, 20],
        [50, 20],
      ],
      false,
    );
    track(
      m,
      [
        [30, 20],
        [30, 5],
      ],
      false,
    );
    track(
      m,
      [
        [34, 20],
        [30, 16],
      ],
      false,
    );
    const t = new Transit(m);
    return { t, a: t.addStop(12, 20, 'rail')!, b: t.addStop(48, 20, 'rail')!, c: t.addStop(30, 7, 'rail')! };
  }
  it('線路がまだない駅どうしは、路線にできる', () => {
    const m = flat();
    track(
      m,
      [
        [10, 20],
        [20, 20],
      ],
      false,
    );
    track(
      m,
      [
        [30, 30],
        [40, 30],
      ],
      false,
    );
    const t = new Transit(m);
    expect(t.planner.sharpSpots(ids(t.addStop(12, 20, 'rail')!, t.addStop(38, 30, 'rail')!)).size).toBe(0);
  });
  it('折り返せばつながる駅は路線にできる。追加・入れ替え・削除・通過で直角ができるなら断る', () => {
    const { t, a, b, c } = hub();
    expect(t.planner.sharpSpots(ids(a, b, c, b)).size).toBe(0);
    expect(t.planner.sharpSpots(ids(a, c)).size).toBe(1);
    const r = t.addRoute([a.id, b.id, c.id, b.id])!;
    const before = JSON.stringify(r.orders);
    expect(t.moveOrder(r.id, 1, 1).ok).toBe(false);
    expect(t.removeOrder(r.id, 1).ok).toBe(false);
    expect(t.insertOrder(r.id, 1, c.id).ok).toBe(false);
    expect(
      t.planner.sharpAdded(
        r.orders,
        r.orders.map((o, i) => ({ ...o, pass: i === 1 })),
      ),
    ).toBe(true);
    expect(
      t.planner.sharpAdded(
        r.orders,
        r.orders.map((o, i) => (i === 0 ? { ...o, cond: { kind: 'load', op: 'ge', value: 0, to: 2 } } : o)),
      ),
    ).toBe(true);
    expect(JSON.stringify(r.orders)).toBe(before);
    expect(t.insertOrder(r.id, 1, b.id).ok).toBe(true);
  });
  it('すでに直角を含む路線も、直角を増やさない編集はできる', () => {
    const { t, a, b, c } = hub();
    const r = t.addRoute([a.id, c.id])!; // made before the rule
    expect(t.insertOrder(r.id, 1, b.id).ok).toBe(true);
  });
  it('番線の一部だけが緩くつながる駅では、先へ進める番線に入る', () => {
    const m = flat();
    const t = new Transit(m);
    const s = t.addStation(20, 20, { len: 4, tracks: 2, axis: 1, design: 0 }).stop!;
    // West: both tracks join gently. East: only the second track has a gentle way south
    track(
      m,
      [
        [10, 20],
        [20, 20],
      ],
      false,
    );
    track(
      m,
      [
        [18, 20],
        [19, 21],
        [20, 21],
      ],
      false,
    );
    track(
      m,
      [
        [23, 20],
        [30, 20],
        [30, 40],
      ],
      false,
    );
    track(
      m,
      [
        [23, 21],
        [25, 21],
        [28, 24],
        [28, 38],
        [30, 40],
        [30, 45],
      ],
      false,
    );
    const stops = [t.addStop(12, 20, 'rail')!, s, t.addStop(30, 43, 'rail')!];
    expect(t.planner.sharpSpots(ids(...stops)).size).toBe(0);
    expect(run(t, stops)).toEqual({ called: 3, sharp: 0 });
  });
});

describe('自動敷設と直角', () => {
  const bends = (m: GameMap, a: P, b: P) => {
    const p = autoRailPath(m, { x: a[0], y: a[1] }, { x: b[0], y: b[1] });
    return p && p.slice(1, -1).filter((q, i) => sharpTurn(p[i].d, q.d)).length;
  };
  it('壁をよけても、直角の線路を作らない', () => {
    const m = flat();
    for (let y = 10; y <= 30; y++) m.building.set(m.idx(25, y), 5);
    expect(bends(m, [18, 20], [32, 20])).toBe(0);
  });
  it('すでにある線路の端とも、緩くつながる', () => {
    const m = flat();
    track(
      m,
      [
        [10, 20],
        [30, 20],
      ],
      false,
    );
    const p = autoRailPath(m, { x: 30, y: 20 }, { x: 30, y: 40 })!;
    for (let i = 0; i + 1 < p.length; i++) connectRail(m, p[i].x, p[i].y, p[i].d);
    expect(findPath(m, m.idx(10, 20), m.idx(30, 40), true)).not.toBeNull();
  });
});
