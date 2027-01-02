import { centerTile, centerTiles, sidingTiles } from '../../shared/world/vehicleCenter';
import { type ShedPlace, shedPlace } from './depotShed';
import { FrontOverlay } from './frontOverlay';
import { viaductsInFront } from './viaductFront';
import { FRAME_BUDGET } from './frameBudget';
import { PerfStat } from './perfStat';
import { StationSprites, type UpperPart, stationSpritesReady } from './stationSprites';
import { AlphaFilter, Container, Graphics, Sprite, Texture, type Renderer } from 'pixi.js';
import { AIR_ALT, CAR_LEN, type Transit, WAIT_CAP, trainLen } from '../../shared/sim/network/transit';
import type { TrainPoint } from '../../shared/sim/network/types';
import { drawBridgeTile } from './drawTile';
import { modelOf } from '../../shared/data/models';
import { LEVEL_PX } from '../../shared/world/constants';
import type { GameMap } from '../../shared/world/gameMap';
import { CONN, DX, DX8, DY, DY8 } from '../../shared/world/directions';
import { SPAN_VIADUCT, viaductLevel } from '../../shared/world/spans';
import { type StopQueue, roadShape, stopLayout } from '../../shared/sim/network/stopForm';
import { type StationInfo, allStationTiles, designParts, isKitDesign, stationParts, stationTiles } from '../../shared/world/stations';
import { GHOST_BUILDING_ALPHA, type View } from './chunkRenderer';
import type { IndustrySites } from './industrySprites';
import { AIR_SCALE, BUS_SCALE, setVehicleSmoothing, trainFrame, vehicleFrame } from './vehicleSprites';
import { type Facility, isSpriteFacility } from '../../shared/world/facilities';
import { dir8, loadTransitSprites, mulColor, shedFrameName, transitFrame, transitSpritesReady } from './transitSprites';

const shade = (c: number, k: number) => {
  const r = Math.min(255, ((c >> 16) & 255) * k) | 0;
  const g = Math.min(255, ((c >> 8) & 255) * k) | 0;
  const b = Math.min(255, (c & 255) * k) | 0;
  return (r << 16) | (g << 8) | b;
};

/** The layer that draws stops, stations, vehicles, trains, and aircraft (world coordinates, above the chunks) */
/** Unit vectors of the 8 drawing directions */
const S2 = Math.SQRT1_2;
const DIRS: [number, number][] = [
  [1, 0],
  [S2, S2],
  [0, 1],
  [-S2, S2],
  [-1, 0],
  [-S2, -S2],
  [0, -1],
  [S2, -S2],
];
const dirIndex = (dx: number, dy: number) => (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) & 7;

/**
 * The layer that draws stops, stations, vehicles, trains, and aircraft (world coordinates, above the chunks).
 * Static things such as stations and signals (infra) are redrawn only at 4 Hz or when the view leaves the drawn area,
 * and vehicles are drawn as sprites of textures built once per "model, color, direction" (polygons are not rebuilt every frame).
 */
/** The parts of the static redraw, one per frame: stops and stations, large facilities, depots and signals, and the front/back computation */
const PHASES = 5;
/** Height of a depot shed's walls, and of its roof above them (px): a bus or a train fits under it */
const SHED_H = 18;
const SHED_ROOF = 5;
/** The colour of stops and entrances of no company (and the roof of a stop before v3), and of a selected thing */
const DEFAULT_STOP = 0x2f7dd1;
const SELECTED = 0xff9a2f;
/** Seconds a crossing's bars take to go down or up */
const GATE_SEC = 0.8;

/** Sprites of one part of the static redraw, reused from one redraw to the next (begin, take one per thing, end hides the rest) */
class StaticSprites {
  readonly c = new Container();
  private list: Sprite[] = [];
  private used = 0;
  constructor() {
    this.c.sortableChildren = true;
  }
  begin(): void {
    this.used = 0;
  }
  take(): Sprite {
    let sp = this.list[this.used];
    if (!sp) {
      sp = new Sprite();
      this.c.addChild(sp);
      this.list.push(sp);
    }
    this.used++;
    sp.visible = true;
    return sp;
  }
  end(): void {
    for (let i = this.used; i < this.list.length; i++) this.list[i].visible = false;
  }
  clear(): void {
    this.begin();
    this.end();
  }
}

/** A person waiting, drawn every frame among the vehicles (the kind of person and the way they face are decided by their number) */
interface Waiting {
  u: number;
  v: number;
  lvl: number;
  z: number;
  k: number;
  f: number;
}

export class TransitLayer {
  readonly g = new Container();
  private infra = new Graphics();
  /** The large facilities and the depots (with signals) are drawn on their own layers, in this order after the stops, so that each can be redrawn in a different frame */
  private infraRail = new Graphics();
  private infraFac = new Graphics();
  private infraDep = new Graphics();
  /** The sprites of the static redraw (tools/transit-3d): bus stops, subway entrances, and depots with signals, each above its Graphics layer */
  private stopSpr = new StaticSprites();
  private railSpr = new StaticSprites();
  private depSpr = new StaticSprites();
  /** People waiting at bus stops and at stations and airports (filled by the static redraw, drawn every frame) */
  private crowdRoad: Waiting[] = [];
  private crowdRail: Waiting[] = [];
  private crowdOut: Waiting[] = this.crowdRoad;
  /** Signal heads of the last static redraw: their lit lamp is put every frame, so a change of aspect does not redraw the signal */
  private sigHeads: { node: number; u: number; v: number; lvl: number; f: number }[] = [];
  /** Crossing -> how far its bars are down (0 up .. 1 down), moved every frame toward down while the server says it is closed */
  private gates = new Map<number, number>();
  private gatesAt = 0;
  private spritesAsked = false;
  /** The colour of a company (its stops' roofs); undefined = unknown (the default blue) */
  private colorOf: (owner: number) => number | undefined = () => undefined;
  private veh = new Container();
  private air = new Graphics();
  /** The selected vehicle's path (arrows) */
  private routeG = new Graphics();
  /** Ground shadows of aircraft (drawn below vehicles) */
  private shad = new Graphics();
  /** Drawing target of box() and the like (normally infra. Temporarily swapped while building a vehicle texture) */
  private gfx: Graphics = this.infra;
  private sprites: Sprite[] = [];
  private spritesUsed = 0;
  /** Town buildings in front of stations and depots (redrawn over the station so the front/back order is right) */
  private front: FrontOverlay;
  /** Stations of the new design (sprites). The ground is below trains, roofs and the like above trains */
  private stations = new StationSprites();
  /** Station roofs and buildings (drawn above vehicles, so trains appear to go under the roof) */
  private roofG = new Graphics();
  private texCache = new Map<string, { tex: Texture; ax: number; ay: number }>();
  private infraView: View | null = null;
  /** Times of the parts of draw (ms), shown in the debug panel: static drawing, front/back computation, vehicles, and the buildings redrawn in front */
  readonly perf = {
    roads: new PerfStat(),
    rails: new PerfStat(),
    facs: new PerfStat(),
    depots: new PerfStat(),
    front: new PerfStat(),
    veh: new PerfStat(),
    overlay: new PerfStat(),
  };
  private infraAt = 0;
  /** The static redraw in progress: the area, the selection, the next part to draw (PHASES = done), and whether the front/back computation is due */
  private pendView: View | null = null;
  private pendHighlight = new Set<number>();
  private phase = PHASES;
  private pendFront = false;
  private pendFrontKey = '';
  private frontSteps: Generator<void, void, void> | null = null;
  /** The area, structure key, and time of the last front/back computation (see draw) */
  private frontView: View | null = null;
  private frontKey = '';
  private frontAt = 0;
  /** Seconds since the last redraw (for the animation of people appearing and disappearing) */
  private shownDt = 0;
  private infraVer = -1;
  private infraKey = '';
  /** Underground view on: only the underground stops, depots and trains are drawn (and none of the surface ones). Off: the underground ones are hidden */
  underground = false;
  /** Buildings are see-through (see ChunkRenderer.seeThrough): the large facilities are faded, and no building is redrawn in front */
  seeThrough = false;
  /** While a rail route is being made, stops and trains of both worlds are drawn (the stations to click may be underground or on the surface) */
  showAll = false;

  /** Where the stairs of a subway station come up: its middle, or another of its tiles if a surface rail runs over the middle. null if rails cover it all */
  private entranceTile(s: import('../../shared/sim/network/transit').Stop): [number, number] | null {
    const m = this.map;
    const free = ([x, y]: [number, number]) => !m.rail.get(m.idx(x, y));
    if (free([s.x, s.y])) return [s.x, s.y];
    return (s.station ? allStationTiles(s).find(free) : undefined) ?? null;
  }

  /** For each stop, the number of people currently drawn (they increase and decrease smoothly to follow the waiting count) */
  private shown = new Map<number, number>();
  private shownAt = 0;

  constructor(
    private map: GameMap,
    private transit: Transit,
    private renderer: Renderer | null = null,
  ) {
    this.front = new FrontOverlay(map, transit);
    this.veh.sortableChildren = true;
    this.g.addChild(
      this.stations.ground,
      this.infra,
      this.stopSpr.c,
      this.infraRail,
      this.railSpr.c,
      this.infraFac,
      this.infraDep,
      this.depSpr.c,
      this.shad,
      this.veh,
      this.roofG,
      this.stations.objects,
      this.front.container,
      this.air,
      this.routeG,
    );
  }

  private daylight = 0xffffff;

  /** Industry sites, so their tall parts are redrawn over the vehicles and stations behind them (worlds with industry only) */
  setIndustries(sites: IndustrySites | null): void {
    this.front.industries = sites;
  }

  /** Where the colour of a company comes from (the roofs of its bus stops) */
  setCompanyColors(colorOf: (owner: number) => number | undefined): void {
    this.colorOf = colorOf;
  }

  private stopColor(s: { owner?: number }): number {
    const c = s.owner ? this.colorOf(s.owner) : undefined;
    return c ?? DEFAULT_STOP;
  }

  /** Put a frame of the transit atlas on a static layer at (u,v,lvl). false when the atlas is not loaded (then the caller draws boxes) */
  private placeStatic(pool: StaticSprites, name: string, u: number, v: number, lvl: number, tint = 0xffffff, z = 0): boolean {
    const e = transitFrame(name);
    if (!e) return false;
    const sp = pool.take();
    sp.texture = e.tex;
    sp.anchor.set(e.ax, e.ay);
    sp.scale.set(e.sc);
    sp.tint = tint;
    sp.position.set(this.wx(u, v), this.wy(u, v, lvl));
    sp.zIndex = (u + v) * 64 + z;
    return true;
  }

  /** Put a frame of the transit atlas among the vehicles. tint = its own colour (multiplied by the daylight); light = a lamp, not darkened at night */
  private putFrame(name: string, u: number, v: number, lvl: number, zBias = 0, lift = 0, tint?: number, light = false): boolean {
    const e = transitFrame(name);
    if (!e) return false;
    this.putTex(e, u, v, lvl, zBias, lift, e.sc);
    const sp = this.sprites[this.spritesUsed - 1];
    if (light) sp.tint = tint ?? 0xffffff;
    else if (tint !== undefined) sp.tint = mulColor(this.daylight, tint);
    return true;
  }

  /** Colour of the light at this time of day (see Daylight). The vehicles are tinted one by one, not their layer: their lamps (added later) are not tinted */
  setDaylight(tint: number): void {
    if (tint === this.daylight) return;
    this.daylight = tint;
    for (const c of this.g.children) if (c !== this.veh) c.tint = tint;
  }

  /**
   * Draw the selected vehicle's path joined with arrows. legs[0] is the leg it is heading for now (thick), the rest are planned (thin). stops are the tiles of the stopping stops. null clears it.
   */
  setRoute(legs: number[][] | null, color = 0xffd24a, stops: number[] = [], reserved: number[] = []): void {
    const g = this.routeG;
    g.clear();
    if (!legs) return;
    const P = (i: number): [number, number] => {
      const x = this.map.xOf(i);
      const y = this.map.yOf(i);
      return [this.wx(x + 0.5, y + 0.5), this.wy(x + 0.5, y + 0.5, this.map.isOverNode(i) ? this.map.overLevel(this.map.tileOf(i)) : this.map.surfaceLevel(x, y), 3)];
    };
    // Reserved blocks (the range other trains cannot enter) as a green band
    if (reserved.length > 1) {
      const rp: number[] = [];
      for (const i of reserved) {
        const [x, y] = P(i);
        rp.push(x, y);
      }
      g.poly(rp, false).stroke({ width: 11, color: 0x35d36a, alpha: 0.45, join: 'round', cap: 'round' });
    }
    legs.forEach((leg, li) => {
      if (leg.length < 2) return;
      const pts = leg.map(P);
      const main = li === 0;
      const poly: number[] = [];
      for (const [x, y] of pts) poly.push(x, y);
      g.poly(poly, false).stroke({ width: main ? 8 : 6, color: 0x000000, alpha: 0.35, join: 'round', cap: 'round' });
      g.poly(poly, false).stroke({ width: main ? 4.5 : 3, color, alpha: main ? 0.95 : 0.7, join: 'round', cap: 'round' });
      // Arrowheads in the direction of travel (every few tiles)
      for (let i = 2; i < pts.length - 1; i += 3) {
        const [x0, y0] = pts[i - 1];
        const [x1, y1] = pts[i + 1];
        const dx = x1 - x0;
        const dy = y1 - y0;
        const L = Math.hypot(dx, dy) || 1;
        const ux = dx / L;
        const uy = dy / L;
        const [cx, cy] = pts[i];
        const a = main ? 8 : 6;
        g.poly([cx + ux * a, cy + uy * a, cx - ux * a * 0.6 - uy * a * 0.8, cy - uy * a * 0.6 + ux * a * 0.8, cx - ux * a * 0.6 + uy * a * 0.8, cy - uy * a * 0.6 - ux * a * 0.8])
          .fill({ color, alpha: main ? 1 : 0.8 })
          .stroke({ width: 1.5, color: 0x000000, alpha: 0.5 });
      }
    });
    // Markers for the stopping stops
    stops.forEach((idx, k) => {
      const [x, y] = P(idx);
      g.circle(x, y, 7).fill({ color: 0xffffff, alpha: 0.95 }).stroke({ width: 2, color: 0x000000, alpha: 0.7 });
      void k;
    });
  }

  /** Continuous tile coordinates (U,V) + height -> world coordinates */
  private wx = (u: number, v: number) => (u - v) * 32;
  private wy = (u: number, v: number, lvl: number, z = 0) => (u + v) * 16 - lvl * LEVEL_PX - z;

  /** An oriented box. (cu,cv) = centre, (ax,ay) = unit vector of the long axis, len/wid = ratios in tiles, h = height in px, z0 = height of the bottom */
  private box(cu: number, cv: number, lvl: number, ax: number, ay: number, len: number, wid: number, h: number, color: number, z0 = 0, alpha = 1): void {
    const g = this.gfx;
    const bx = -ay;
    const by = ax;
    const pts = [
      [cu + (ax * len) / 2 + (bx * wid) / 2, cv + (ay * len) / 2 + (by * wid) / 2],
      [cu + (ax * len) / 2 - (bx * wid) / 2, cv + (ay * len) / 2 - (by * wid) / 2],
      [cu - (ax * len) / 2 - (bx * wid) / 2, cv - (ay * len) / 2 - (by * wid) / 2],
      [cu - (ax * len) / 2 + (bx * wid) / 2, cv - (ay * len) / 2 + (by * wid) / 2],
    ];
    for (let i = 0; i < 4; i++) {
      const [u0, v0] = pts[i];
      const [u1, v1] = pts[(i + 1) % 4];
      const mu = (u0 + u1) / 2 - cu;
      const mv = (v0 + v1) / 2 - cv;
      if (mu + mv <= 0) continue;
      g.poly([
        this.wx(u0, v0),
        this.wy(u0, v0, lvl, z0),
        this.wx(u1, v1),
        this.wy(u1, v1, lvl, z0),
        this.wx(u1, v1),
        this.wy(u1, v1, lvl, z0 + h),
        this.wx(u0, v0),
        this.wy(u0, v0, lvl, z0 + h),
      ]).fill({ color: shade(color, mu > mv ? 0.8 : 0.6), alpha });
    }
    g.poly(pts.flatMap(([u, v]) => [this.wx(u, v), this.wy(u, v, lvl, z0 + h)])).fill({ color, alpha });
  }

  /** Ground shadow (a flat box shifted toward +u+v of the vehicle) */
  private shadow(cu: number, cv: number, lvl: number, ax: number, ay: number, len: number, wid: number): void {
    this.box(cu + 0.05, cv + 0.05, lvl, ax, ay, len + 0.04, wid + 0.06, 0.2, 0x000000, 0, 0.28);
  }

  /** Wheels (two pairs, front and back, along the axis of travel) */
  private wheels(cu: number, cv: number, lvl: number, ax: number, ay: number, len: number, wid: number): void {
    const bx = -ay;
    const by = ax;
    for (const f of [-0.32, 0.32]) {
      for (const sd of [-0.5, 0.5]) {
        this.box(cu + ax * len * f + bx * wid * sd, cv + ay * len * f + by * wid * sd, lvl, ax, ay, 0.1, 0.05, 3.2, 0x1e1f22, 0);
      }
    }
  }

  /** Waiting count -> the target number of people to draw (proportional to the waiting count. The cap is the size of the facility) */
  private crowdTarget(s: import('../../shared/sim/network/transit').Stop, cap: number, perPerson: number): number {
    return Math.min(cap, Math.ceil(s.waiting / perPerson));
  }

  /** The number of people drawn now (they rise or fall toward the target by about 6 per second, so you can see people arriving and clearing) */
  private crowdShown(s: import('../../shared/sim/network/transit').Stop, target: number, dtSec: number): number {
    const cur = this.shown.get(s.id) ?? target;
    const step = Math.max(0.01, dtSec * 6);
    const next = cur < target ? Math.min(target, cur + step) : Math.max(target, cur - step);
    this.shown.set(s.id, next);
    return Math.round(next);
  }

  /** One person (body + head). The color is decided by the index */
  private person(u: number, v: number, lvl: number, z: number, idx: number, salt: number): void {
    const h = (idx * 2654435761 + salt * 40503) >>> 8;
    // With the sprites, people are drawn every frame among the vehicles (see drawCrowd)
    if (transitSpritesReady()) {
      this.crowdOut.push({ u, v, lvl, z, k: h % 12, f: (h >> 4) & 1 });
      return;
    }
    const colors = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf1c40f, 0x9b59b6, 0x34495e, 0xe67e22, 0xecf0f1];
    const c = colors[h % colors.length];
    this.box(u, v, lvl, 1, 0, 0.07, 0.07, 7.5, c, z);
    this.box(u, v, lvl, 1, 0, 0.056, 0.056, 3.2, 0xf1c9a5, z + 7.5);
  }

  /** A compact classic bus stop whose shelter follows the road connection pattern. */
  private drawBusStop(s: import('../../shared/sim/network/transit').Stop, lvl: number, color: number, road: number): StopQueue | null {
    const x = s.x;
    const y = s.y;
    // A stop with a form the player picked (and a road that still fits it) is drawn by that form
    const lay = s.form ? stopLayout(s.form, road) : null;
    const sprites = transitSpritesReady();
    if (lay) {
      const sh = roadShape(road);
      const key = sh.shape === 'straight' ? `stop.${s.form}.${sh.axis}` : sh.shape === 'end' ? `stop.end.${sh.dir}` : '';
      if (sprites && this.placeStatic(this.stopSpr, key, x + 0.5, y + 0.5, lvl)) this.placeStatic(this.stopSpr, `${key}.roof`, x + 0.5, y + 0.5, lvl, color, 1);
      else for (const b of lay.boxes) this.box(x + b.cu, y + b.cv, lvl, b.ax, b.ay, b.len, b.wid, b.h, b.color === 'accent' ? color : b.color, b.z);
      return lay.queue;
    }
    const rc = road & 15;
    const count = [0, 1, 2, 3].filter((d) => rc & CONN(d)).length;
    const straightEW = rc === (CONN(1) | CONN(3));
    const straightNS = rc === (CONN(0) | CONN(2));
    let shelter: [number, number, number, number] | null = null;

    if (straightEW) shelter = [x + 0.5, y + 0.78, 1, 0];
    else if (straightNS) shelter = [x + 0.78, y + 0.5, 0, 1];
    else if (count === 2) {
      // Four corner variants: put the shelter in the outside corner.
      const corner = rc === (CONN(0) | CONN(1)) ? [0.22, 0.78] : rc === (CONN(1) | CONN(2)) ? [0.22, 0.22] : rc === (CONN(2) | CONN(3)) ? [0.78, 0.22] : [0.78, 0.78];
      shelter = [x + corner[0], y + corner[1], 1, 0];
    } else if (count === 3) {
      // T-junction variants: use the sidewalk on the missing arm.
      const missing = [0, 1, 2, 3].find((d) => !(rc & CONN(d))) ?? 0;
      shelter = missing === 0 ? [x + 0.5, y + 0.78, 1, 0] : missing === 1 ? [x + 0.22, y + 0.5, 0, 1] : missing === 2 ? [x + 0.5, y + 0.22, 1, 0] : [x + 0.78, y + 0.5, 0, 1];
    } else if (count === 4) {
      // A crossroad has no continuous shelter side; use a compact corner stop.
      shelter = [x + 0.78, y + 0.78, 1, 0];
    }

    if (shelter && sprites) {
      const [cu, cv, ax] = shelter;
      this.placeStatic(this.stopSpr, `stop.small.${ax ? 'x' : 'y'}`, cu, cv, lvl);
      this.placeStatic(this.stopSpr, `stop.small.${ax ? 'x' : 'y'}.roof`, cu, cv, lvl, color, 1);
    } else if (shelter) {
      const [cu, cv, ax, ay] = shelter;
      this.box(cu, cv, lvl, ax, ay, 0.58, 0.34, 2, 0x77736b);
      this.box(cu, cv, lvl, ax, ay, 0.5, 0.28, 2.5, 0x9b9a91, 2);
      this.box(cu - ay * 0.2, cv + ax * 0.2, lvl, ax, ay, 0.08, 0.28, 10, 0x4f5966, 2.5);
      this.box(cu + ay * 0.2, cv - ax * 0.2, lvl, ax, ay, 0.08, 0.28, 10, 0x4f5966, 2.5);
      this.box(cu, cv, lvl, ax, ay, 0.7, 0.42, 3, 0x315c88, 12.5);
      this.box(cu - ay * 0.09, cv + ax * 0.09, lvl, ax, ay, 0.4, 0.08, 2, 0x765335, 5);
    }

    // The sign follows the shelter; for a junction it stays in the selected
    // outer corner rather than being drawn over the road centre.
    const su = shelter ? shelter[0] + (shelter[2] ? 0.38 : 0.1) : x + 0.82;
    const sv = shelter ? shelter[1] - (shelter[3] ? 0.38 : 0.1) : y + 0.82;
    if (sprites) {
      this.placeStatic(this.stopSpr, 'stop.sign', su, sv, lvl);
      this.placeStatic(this.stopSpr, 'stop.sign.roof', su, sv, lvl, color, 1);
      return null;
    }
    this.box(su, sv, lvl, 1, 0, 0.06, 0.06, 20, 0x4a4a45);
    this.box(su, sv, lvl, 1, 0, 0.24, 0.18, 3, 0xe6e0c8, 20);
    this.box(su, sv, lvl, 1, 0, 0.22, 0.05, 2, color, 23);
    return null;
  }

  /** Draw large facilities (stadium, amusement park, mall, park) with boxes and shapes */
  private drawFacility(f: Facility, lvl: number, selected: boolean): void {
    const g = this.gfx;
    const { x0, y0, w, h } = f;
    const cx = x0 + w / 2;
    const cy = y0 + h / 2;
    const sel = selected ? 0xff9a2f : 0;
    const P = (u: number, v: number, z = 0): [number, number] => [this.wx(u, v), this.wy(u, v, lvl, z)];
    if (f.type === 'stadium') {
      const team = sel || 0x2f7dd1;
      this.box(cx, cy, lvl, 1, 0, w, h, 1, 0xb9b5ab); // plaza
      // Drawn in the order: back walls (north, west) -> the ground -> front walls (south, east)
      this.box(cx, y0 + 0.3, lvl, 1, 0, w - 0.2, 0.6, 15, 0xd9d6cf);
      this.box(x0 + 0.3, cy, lvl, 0, 1, h - 1.2, 0.6, 15, 0xd9d6cf);
      this.box(cx, cy, lvl, 1, 0, w - 1.7, h - 1.7, 2, 0x45a35c, 1); // pitch
      this.box(cx, cy, lvl, 1, 0, w - 1.7, 0.05, 2.3, 0xf4f4f4, 1);
      this.box(cx, cy, lvl, 1, 0, 0.9, 0.9, 2.3, 0x3d9150, 1);
      this.box(cx, y0 + h - 0.3, lvl, 1, 0, w - 0.2, 0.6, 15, 0xe4e1da);
      this.box(x0 + w - 0.3, cy, lvl, 0, 1, h - 1.2, 0.6, 15, 0xe4e1da);
      this.box(cx, y0 + h - 0.3, lvl, 1, 0, w - 0.2, 0.62, 2, team, 15);
      this.box(x0 + w - 0.3, cy, lvl, 0, 1, h - 1.2, 0.62, 2, team, 15);
      for (const [u, v] of [
        [x0 + 0.25, y0 + 0.25],
        [x0 + w - 0.25, y0 + 0.25],
        [x0 + 0.25, y0 + h - 0.25],
        [x0 + w - 0.25, y0 + h - 0.25],
      ]) {
        this.box(u, v, lvl, 1, 0, 0.1, 0.1, 34, 0x5a5f68);
        this.box(u, v, lvl, 1, 0, 0.3, 0.3, 3, 0xfff3b0, 34);
      }
    } else if (f.type === 'amusement') {
      this.box(cx, cy, lvl, 1, 0, w, h, 1, 0xe6d5c3); // plaza
      this.box(cx, y0 + 0.5, lvl, 1, 0, w - 0.4, 0.12, 1.5, 0xc9b8a6);
      // Tents (from the back)
      const tents: [number, number, number][] = [
        [x0 + 0.9, y0 + 0.9, 0xe74c3c],
        [x0 + w - 1.0, y0 + 0.9, 0x3498db],
        [x0 + 0.9, y0 + h - 1.0, 0xf1c40f],
      ];
      for (const [u, v, c] of tents) {
        this.box(u, v, lvl, 1, 0, 0.9, 0.9, 9, 0xf3efe6);
        this.box(u, v, lvl, 1, 0, 1.0, 1.0, 3, c, 9);
        this.box(u, v, lvl, 1, 0, 0.5, 0.5, 4, shade(c, 1.15), 12);
      }
      // Carousel
      this.box(x0 + w - 1.2, y0 + h - 1.2, lvl, 1, 0, 1.3, 1.3, 2, 0xd1b48c);
      this.box(x0 + w - 1.2, y0 + h - 1.2, lvl, 1, 0, 0.12, 0.12, 12, 0xf5f0e6, 2);
      this.box(x0 + w - 1.2, y0 + h - 1.2, lvl, 1, 0, 1.3, 1.3, 2, 0xe84393, 14);
      // Ferris wheel: a big ring on screen (centre raised)
      const [wx, wy] = P(cx, y0 + 1.7, 0);
      const R = 30;
      const hubY = wy - 40;
      g.moveTo(wx - 14, wy)
        .lineTo(wx, hubY)
        .lineTo(wx + 14, wy)
        .stroke({ width: 3, color: 0x6b7280 });
      g.circle(wx, hubY, R).stroke({ width: 3, color: sel || 0xe74c3c });
      g.circle(wx, hubY, R * 0.5).stroke({ width: 1.5, color: 0xf1f5f9 });
      for (let a = 0; a < 6; a++) {
        const ang = (a * Math.PI) / 3;
        g.moveTo(wx, hubY)
          .lineTo(wx + Math.cos(ang) * R, hubY + Math.sin(ang) * R)
          .stroke({ width: 1.5, color: 0xf1f5f9 });
        g.circle(wx + Math.cos(ang) * R, hubY + Math.sin(ang) * R, 3.4).fill(([0xf1c40f, 0x3498db, 0xe74c3c, 0x2ecc71, 0x9b59b6, 0xe67e22] as number[])[a]);
      }
      g.circle(wx, hubY, 3.5).fill(0x374151);
    } else if (f.type === 'mall') {
      this.box(cx, cy, lvl, 1, 0, w, h, 0.8, 0x5a5d64); // parking lot
      for (let i = 0; i < w - 0.5; i += 0.6) this.box(x0 + 0.4 + i, y0 + h - 0.55, lvl, 0, 1, 0.5, 0.03, 1, 0xe9e9e9, 0.8);
      const cars = [0xe74c3c, 0x3498db, 0xecf0f1, 0xf1c40f, 0x2ecc71];
      for (let i = 0; i < 5; i++) this.box(x0 + 0.7 + i * 0.7, y0 + h - 0.3, lvl, 1, 0, 0.4, 0.2, 3, cars[i % 5], 0.8);
      this.box(cx, y0 + 1.1, lvl, 1, 0, w - 0.4, 1.9, 22, 0xe9e1d1); // main building
      this.box(cx, y0 + 1.1, lvl, 1, 0, w - 0.3, 2.0, 2, 0x8d8f96, 22);
      this.box(cx, y0 + 2.05, lvl, 1, 0, w - 0.5, 0.06, 6, sel || 0xd9514e, 14); // sign band
      this.box(cx, y0 + 2.08, lvl, 1, 0, 1.4, 0.06, 10, 0x7fb7e6, 1); // entrance glass
    } else if (f.type === 'department') {
      this.box(cx, cy, lvl, 1, 0, w, h, 0.8, 0xbdb7ab); // site
      this.box(cx, cy, lvl, 1, 0, w - 0.3, h - 0.3, 12, 0xe8dcc6); // low-rise part (sales floor)
      this.box(cx, cy, lvl, 1, 0, w - 0.2, h - 0.2, 2, 0x8d8f96, 12);
      this.box(cx, cy, lvl, 1, 0, w - 1.1, h - 1.1, 22, 0xd5c3a5, 14); // upper floors
      for (const z of [18, 24, 30]) this.box(cx, cy, lvl, 1, 0, w - 1.05, h - 1.05, 2.2, 0x6a8fb5, z);
      this.box(cx, cy, lvl, 1, 0, w - 1.0, h - 1.0, 2, sel || 0xc0392b, 36); // rooftop band
      this.box(cx, y0 + h - 0.2, lvl, 1, 0, w - 0.8, 0.3, 3, sel || 0xc0392b, 9); // entrance canopy
      this.box(cx, y0 + h - 0.17, lvl, 1, 0, 1.2, 0.06, 8, 0x7fb7e6, 0.8); // entrance glass
    } else if (f.type === 'hotel') {
      this.box(cx, cy, lvl, 1, 0, w, h, 0.8, 0x72c05c); // garden
      this.box(cx, cy, lvl, 1, 0, w - 0.9, h - 0.9, 40, 0xcfd8e6); // guest-room block
      for (const z of [6, 12, 18, 24, 30]) this.box(cx, cy, lvl, 1, 0, w - 0.85, h - 0.85, 2.6, 0x3b5f86, z);
      this.box(cx, cy, lvl, 1, 0, w - 0.8, h - 0.8, 3, sel || 0x8e44ad, 40);
      this.box(cx, y0 + h - 0.3, lvl, 1, 0, 1.4, 0.4, 3, sel || 0x8e44ad, 8); // porte-cochere
    } else {
      this.box(cx, cy, lvl, 1, 0, w, h, 0.8, 0x72c05c); // lawn
      this.box(cx, cy, lvl, 1, 0, w, 0.35, 1, 0xdcd2b8, 0.8); // garden path
      const [px, py] = P(x0 + w - 0.9, y0 + h - 0.9, 0);
      g.ellipse(px, py, 20, 10).fill(0x6cb6e3);
      g.ellipse(px, py, 20, 10).stroke({ width: 1.5, color: 0xdcd2b8 });
      for (const [u, v] of [
        [x0 + 0.5, y0 + 0.5],
        [x0 + 1.5, y0 + 0.4],
        [x0 + 0.5, y0 + 1.7],
        [x0 + w - 0.5, y0 + 0.6],
        [x0 + 1.8, y0 + h - 0.4],
      ]) {
        const [tx, ty] = P(u, v, 0);
        this.box(u, v, lvl, 1, 0, 0.08, 0.08, 8, 0x7a5a3a);
        g.circle(tx, ty - 13, 9).fill(0x3f9a58);
        g.circle(tx - 3, ty - 16, 5).fill(0x58b36e);
      }
    }
  }

  /** Waypoint: a small sign beside the track (just a marker for passing through) */
  /**
   * The surface entrance of an underground station: a concrete stairwell under a blue canopy, with a signpost beside it.
   * (The station itself is underground, so on the surface only this is seen.)
   */
  private drawEntrance(x: number, y: number, lvl: number, sel: boolean): void {
    const canopy = sel ? SELECTED : DEFAULT_STOP;
    if (transitSpritesReady()) {
      // The stairs open toward a road beside the tile (the one facing the viewer first), else toward the viewer
      const m = this.map;
      const d = [2, 1, 0, 3].find((k) => m.inBounds(x + DX[k], y + DY[k]) && m.road.get(m.idx(x + DX[k], y + DY[k]))) ?? 2;
      if (this.placeStatic(this.railSpr, `ent.${d}`, x + 0.5, y + 0.5, lvl)) {
        this.placeStatic(this.railSpr, `ent.${d}.roof`, x + 0.5, y + 0.5, lvl, canopy, 1);
        return;
      }
    }
    // The stairwell: a low concrete block with a dark opening on the front
    this.box(x + 0.5, y + 0.5, lvl, 1, 0, 0.56, 0.4, 9, 0x9aa0a8);
    this.box(x + 0.5, y + 0.64, lvl, 1, 0, 0.36, 0.14, 6, 0x15181d, 2);
    // The canopy on four posts
    for (const [du, dv] of [
      [0.24, 0.3],
      [0.76, 0.3],
      [0.24, 0.7],
      [0.76, 0.7],
    ])
      this.box(x + du, y + dv, lvl, 1, 0, 0.05, 0.05, 20, 0xc4c8ce);
    this.box(x + 0.5, y + 0.5, lvl, 1, 0, 0.66, 0.5, 3, canopy, 20);
    // The signpost: a blue plate with a white mark
    this.box(x + 0.12, y + 0.12, lvl, 1, 0, 0.04, 0.04, 30, 0xdde3ea);
    this.box(x + 0.12, y + 0.12, lvl, 1, 0, 0.22, 0.06, 11, canopy, 26);
    this.box(x + 0.12, y + 0.12, lvl, 1, 0, 0.12, 0.07, 5, 0xffffff, 29);
  }

  private drawWaypoint(x: number, y: number, lvl: number, col: number): void {
    this.box(x + 0.84, y + 0.16, lvl, 1, 0, 0.05, 0.05, 14, 0x3a3d44);
    this.box(x + 0.84, y + 0.16, lvl, 1, 0, 0.22, 0.22, 4, col === 0xff9a2f ? col : 0x6f8aa6, 14);
  }

  /**
   * A station (group of platforms). Each platform track has a line; between tracks is an island platform, and the two outer sides are side platforms.
   * Design (0..99) = 5 roofs x 5 color schemes x 4 station buildings (designParts in world/stations.ts)
   */
  private drawStation(s: import('../../shared/sim/network/transit').Stop, lvl: number, selected: boolean): void {
    const parts = stationParts(s);
    if (!parts.length) return this.drawStationPart(s, undefined, lvl, selected, true);
    // Each platform group is drawn on its own; the people waiting are drawn in the main one only
    parts.forEach((p, i) => this.drawStationPart(s, p, i === 0 ? lvl : this.map.surfaceLevel(p.x0, p.y0), selected, i === 0));
  }

  private drawStationPart(s: import('../../shared/sim/network/transit').Stop, part: StationInfo | undefined, lvl: number, selected: boolean, crowd: boolean): void {
    const m = this.map;
    let info = part;
    if (!info) {
      const alongX = !!(m.railAt(this.transit.nodeOf(s)) & (CONN(1) | CONN(3)));
      info = { axis: alongX ? 1 : 0, len: 1, tracks: 1, design: 6, x0: s.x, y0: s.y };
    }
    const { axis, len, tracks, x0, y0 } = info;
    // New designs (100+) are sprites. If not loaded, substitute the earlier drawing method
    const kitMode = isKitDesign(info.design) && stationSpritesReady();
    const { roof, palette, building } = designParts(isKitDesign(info.design) ? info.design % 100 : info.design);
    // A viaduct in front hides part of the station: its deck is drawn again among the vehicles, and the roofs join them so that the deck comes over both
    const decks = s.under ? [] : viaductsInFront(m, stationTiles(info));
    for (const k of decks) if (!(m.span.get(k) && this.transit.blocksBridge(k))) this.frontDecks.add(k); // (redrawing would cover a platform or a depot)
    if (kitMode) this.stations.add(info, lvl, selected, !!s.under, decks.length ? this.sortedRoofs : undefined);
    const col = selected ? 0xff9a2f : palette.roof;
    const ax = axis === 1 ? 1 : 0;
    const ay = axis === 1 ? 0 : 1;
    // Position i along the long axis (0..len), position w across the width (0..tracks; the centre of track t is t+0.5) -> tile coordinates
    const U = (i: number, w: number) => (axis === 1 ? x0 + i : x0 + w);
    const V = (i: number, w: number) => (axis === 1 ? y0 + w : y0 + i);
    const slabH = kitMode ? 3 : roof === 0 ? 3 : 5;
    // Where the roof is supported (0.34 from the track centre for outer platforms, between tracks for island platforms)
    const platW = (w: number) => (w === 0 ? 0.16 : w === tracks ? tracks - 0.16 : w);
    for (let w = 0; w <= tracks && !kitMode; w++) {
      const outer = w === 0 || w === tracks;
      for (let i = 0; i < len; i++) {
        this.box(U(i + 0.5, platW(w)), V(i + 0.5, platW(w)), lvl, ax, ay, 1, outer ? 0.16 : 0.5, slabH, palette.slab);
        if (roof !== 0) {
          // Edge on the track side (yellow line)
          const es = outer ? [w === 0 ? 0.23 : tracks - 0.23] : [w - 0.2, w + 0.2];
          for (const e of es) this.box(U(i + 0.5, e), V(i + 0.5, e), lvl, ax, ay, 1, 0.025, slabH + 0.4, 0xe9c33a);
        }
      }
    }
    // People waiting on the platform: increase and decrease with the waiting count (scattered along the length by the golden ratio)
    if (crowd && this.shownDt >= 0 && s.waiting >= 0) {
      const n = this.crowdShown(s, this.crowdTarget(s, Math.max(6, len * (tracks + 1) * 3), 6), this.shownDt);
      for (let i = 0; i < n; i++) {
        const w = i % (tracks + 1);
        const along = ((i * 0.6180339887) % 1) * Math.max(0.3, len - 0.4) + 0.2;
        const jitter = (((i * 7919 + s.id * 31) % 11) - 5) * 0.009;
        this.person(U(along, platW(w) + jitter), V(along, platW(w) + jitter), lvl, slabH, i, s.id);
      }
    }
    if (kitMode) return; // for sprite stations the roof and station building are part of the tile art
    // From here, roofs and station buildings: drawn on the layer above vehicles
    const gfxBefore = this.gfx;
    this.gfx = this.roofG;
    const mid = len / 2;
    const pillar = (i: number, w: number, h: number) => this.box(U(i, platW(w)), V(i, platW(w)), lvl, ax, ay, 0.05, 0.05, h, palette.post, slabH);
    if (roof === 0) {
      // No roof: a small roofed waiting shelter on the outer platforms
      this.box(U(mid, 0.16), V(mid, 0.16), lvl, ax, ay, 0.7, 0.16, 3, 0x8b6f4e, slabH + 8);
      this.box(U(mid, 0.16), V(mid, 0.16), lvl, ax, ay, 0.7, 0.2, 1.2, col, slabH + 11);
    } else if (roof === 1 || roof === 2) {
      // Partial roof (central 60%) / full-length roof: an eave and posts on each platform
      const from = roof === 1 ? Math.max(0, Math.floor(len * 0.2)) : 0;
      const to = roof === 1 ? Math.max(from + 1, Math.ceil(len * 0.8)) : len;
      for (let w = 0; w <= tracks; w++) {
        const outer = w === 0 || w === tracks;
        for (let i = from; i < to; i++) if ((i - from) % 3 === 0) pillar(i + 0.5, w, 15);
        this.box(U((from + to) / 2, platW(w)), V((from + to) / 2, platW(w)), lvl, ax, ay, to - from, outer ? 0.3 : 0.62, 1.6, col, slabH + 15);
        if (roof === 2) this.box(U((from + to) / 2, platW(w)), V((from + to) / 2, platW(w)), lvl, ax, ay, to - from, outer ? 0.34 : 0.66, 0.8, palette.post, slabH + 14.2);
      }
    } else if (roof === 3) {
      // Big glass roof: a translucent roof and beams over everything
      for (let i = 0; i <= len; i += 3) for (let w = 0; w <= tracks; w++) pillar(Math.min(i + 0.5, len - 0.5), w, 20);
      this.box(U(mid, tracks / 2), V(mid, tracks / 2), lvl, ax, ay, len, tracks + 0.1, 2, 0x9ccbe6, slabH + 20, 0.5);
      this.box(U(mid, tracks / 2), V(mid, tracks / 2), lvl, ax, ay, len, 0.12, 3, col, slabH + 22);
    } else {
      // Arched roof: a rounded roof of stacked tiers covers everything
      for (let i = 0; i <= len; i += 4) for (const w of [0, tracks]) pillar(Math.min(i + 0.5, len - 0.5), w, 17);
      const W = tracks + 0.1;
      this.box(U(mid, tracks / 2), V(mid, tracks / 2), lvl, ax, ay, len, W, 1.6, col, slabH + 17, 0.72);
      this.box(U(mid, tracks / 2), V(mid, tracks / 2), lvl, ax, ay, len, W * 0.75, 1.6, shade(col, 1.08), slabH + 18.6, 0.72);
      this.box(U(mid, tracks / 2), V(mid, tracks / 2), lvl, ax, ay, len, W * 0.45, 1.6, shade(col, 1.16), slabH + 20.2, 0.72);
    }
    // Station building (outside the platforms, set toward the end)
    if (building > 0) {
      const bl = building === 1 ? 0.5 : building === 2 ? Math.min(2, len) : Math.min(3.2, len);
      const bw = building === 1 ? 0.22 : building === 2 ? 0.28 : 0.38;
      const bh = building === 1 ? 9 : building === 2 ? 12 : 16;
      const bi = bl / 2 + 0.05;
      this.box(U(bi, -0.15), V(bi, -0.15), lvl, ax, ay, bl, bw, bh, palette.wall, 0);
      this.box(U(bi, -0.15), V(bi, -0.15), lvl, ax, ay, bl + 0.1, bw + 0.05, 2, palette.bldRoof, bh);
      if (building === 3) this.box(U(bi, -0.15), V(bi, -0.15), lvl, ax, ay, 0.16, 0.16, 8, shade(palette.wall, 0.9), bh + 2); // clock tower
    }
    this.gfx = gfxBefore;
  }

  draw(view: View, highlight: Set<number>): void {
    if (!this.spritesAsked) {
      // The atlas is read when the layer is first drawn; until then (and if it fails) the boxes are drawn. Loaded, the static part is redrawn with it
      this.spritesAsked = true;
      void loadTransitSprites().then((ok) => {
        if (ok) this.infraVer = -1;
      });
    }
    this.air.clear();
    this.shad.clear();
    // The buildings redrawn in front of stations and depots belong to the surface: in the underground view (where the surface is a grey ghost) they
    // would show up in full colour around every station, so they are hidden there
    this.front.container.visible = !this.underground && !this.seeThrough;
    if (this.seeThrough !== !!this.infraFac.filters?.length) this.infraFac.filters = this.seeThrough ? [new AlphaFilter({ alpha: GHOST_BUILDING_ALPHA })] : [];
    // Underground, station roofs are see-through, so that the trains standing at the platforms can be seen
    this.stations.objects.alpha = this.roofG.alpha = this.underground ? 0.55 : 1;
    setVehicleSmoothing(view.zoom);
    if (view.zoom < 0.12) {
      this.infra.clear();
      this.infraRail.clear();
      this.infraFac.clear();
      this.infraDep.clear();
      this.roofG.clear();
      for (const p of [this.stopSpr, this.railSpr, this.depSpr]) p.clear();
      this.crowdRoad.length = this.crowdRail.length = 0;
      this.sigHeads = [];
      this.infraView = null;
      this.frontSteps = null;
      this.phase = PHASES;
      this.hideSprites(0);
      this.front.clear();
      this.stations.clear();
      return;
    }
    // The static part is redrawn only when the view leaves the drawn area, the structure changes, the selection changes, or 1 s passes
    const now = performance.now();
    const key = [...highlight].join(',') + (this.underground ? 'u' : '') + (this.showAll ? 'a' : '') + (this.seeThrough ? 's' : '');
    const iv = this.infraView;
    const inside = iv && view.zoom === iv.zoom && view.left >= iv.left && view.right <= iv.right && view.top >= iv.top && view.bottom <= iv.bottom;
    if (!inside || (now - this.infraAt > 1000 && this.phase >= PHASES) || this.infraVer !== this.transit.version || key !== this.infraKey) {
      const w = view.right - view.left;
      const h = view.bottom - view.top;
      // The drawn area is the view plus 30% on each side (a wider margin means 4x the area drawn, which made each redraw slow)
      const wide: View = { left: view.left - w * 0.3, right: view.right + w * 0.3, top: view.top - h * 0.3, bottom: view.bottom + h * 0.3, zoom: view.zoom };
      this.shownDt = Math.min(1, (now - this.shownAt) / 1000);
      this.shownAt = now;
      // The static part is drawn in several frames (stops, then facilities, then depots, then the front/back computation), so no single frame takes all of it
      this.pendView = wide;
      this.pendHighlight = new Set(highlight);
      this.phase = 0;
      // Which buildings stand in front of stations, depots, and facilities changes only with the structure, the view, or town growth: not at every redraw
      const frontKey = `${this.transit.version}|${this.map.facilityVer}|${key}`;
      const fv = this.frontView;
      const frontInside = fv && view.zoom === fv.zoom && view.left >= fv.left && view.right <= fv.right && view.top >= fv.top && view.bottom <= fv.bottom;
      this.frontSteps = null; // a computation still running is for an older area: start over
      this.pendFront = !frontInside || frontKey !== this.frontKey || now - this.frontAt > 2000;
      this.pendFrontKey = frontKey;
      this.infraView = wide;
      this.infraAt = now;
      this.infraVer = this.transit.version;
      this.infraKey = key;
    }
    if (this.phase < PHASES) {
      const ph = this.phase;
      this.phase++;
      this.runPhase(ph);
    }
    const t2 = performance.now();
    this.drawVehicles(view, highlight);
    const t3 = performance.now();
    if (this.seeThrough) this.front.clear();
    else this.front.render();
    this.perf.veh.add(t3 - t2);
    this.perf.overlay.add(performance.now() - t3);
  }

  /** Draw one part of the static redraw (see PHASES). The front/back computation (the last part) takes as many frames as it needs, a few ms each */
  private runPhase(phase: number): void {
    const view = this.pendView;
    if (!view) return;
    const t0 = performance.now();
    if (phase === 4) {
      if (!this.pendFront) return;
      this.frontSteps ??= this.front.computeStaticSteps(view);
      while (performance.now() - t0 < FRAME_BUDGET.frontStepMs) {
        if (this.frontSteps.next().done) {
          this.frontSteps = null;
          this.phase = PHASES; // finished
          this.frontView = view;
          this.frontKey = this.pendFrontKey;
          this.frontAt = performance.now();
          break;
        }
      }
      if (this.frontSteps) this.phase = 4; // not finished: come back next frame
      this.perf.front.add(performance.now() - t0);
      return;
    }
    if (phase === 0) {
      this.infra.clear();
      this.gfx = this.infra;
      this.stopSpr.begin();
      this.crowdRoad.length = 0;
      this.crowdOut = this.crowdRoad;
      this.drawInfraStops(view, this.pendHighlight, true);
      this.stopSpr.end();
      this.perf.roads.add(performance.now() - t0);
    } else if (phase === 1) {
      this.infraRail.clear();
      this.roofG.clear();
      this.gfx = this.infraRail;
      this.railSpr.begin();
      this.crowdRail.length = 0;
      this.crowdOut = this.crowdRail;
      this.drawInfraStops(view, this.pendHighlight, false);
      this.railSpr.end();
      this.perf.rails.add(performance.now() - t0);
    } else if (phase === 2) {
      this.infraFac.clear();
      this.gfx = this.infraFac;
      this.drawInfraFacilities(view, this.pendHighlight);
      this.perf.facs.add(performance.now() - t0);
    } else {
      this.infraDep.clear();
      this.gfx = this.infraDep;
      this.depSpr.begin();
      this.sigHeads = [];
      this.drawInfraDepots(view, this.pendHighlight);
      this.depSpr.end();
      this.perf.depots.add(performance.now() - t0);
    }
    this.gfx = this.infra;
  }

  private inViewOf(view: View): (wx: number, wy: number) => boolean {
    const margin = 160;
    return (wx, wy) => wx > view.left - margin && wx < view.right + margin && wy > view.top - margin * 2 && wy < view.bottom + margin;
  }

  /** roads = the bus stops; otherwise the stations (rail) and airports */
  private drawInfraStops(view: View, highlight: Set<number>, roads: boolean): void {
    const m = this.map;
    const inView = this.inViewOf(view);
    if (!roads) {
      this.stations.begin();
      this.frontDecks.clear();
      this.sortedRoofs = [];
    }
    for (const s of this.transit.stops.values()) {
      if ((s.kind === 'road') !== roads) continue;
      const under = !!s.under;
      // On the surface, an underground station shows only its entrance (the stairs down)
      const entranceOnly = under && !this.underground && !this.showAll;
      if (!entranceOnly && !this.showAll && under !== this.underground) continue;
      const wx = this.wx(s.x + 0.5, s.y + 0.5);
      const wy = this.wy(s.x + 0.5, s.y + 0.5, 0);
      if (!inView(wx, wy)) continue;
      const lvl = m.surfaceLevel(s.x, s.y);
      if (entranceOnly) {
        const at = this.entranceTile(s);
        if (at) this.drawEntrance(at[0], at[1], m.surfaceLevel(at[0], at[1]), highlight.has(s.id));
        continue;
      }
      if (s.waiting >= 1) {
        // Waiting-count bar: green -> yellow -> red
        const r = Math.min(1, s.waiting / (WAIT_CAP[s.kind] * 0.5));
        this.box(s.x + 0.14, s.y + 0.86, lvl, 1, 0, 0.1, 0.1, 4 + r * 34, r < 0.34 ? 0x4bd36a : r < 0.67 ? 0xf2c230 : 0xe5483a);
      }
      const sel = highlight.has(s.id);
      const col = sel ? 0xff9a2f : 0x2f7dd1;
      if (s.kind === 'road') {
        const queue = this.drawBusStop(s, lvl, sel ? SELECTED : this.stopColor(s), m.road.get(s.idx));
        // People waiting at a bus stop (lined up on the sidewalk)
        const n = this.crowdShown(s, this.crowdTarget(s, 10, 4), this.shownDt);
        for (let i = 0; i < n; i++) {
          if (queue)
            this.person(
              s.x + queue.u + (i % 5) * queue.du - Math.floor(i / 5) * queue.dv * 1.2,
              s.y + queue.v + (i % 5) * queue.dv + Math.floor(i / 5) * queue.du * 1.2,
              lvl,
              2.5,
              i,
              s.id,
            );
          else this.person(s.x + 0.52 + (i % 5) * 0.085, s.y + 0.08 + Math.floor(i / 5) * 0.1, lvl, 0, i, s.id);
        }
      } else if (s.kind === 'rail') {
        if (s.waypoint) this.drawWaypoint(s.x, s.y, lvl, col);
        else this.drawStation(s, lvl, sel);
      } else {
        this.box(s.x + 0.5, s.y + 0.5, lvl, 1, 0, 0.1, 0.1, 40, col, 24);
        // People waiting in front of an airport terminal
        const n = this.crowdShown(s, this.crowdTarget(s, 14, 12), this.shownDt);
        for (let i = 0; i < n; i++) this.person(s.x + 0.12 + (i % 7) * 0.11, s.y + 0.86 + Math.floor(i / 7) * 0.08, lvl, 0, i, s.id);
      }
    }

    if (!roads) this.stations.end();
  }

  private drawInfraFacilities(view: View, highlight: Set<number>): void {
    const m = this.map;
    const inView = this.inViewOf(view);
    // Large facilities
    // Draw from the back (so the plaza or garden of a front facility does not overlap the building of a facility behind it. In order of smallest x+y of the front corner)
    const visFacs: Facility[] = [];
    for (const f of m.facilities) {
      if (isSpriteFacility(f)) continue; // drawn as sprites (on the chunk side)
      const cx = f.x0 + f.w / 2;
      const cy = f.y0 + f.h / 2;
      if (!inView(this.wx(cx, cy), this.wy(cx, cy, 0))) continue;
      visFacs.push(f);
    }
    visFacs.sort((a, b) => a.x0 + a.w + a.y0 + a.h - (b.x0 + b.w + b.y0 + b.h));
    // (Large facilities are on the surface too: not drawn in the underground view)
    if (!this.underground) for (const f of visFacs) this.drawFacility(f, m.levelAt(f.x0, f.y0), highlight.has(-100000 - f.id));
  }

  private drawInfraDepots(view: View, highlight: Set<number>): void {
    const m = this.map;
    const inView = this.inViewOf(view);
    // Depots: draw a garage beside the road/rail/airport tile
    for (const d of this.transit.depots.values()) {
      if (!this.showAll && !!d.under !== this.underground) continue;
      if (d.center) {
        this.drawCenter(d, m, inView, highlight.has(-d.id));
        continue;
      }
      if (this.shedFor(d)) continue; // drawn among the vehicles (see drawSheds)
      if (!inView(this.wx(d.x + 0.5, d.y + 0.5), this.wy(d.x + 0.5, d.y + 0.5, 0))) continue;
      const lvl = m.surfaceLevel(d.x, d.y);
      const sel = highlight.has(-d.id);
      const roof = sel ? 0xff9a2f : d.kind === 'rail' ? 0x5d7a99 : d.kind === 'air' ? 0x8896a6 : 0x6a8a6a;
      // A depot on an airport's hangar tile: the hangar is already a building on the ground; only mark it when selected
      if (d.kind === 'air' && m.air.get(d.idx) === 6) {
        if (sel) this.box(d.x + 0.5, d.y + 0.5, lvl, 1, 0, 0.9, 0.9, 16, roof, 15);
        continue;
      }
      // Long axis: the direction of the road/rail (the u direction for east-west, the v direction for north-south)
      const bits = d.kind === 'road' ? m.road.get(d.idx) : m.railAt(this.transit.nodeOf(d));
      const alongX = d.kind === 'air' ? true : !!(bits & (CONN(1) | CONN(3))) && !(bits & (CONN(0) | CONN(2)));
      const ax = alongX ? 1 : 0;
      const ay = alongX ? 0 : 1;
      const kind = d.kind === 'rail' ? 'r' : d.kind === 'air' ? 'a' : 'b';
      if (this.placeStatic(this.depSpr, `dep.${kind}.${alongX ? 'x' : 'y'}`, d.x + 0.5, d.y + 0.5, lvl)) {
        this.placeStatic(this.depSpr, `dep.${kind}.${alongX ? 'x' : 'y'}.roof`, d.x + 0.5, d.y + 0.5, lvl, roof, 1);
        continue;
      }
      const len = d.kind === 'rail' ? 1.0 : d.kind === 'air' ? 0.8 : 0.6;
      const off = d.kind === 'air' ? 0 : 0.34;
      const cu = d.x + 0.5 + (alongX ? 0 : off);
      const cv = d.y + 0.5 + (alongX ? off : 0);
      this.box(cu, cv, lvl, ax, ay, len, 0.34, d.kind === 'air' ? 14 : 11, 0xd6cfc0);
      this.box(cu, cv, lvl, ax, ay, len + 0.08, 0.4, 3, roof, d.kind === 'air' ? 14 : 11);
      // Entrance (the door on the track side)
      this.box(cu - (alongX ? 0 : 0.17 * (off > 0 ? 1 : -1)) * 0, cv, lvl, ax, ay, Math.min(0.4, len * 0.5), 0.02, 7, 0x3a3d44, 0);
    }

    // Signals: a post and lamp on the left of the direction of travel (left-hand traffic). Red if the block being entered is in use
    if (this.transit.signals.size && view.zoom >= 0.3) {
      for (const node of [...this.transit.signals.keys()]) {
        if (!this.showAll && m.isUnderNode(node) !== this.underground) continue;
        const mask = this.transit.signalMask(node);
        if (!mask) continue;
        const sx0 = m.xOf(node);
        const sy0 = m.yOf(node);
        if (!inView(this.wx(sx0 + 0.5, sy0 + 0.5), this.wy(sx0 + 0.5, sy0 + 0.5, 0))) continue;
        const lvl = m.surfaceLevel(sx0, sy0);
        const red = this.transit.signalIsRed(node);
        for (let d = 0; d < 8; d++) {
          if (!(mask & (1 << d))) continue;
          // Direction of travel (a unit vector for diagonals): put the post on the front left
          const k = d < 4 ? 1 : Math.SQRT1_2;
          const fx = DX8[d] * k;
          const fy = DY8[d] * k;
          const cu = sx0 + 0.5 - fx * 0.38 + fy * 0.3;
          const cv = sy0 + 0.5 - fy * 0.38 - fx * 0.3;
          const f = dir8(fx, fy);
          if (this.placeStatic(this.depSpr, `sig.${f}`, cu, cv, lvl)) this.sigHeads.push({ node, u: cu, v: cv, lvl, f });
          else this.drawSignal(cu, cv, lvl, fx, fy, red);
        }
      }
    }
  }

  /** A two-aspect railway signal with a rounded backboard and hooded lenses. */
  private drawSignal(cu: number, cv: number, lvl: number, fx: number, fy: number, red: boolean): void {
    this.box(cu, cv, lvl, fx, fy, 0.13, 0.13, 2, 0x85837b);
    this.box(cu, cv, lvl, fx, fy, 0.055, 0.055, 17, 0xaab1b4, 2);
    this.box(cu, cv, lvl, fx, fy, 0.085, 0.085, 2, 0x555e64, 6);

    const x = this.wx(cu, cv);
    const top = this.wy(cu, cv, lvl, 32);
    // Foreshorten the backboard for side views while keeping the aspect legible at every rail angle.
    const width = 7 + 3 * Math.abs(fx + fy) * Math.SQRT1_2;
    const side = Math.sign((fx + fy) * (fx - fy) || fx - fy);
    const left = x - width / 2;
    const g = this.gfx;
    g.roundRect(left + side * 1.8, top - 1, width, 18, 3).fill(0x424a50);
    g.roundRect(left, top, width, 18, 3).fill(0x14191d).stroke({ width: 0.7, color: 0x697278 });

    const lensRadius = width * 0.23;
    for (const stop of [true, false]) {
      const y = top + (stop ? 5.3 : 12.7);
      const lit = red === stop;
      const color = stop ? 0xff5550 : 0x54f6a3;
      // The hood projects above the lens and leaves the lower rim exposed.
      g.ellipse(x, y - 0.85, lensRadius + 0.9, 3.25).fill(0x4b555b);
      g.ellipse(x, y + 0.2, lensRadius + 0.55, 2.6).fill(0x0c1114);
      g.ellipse(x, y + 0.3, lensRadius, 1.95).fill(lit ? color : 0x30393d);
      if (lit) g.ellipse(x, y - 0.2, lensRadius * 0.46, 0.65).fill(stop ? 0xffc1a7 : 0xc0ffda);
    }
  }

  private hideSprites(from: number): void {
    for (let i = from; i < this.sprites.length; i++) this.sprites[i].visible = false;
  }

  /** Take out one vehicle sprite (build it if there are not enough) */
  private nextSprite(): Sprite {
    let sp = this.sprites[this.spritesUsed];
    if (!sp) {
      sp = new Sprite();
      this.veh.addChild(sp);
      this.sprites.push(sp);
    }
    this.spritesUsed++;
    sp.visible = true;
    return sp;
  }

  /** Textures per model, color, and direction (drawn and built only the first time) */
  private texFor(key: string, draw: () => void): { tex: Texture; ax: number; ay: number } | null {
    let e = this.texCache.get(key);
    if (e) return e;
    if (!this.renderer) return null;
    if (this.texCache.size > 1500) {
      for (const t of this.texCache.values()) t.tex.destroy(true);
      this.texCache.clear();
    }
    const tmp = new Graphics();
    const prev = this.gfx;
    this.gfx = tmp;
    draw();
    this.gfx = prev;
    const b = tmp.getLocalBounds();
    const tex = this.renderer.generateTexture({ target: tmp, resolution: 2 });
    e = { tex, ax: -b.x / Math.max(1, b.width), ay: -b.y / Math.max(1, b.height) };
    tmp.destroy();
    this.texCache.set(key, e);
    return e;
  }

  /** Place a sprite at (u,v,lvl). Depth is ordered by u+v */
  private put(key: string, draw: () => void, u: number, v: number, lvl: number, zBias = 0, lift = 0): void {
    const e = this.texFor(key, draw);
    if (!e) return;
    this.putTex(e, u, v, lvl, zBias, lift);
  }

  /** Place a built texture (vehicle sprite, etc.) at (u,v,lvl). lift is the height from the ground (px) */
  private putTex(e: { tex: Texture; ax: number; ay: number }, u: number, v: number, lvl: number, zBias = 0, lift = 0, scale = 1): void {
    this.front.addVehicleTile(u, v);
    const sp = this.nextSprite();
    sp.texture = e.tex;
    sp.anchor.set(e.ax, e.ay);
    sp.scale.set(scale);
    sp.tint = this.daylight;
    sp.position.set(this.wx(u, v), this.wy(u, v, lvl) - lift);
    sp.zIndex = (u + v) * 64 + zBias;
  }

  /** Bridge decks (tile indexes) with a vehicle passing below in the current frame: they are drawn again over it */
  private decks = new Set<number>();
  /** Viaduct decks in front of stations, and the roofs of those stations: drawn among the vehicles in every frame */
  private frontDecks = new Set<number>();
  private sortedRoofs: UpperPart[] = [];
  private deckTex = new Map<number, { tex: Texture; ax: number; ay: number }>();

  /**
   * A vehicle near a bridge that passes over other tracks: one on the bridge gets a depth bias that puts it above the redrawn deck,
   * and one at ground level has the decks above it redrawn over it. (x,y) is the centre of the vehicle and (dx,dy) its direction.
   */
  private deckBias(x: number, y: number, dx: number, dy: number, over: boolean): number {
    const m = this.map;
    const own = m.idx(Math.max(0, Math.min(m.size - 1, Math.floor(x))), Math.max(0, Math.min(m.size - 1, Math.floor(y))));
    if (over || m.span.get(own) & SPAN_VIADUCT) return 64;
    // A viaduct is high enough to hide what is up to about a tile and a half behind it
    for (const s of [-0.5, 0, 0.5]) {
      for (const o of [0, 0.4, 0.8, 1.2]) {
        const tx = Math.floor(x + dx * s + o);
        const ty = Math.floor(y + dy * s + o);
        if (!m.inBounds(tx, ty)) continue;
        const k = m.idx(tx, ty);
        if (viaductLevel(m, k) && !this.decks.has(k) && !(m.span.get(k) && this.transit.blocksBridge(k))) this.decks.add(k); // (redrawing would cover a platform or a depot)
      }
    }
    let bias = 0;
    for (const s of [-0.6, 0, 0.6]) {
      const tx = Math.floor(x + dx * s);
      const ty = Math.floor(y + dy * s);
      if (!m.inBounds(tx, ty)) continue;
      const k = m.idx(tx, ty);
      const ov = m.over.get(k);
      if (!ov) continue;
      // Travelling along the deck's own direction means being on the bridge or just before or after it
      if ((Math.abs(dy) < 0.3 && ov & 10) || (Math.abs(dx) < 0.3 && ov & 5)) bias = 64;
      else this.decks.add(k);
    }
    return bias;
  }

  /** Redraw the decks that have a vehicle below them, above the vehicles at ground level and below those on the bridge */
  private drawDecks(m: GameMap): void {
    for (const k of this.decks) {
      const x = m.xOf(k);
      const y = m.yOf(k);
      const lvl = m.levelAt(x, y);
      const ov = m.over.get(k);
      const bits = (ov || m.rail.get(k)) & 15;
      const lift = ((ov ? m.overLevel(k) : m.surfaceLevel(x, y)) - lvl) * LEVEL_PX;
      const key = (lift * 16 + bits) * 2 + (ov ? 0 : 1);
      let e = this.deckTex.get(key);
      if (!e) {
        // The canvas holds the tile's diamond (64 x 32) and the space above it, at twice the size
        const cv = document.createElement('canvas');
        const top = lift + 8;
        cv.width = 128;
        cv.height = (top + 40) * 2;
        const ctx = cv.getContext('2d')!;
        ctx.scale(2, 2);
        drawBridgeTile(ctx, 32, top, lift, 0, bits, 0, !ov); // no pier over a road or track
        // The girder's thickness reaches below the front end of the tile, onto the next tile's deck, which normally covers it: cut that part out
        const next = (
          bits & 10
            ? [
                [1, 0.2],
                [2, 0.2],
                [2, 0.8],
                [1, 0.8],
              ]
            : [
                [0.2, 1],
                [0.8, 1],
                [0.8, 2],
                [0.2, 2],
              ]
        ) as [number, number][];
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        for (const [u, v] of next) ctx.lineTo(32 + (u - v) * 32, top + (u + v) * 16 - lift);
        ctx.fill();
        e = { tex: Texture.from(cv), ax: 0.5, ay: top / (top + 40) };
        this.deckTex.set(key, e);
      }
      this.putTex(e, x, y, lvl, 64, 0, 0.5); // depth of the tile's centre
    }
  }

  private drawVehicles(view: View, highlight: Set<number>): void {
    const m = this.map;
    const margin = 160;
    const inView = (wx: number, wy: number) => wx > view.left - margin && wx < view.right + margin && wy > view.top - margin * 2 && wy < view.bottom + margin;
    this.spritesUsed = 0;
    this.decks.clear();
    for (const k of this.frontDecks) this.decks.add(k);
    // Over the trains in the station (up to one tile ahead), and below the decks
    for (const r of this.sortedRoofs) this.putTex(r, r.x, r.y, r.lvl, 64 + 48, 0, r.scale);
    this.gfx = this.air;
    for (const v of this.transit.vehicles) {
      const route = this.transit.routes.get(v.routeId);
      if (!route) continue;
      // Underground view: only what is underground. Trains are sorted car by car (see drawCars), as one may be half way into the tunnel
      if (v.mode !== 'rail' && !this.showAll && this.underground) continue;
      if (v.mode === 'road') {
        // A bus is within a tile of its path tile: skip the ones far off screen before working out their exact position
        const idx = v.path[v.pi];
        if (idx !== undefined) {
          const tx = idx % m.size;
          const ty = Math.floor(idx / m.size);
          if (!inView(this.wx(tx + 0.5, ty + 0.5), this.wy(tx + 0.5, ty + 0.5, 0))) continue;
        }
        this.drawBus(v, m, inView);
      } else if (v.mode === 'rail') this.drawTrain(v, m, inView);
      else this.drawPlane(v, m, inView);
    }
    // A depot's siding runs up to a few dozen tiles from the depot: depots farther than that from the view are skipped before any work
    const yardMargin = 1500;
    const nearDepot = (wx: number, wy: number) => wx > view.left - yardMargin && wx < view.right + yardMargin && wy > view.top - yardMargin && wy < view.bottom + yardMargin;
    this.drawParked(m, inView, nearDepot);
    this.drawSheds(m, inView, nearDepot, highlight);
    this.drawCrowd();
    this.drawSignalLamps();
    if (!this.underground) {
      if (transitSpritesReady()) this.drawGates3d(m, inView);
      else this.drawCrossings(m, inView);
    }
    this.drawDecks(m);
    this.gfx = this.infra;
    this.hideSprites(this.spritesUsed);
  }

  /**
   * Level crossings whose gates are down (the server sends them, see Crossings.shown): the bars lowered across the road on both sides of the track,
   * and the warning lamps lit in turn. A provisional look until bundle C draws crossings (R-28 (8))
   */
  private drawCrossings(m: GameMap, inView: (x: number, y: number) => boolean): void {
    const shown = this.transit.crossings.shown;
    if (!shown.size) return;
    const phase = Math.floor(performance.now() / 500) % 2;
    for (const i of shown) {
      const x = m.xOf(i);
      const y = m.yOf(i);
      if (!inView(this.wx(x + 0.5, y + 0.5), this.wy(x + 0.5, y + 0.5, 0))) continue;
      const ns = (m.road.get(i) & 5) !== 0; // the road runs north-south, so the bars lie east-west
      this.put(`xing|${ns ? 1 : 0}|${phase}`, () => this.drawGates(ns, phase), x + 0.5, y + 0.5, m.surfaceLevel(x, y), 2);
    }
  }

  /** The people waiting (see person), from the last static redraw */
  private drawCrowd(): void {
    for (const list of [this.crowdRoad, this.crowdRail]) for (const p of list) this.putFrame(`ppl.${p.k}.${p.f}`, p.u, p.v, p.lvl, 1, p.z);
  }

  /** The lit lamp of each signal drawn by the last static redraw, by its aspect now. Lamps are lights: not darkened at night */
  private drawSignalLamps(): void {
    for (const h of this.sigHeads) this.putFrame(`sig.${h.f}.${this.transit.signalIsRed(h.node) ? 'r' : 'g'}`, h.u, h.v, h.lvl, 1, 0, undefined, true);
  }

  /**
   * The gates of every crossing in view (sprites): the bars go down over GATE_SEC while the server says the crossing is closed (Crossings.shown) and up after,
   * and the warning lamps of the two posts flash in turn while they are not up
   */
  private drawGates3d(m: GameMap, inView: (x: number, y: number) => boolean): void {
    const now = performance.now();
    const step = Math.min(0.25, (now - (this.gatesAt || now)) / 1000) / GATE_SEC;
    this.gatesAt = now;
    const shown = this.transit.crossings.shown;
    const phase = Math.floor(now / 500) % 2;
    for (const i of this.gates.keys()) if (!this.transit.crossings.tiles.has(i) && !shown.has(i)) this.gates.delete(i);
    for (const i of new Set([...this.transit.crossings.tiles, ...shown])) {
      const closed = shown.has(i);
      const was = this.gates.get(i) ?? 0;
      const down = Math.max(0, Math.min(1, was + (closed ? step : -step)));
      if (down > 0) this.gates.set(i, down);
      else this.gates.delete(i);
      const x = m.xOf(i);
      const y = m.yOf(i);
      if (!inView(this.wx(x + 0.5, y + 0.5), this.wy(x + 0.5, y + 0.5, 0))) continue;
      const ns = (m.road.get(i) & 5) !== 0; // the road runs north-south, so the bars lie east-west
      const lvl = m.surfaceLevel(x, y);
      const a = Math.round(down * 4);
      for (const side of [-1, 1]) {
        // (a, b) = along the bar, across it: the post stands at the left of the traffic coming in
        const pu = x + 0.5 + (ns ? -side * 0.36 : side * 0.44);
        const pv = y + 0.5 + (ns ? side * 0.44 : -side * 0.36);
        const name = `xing.${ns ? 0 : 1}.${side > 0 ? 1 : 0}`;
        this.putFrame(`${name}.${a}`, pu, pv, lvl, 2);
        if ((closed || down > 0) && side > 0 === (phase === 0)) this.putFrame(`${name}.lit`, pu, pv, lvl, 3, 0, undefined, true);
      }
    }
  }

  /** The gates of one crossing, at the origin (for the texture) */
  private drawGates(ns: boolean, phase: number): void {
    // (a, b) = along the bar, across the bar
    const at = (a: number, b: number): [number, number] => (ns ? [a, b] : [b, a]);
    const [ax, ay] = ns ? [1, 0] : [0, 1];
    for (const side of [-1, 1]) {
      const b = side * 0.44;
      // The post stands at the left of the traffic coming in, the lamp on top of it
      const [pu, pv] = at(-side * 0.36, b);
      this.box(pu, pv, 0, ax, ay, 0.07, 0.07, 15, 0x3a3f44);
      const lit = side > 0 === (phase === 0);
      this.box(pu, pv, 0, ax, ay, 0.1, 0.1, 3, lit ? 0xff3b30 : 0x4a1c1a, 13);
      // The bar, striped yellow and black
      for (let k = 0; k < 4; k++) {
        const [cu, cv] = at(-side * (0.3 - 0.15 * k), b);
        this.box(cu, cv, 0, ax, ay, 0.15, 0.04, 1.2, k % 2 ? 0x1b1b1b : 0xffd21f, 8);
      }
    }
  }

  /** Draw one bus at (cu,cv,lvl) (at the origin when building a texture). (dx,dy) = unit vector of the direction of travel */
  private drawBusAt(cu: number, cv: number, lvl: number, dx: number, dy: number, color: number): void {
    const L = 0.5;
    const Wd = 0.25;
    this.shadow(cu, cv, lvl, dx, dy, L, Wd);
    this.wheels(cu, cv, lvl, dx, dy, L, Wd);
    this.box(cu, cv, lvl, dx, dy, L, Wd, 6, color, 2.5); // lower body
    this.box(cu, cv, lvl, dx, dy, L - 0.02, Wd + 0.004, 2, 0xffffff, 6); // stripe
    this.box(cu, cv, lvl, dx, dy, L - 0.05, Wd - 0.006, 4.5, 0xbfe3ff, 8.5); // windows
    this.box(cu, cv, lvl, dx, dy, L - 0.01, Wd, 1.6, shade(color, 1.18), 13); // roof
    // Windshield and lights
    const fx = cu + dx * (L / 2 - 0.01);
    const fy = cv + dy * (L / 2 - 0.01);
    this.box(fx, fy, lvl, dx, dy, 0.03, Wd - 0.04, 5, 0x35506e, 8.5);
    for (const sd of [-0.5, 0.5]) this.box(fx - dy * Wd * sd * 0.8, fy + dx * Wd * sd * 0.8, lvl, dx, dy, 0.03, 0.04, 2, 0xfff3b0, 3.5);
  }

  /** A marker for being stuck (a small red box) */
  private putStuck(u: number, v: number, lvl: number, lift = 0): void {
    this.put('stuck', () => this.box(0, 0, 0, 1, 0, 0.14, 0.14, 6, 0xff3030, 13), u, v, lvl, 3, lift);
  }

  private drawBus(v: import('../../shared/sim/network/transit').Vehicle, m: GameMap, inView: (x: number, y: number) => boolean): void {
    const p = this.transit.position(v);
    if (!inView(this.wx(p.x + 0.5, p.y + 0.5), this.wy(p.x + 0.5, p.y + 0.5, 0))) return;
    const bx = Math.round(p.x);
    const by = Math.round(p.y);
    if (m.inBounds(bx, by) && m.span.get(m.idx(bx, by)) & 32) return; // not visible inside a tunnel
    const lvl = m.smoothLevel(bx, by, p.x - bx + 0.5, p.y - by + 0.5);
    this.deckBias(p.x + 0.5, p.y + 0.5, p.dx, p.dy, false);
    const route = this.transit.routes.get(v.routeId)!;
    // Left-hand traffic: keep to the left of the direction of travel
    const off = 0.2;
    const cu = p.x + 0.5 + p.dy * off;
    const cv = p.y + 0.5 - p.dx * off;
    const di = dirIndex(p.dx, p.dy);
    const fr = vehicleFrame('bus', modelOf(v.modelId).sprite ?? 0, di);
    if (fr) {
      // Shadow -> body (sprite) -> a marker in the route color (a small dot)
      this.put(`sh|bus|${di}`, () => this.shadow(0, 0, 0, DIRS[di][0], DIRS[di][1], BUS_SCALE * 1.05, BUS_SCALE * 0.3), cu, cv, lvl, -2);
      this.putTex(fr, cu, cv, lvl, 0, 0, BUS_SCALE * fr.sc);
      this.put(`pip|${route.color}`, () => this.box(0, 0, 0, 1, 0, 0.07, 0.07, 2.5, route.color, 9.5), cu, cv, lvl, 2);
    } else this.put(`b|${route.color}|${di}`, () => this.drawBusAt(0, 0, 0, DIRS[di][0], DIRS[di][1], route.color), cu, cv, lvl);
    if (v.stuck > 20) this.putStuck(cu, cv, lvl, fr ? 6 : 0); // for a sprite bus, put it above the roof
  }

  /** The point at distance s from the head along a polyline, its direction, and whether it is in the subway */
  private pointAt(pts: TrainPoint[], s: number): { x: number; y: number; dx: number; dy: number; under: boolean; over: boolean } {
    let rem = s;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x0, y0, u0, o0] = pts[i];
      const [x1, y1, u1, o1] = pts[i + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len === 0) continue;
      if (rem <= len)
        return {
          x: x0 + ((x1 - x0) * rem) / len,
          y: y0 + ((y1 - y0) * rem) / len,
          dx: (x0 - x1) / len,
          dy: (y0 - y1) / len,
          under: rem * 2 < len ? u0 : u1,
          over: !!(rem * 2 < len ? o0 : o1),
        };
      rem -= len;
    }
    const n = pts.length;
    const [x, y, under, over] = pts[n - 1];
    const [px, py] = n > 1 ? pts[n - 2] : [x + 1, y];
    const l = Math.hypot(px - x, py - y) || 1;
    return { x, y, dx: (px - x) / l, dy: (py - y) / l, under, over: !!over };
  }

  /** Draw one car at (cu,cv,lvl). role: 1 = lead (windshield + white lights) 2 = last car (red tail lights) 4 = pantograph. (dx,dy) = unit vector toward the head */
  private drawCarAt(cu: number, cv: number, lvl: number, dx: number, dy: number, model: import('../../shared/data/models').VehicleModel, role: number): void {
    const L = CAR_LEN - 0.03;
    const Wd = 0.23;
    this.shadow(cu, cv, lvl, dx, dy, L, Wd);
    this.box(cu, cv, lvl, dx, dy, L - 0.06, Wd - 0.04, 1.6, 0x303236, 1); // underfloor
    this.box(cu, cv, lvl, dx, dy, L, Wd, 4, model.stripe ?? 0x2f7dd1, 2.6); // skirt in the stripe color
    this.box(cu, cv, lvl, dx, dy, L, Wd, 6.5, model.body, 6.4); // body
    this.box(cu, cv, lvl, dx, dy, L - 0.05, Wd + 0.004, 3.2, 0x7fa8cf, 7.6); // window band
    this.box(cu, cv, lvl, dx, dy, L - 0.04, Wd - 0.03, 1.4, shade(model.body, 0.82), 12.8); // roof
    if (role & 4) this.box(cu, cv, lvl, dx, dy, 0.1, 0.1, 3, 0x55585e, 14); // pantograph
    // Cab: at the end in the direction of travel for the lead car, at the rear end for the last car. A single car (1 car) has them at both ends
    for (const front of [true, false]) {
      if (!(role & (front ? 1 : 2))) continue;
      const end = front ? 1 : -1;
      const ex = cu + dx * end * (L / 2 - 0.01);
      const ey = cv + dy * end * (L / 2 - 0.01);
      this.box(ex, ey, lvl, dx, dy, 0.035, Wd - 0.05, 6, 0x2c3e55, 7);
      const light = front ? 0xfff3b0 : 0xff4a4a;
      for (const sd of [-0.5, 0.5]) this.box(ex - dy * Wd * sd * 0.8, ey + dx * Wd * sd * 0.8, lvl, dx, dy, 0.035, 0.04, 2.2, light, 3.4);
    }
  }

  private drawTrain(v: import('../../shared/sim/network/transit').Vehicle, m: GameMap, inView: (x: number, y: number) => boolean): void {
    const model = modelOf(v.modelId);
    const pts = this.transit.trainPoints(v);
    if (!pts.length) return;
    if (!inView(this.wx(pts[0][0] + 0.5, pts[0][1] + 0.5), this.wy(pts[0][0] + 0.5, pts[0][1] + 0.5, 0))) return;
    const cars = v.cars ?? model.defaultCars;
    const centers: TrainPoint[] = pts.map(([x, y, under, over]) => [x + 0.5, y + 0.5, under, over]);
    this.drawCars(model, cars, centers, m, inView);
    if (v.stuck > 20) {
      const h = centers[0];
      const tx = Math.floor(h[0]);
      const ty = Math.floor(h[1]);
      if (this.showAll || h[2] === this.underground) this.putStuck(h[0], h[1], h[3] ? m.overLevel(m.idx(tx, ty)) : m.surfaceLevel(tx, ty));
    }
  }

  /** Draw the cars of a train along a polyline of tile centres (head first; the third value says whether the point is in the subway) */
  private drawCars(model: import('../../shared/data/models').VehicleModel, cars: number, centers: TrainPoint[], m: GameMap, inView: (x: number, y: number) => boolean): void {
    for (let k = 0; k < cars; k++) {
      const p = this.pointAt(centers, (k + 0.5) * CAR_LEN);
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.y);
      if (m.inBounds(tx, ty) && m.span.get(m.idx(tx, ty)) & 32) continue; // inside a tunnel
      if (!this.showAll && p.under !== this.underground) continue; // in the other world
      if (!inView(this.wx(p.x, p.y), this.wy(p.x, p.y, 0))) continue;
      const lvl = p.over ? m.overLevel(m.idx(tx, ty)) : m.smoothLevel(tx, ty, p.x - tx, p.y - ty);
      const bias = p.under ? 0 : this.deckBias(p.x, p.y, p.dx, p.dy, p.over);
      const role = (k === 0 ? 1 : 0) | (k === cars - 1 ? 2 : 0) | (k % 3 === 1 ? 4 : 0);
      const di = dirIndex(p.dx, p.dy);
      // Sprites: the lead car faces the direction of travel, the last car uses the lead car facing the opposite way, and the middle ones are middle cars
      const isHead = k === 0;
      const isRear = k === cars - 1 && cars > 1;
      const fr = model.sprite !== undefined ? trainFrame(model.sprite, isHead || isRear, isRear ? (di + 4) & 7 : di) : null;
      if (fr) {
        this.put(`sh|car|${di}`, () => this.shadow(0, 0, 0, DIRS[di][0], DIRS[di][1], CAR_LEN * 1.05, 0.2), p.x, p.y, lvl, bias - 2);
        this.putTex(fr, p.x, p.y, lvl, bias, 0, fr.sc);
      } else this.put(`c|${model.id}|${role}|${di}`, () => this.drawCarAt(0, 0, 0, DIRS[di][0], DIRS[di][1], model, role), p.x, p.y, lvl, bias);
    }
  }

  /** A vehicle center: the ground of its tracks is tinted, each track ends at a red buffer stop, and an office stands by the entrance */
  private drawCenter(d: import('../../shared/sim/network/transit').Depot, m: GameMap, inView: (x: number, y: number) => boolean, sel: boolean): void {
    const c = d.center!;
    for (const [x, y] of centerTiles(d.x, d.y, c)) {
      if (!inView(this.wx(x + 0.5, y + 0.5), this.wy(x + 0.5, y + 0.5, 0))) continue;
      const lvl = m.surfaceLevel(x, y);
      const corners = [
        [x, y],
        [x + 1, y],
        [x + 1, y + 1],
        [x, y + 1],
      ].flatMap(([u, v]) => [this.wx(u, v), this.wy(u, v, lvl)]);
      this.gfx.poly(corners).fill({ color: sel ? 0xff9a2f : 0x8fb4d9, alpha: sel ? 0.4 : 0.22 });
    }
    for (let k = 0; k < c.tracks; k++) {
      const end = sidingTiles(d.x, d.y, c, k).at(-1)!;
      if (!inView(this.wx(end[0] + 0.5, end[1] + 0.5), this.wy(end[0] + 0.5, end[1] + 0.5, 0))) continue;
      const [ax, ay] = centerTile(0, 0, c, 1, 0);
      const bu = end[0] + 0.5 + ax * 0.3;
      const bv = end[1] + 0.5 + ay * 0.3;
      if (!this.placeStatic(this.depSpr, `ctr.stop.${Math.abs(ay) ? 'x' : 'y'}`, bu, bv, m.surfaceLevel(end[0], end[1])))
        this.box(bu, bv, m.surfaceLevel(end[0], end[1]), Math.abs(ay), Math.abs(ax), 0.36, 0.1, 5, 0xc0392b);
    }
    // The office: on the empty corner beside the entrance (only when nothing else stands there)
    const [ox, oy] = centerTile(d.x, d.y, c, 0, 1);
    if (c.tracks < 2 || !m.inBounds(ox, oy) || (!d.under && (m.building.get(m.idx(ox, oy)) || m.road.get(m.idx(ox, oy)) || m.rail.get(m.idx(ox, oy))))) return;
    if (!inView(this.wx(ox + 0.5, oy + 0.5), this.wy(ox + 0.5, oy + 0.5, 0))) return;
    const lvl = m.surfaceLevel(ox, oy);
    if (this.placeStatic(this.depSpr, 'ctr.office', ox + 0.5, oy + 0.5, lvl)) {
      this.placeStatic(this.depSpr, 'ctr.office.roof', ox + 0.5, oy + 0.5, lvl, sel ? SELECTED : 0x5d7a99, 1);
      return;
    }
    this.box(ox + 0.5, oy + 0.5, lvl, 1, 0, 0.6, 0.5, 13, 0xd6cfc0);
    this.box(ox + 0.5, oy + 0.5, lvl, 1, 0, 0.68, 0.58, 3, sel ? 0xff9a2f : 0x5d7a99, 13);
  }

  /** Where the depot's shed stands (cached for a second, like the siding) */
  private shedCache = new Map<number, { at: number; ver: number; place: ShedPlace | null }>();
  private shedFor(d: import('../../shared/sim/network/transit').Depot): ShedPlace | null {
    const now = performance.now();
    const c = this.shedCache.get(d.id);
    if (c && c.ver === this.transit.version && now - c.at < 1000) return c.place;
    const place = shedPlace(this.map, this.transit, d);
    this.shedCache.set(d.id, { at: now, ver: this.transit.version, place });
    return place;
  }

  /** The sheds, sorted among the vehicles: the inside goes below a vehicle standing in the shed, the walls and the roof above it */
  private drawSheds(m: GameMap, inView: (x: number, y: number) => boolean, nearDepot: (x: number, y: number) => boolean, highlight: Set<number>): void {
    for (const id of this.shedCache.keys()) if (!this.transit.depots.has(id)) this.shedCache.delete(id);
    for (const d of this.transit.depots.values()) {
      if (d.center || d.kind === 'air' || (!this.showAll && !!d.under !== this.underground)) continue;
      if (!nearDepot(this.wx(d.x + 0.5, d.y + 0.5), this.wy(d.x + 0.5, d.y + 0.5, 0))) continue;
      const p = this.shedFor(d);
      if (!p || !inView(this.wx(p.u, p.v), this.wy(p.u, p.v, 0))) continue;
      const lvl = m.surfaceLevel(p.x, p.y);
      const roof = highlight.has(-d.id) ? 0xff9a2f : d.kind === 'rail' ? 0x5d7a99 : 0x6a8a6a;
      const key = `${p.dx.toFixed(2)}|${p.dy.toFixed(2)}|${p.len}|${p.wid}|${p.over}`;
      const raised = viaductLevel(m, m.idx(p.x, p.y)) && !d.under ? 64 : 0; // as the trains on the viaduct
      // Depth of the front corner of the shed, so that whatever is inside it is behind its walls
      const front = ((Math.abs(p.dx) + Math.abs(p.dy)) * (p.len / 2) + (Math.abs(p.dy) + Math.abs(p.dx)) * (p.wid / 2)) * 64;
      const name = shedFrameName(p, d.kind === 'rail');
      if (transitFrame(name)) {
        if (p.over) this.putFrame(`${name}.in`, p.u, p.v, lvl, raised - front);
        this.putFrame(name, p.u, p.v, lvl, raised + (p.over ? front * 0.6 : 0));
        this.putFrame(`${name}.roof`, p.u, p.v, lvl, raised + (p.over ? front * 0.6 : 0) + 0.5, 0, roof);
        continue;
      }
      if (p.over) this.put(`shed|in|${key}`, () => this.drawShedInside(p), p.u, p.v, lvl, raised - front);
      this.put(`shed|${roof}|${key}`, () => this.drawShed(p, roof), p.u, p.v, lvl, raised + (p.over ? front * 0.6 : 0));
    }
  }

  /** A point of a shed at the origin: a along the way out of the door, b across it, z up */
  private shedPoint(p: ShedPlace, a: number, b: number, z: number): [number, number] {
    const u = p.dx * a - p.dy * b;
    const v = p.dy * a + p.dx * b;
    return [this.wx(u, v), this.wy(u, v, 0, z)];
  }

  /** The dark inside of a shed that the track or road runs into: the floor and the walls seen through the door */
  private drawShedInside(p: ShedPlace): void {
    const l = p.len / 2;
    const w = p.wid / 2;
    const P = (a: number, b: number, z: number) => this.shedPoint(p, a, b, z);
    this.gfx.poly([P(-l, -w, 0), P(l, -w, 0), P(l, w, 0), P(-l, w, 0)].flat()).fill({ color: 0x2a2d33, alpha: 0.55 });
    if (p.dx + p.dy <= 0.01) return; // the door is on the far side
    this.gfx.poly([P(-l, -w, 0), P(-l, w, 0), P(-l, w, SHED_H), P(-l, -w, SHED_H)].flat()).fill(0x24272d);
    for (const s of [-1, 1]) this.gfx.poly([P(-l, w * s, 0), P(l, w * s, 0), P(l, w * s, SHED_H), P(-l, w * s, SHED_H)].flat()).fill(0x31353c);
  }

  /** The walls and the gable roof of a shed. The doorway of one that the track or road runs into is left open; beside a road it has a shutter */
  private drawShed(p: ShedPlace, roof: number): void {
    const g = this.gfx;
    const l = p.len / 2;
    const w = p.wid / 2;
    const wall = 0xd6cfc0;
    const post = Math.min(0.06, w * 0.25);
    const P = (a: number, b: number, z: number) => this.shedPoint(p, a, b, z);
    const face = (pts: [number, number][], color: number) => void g.poly(pts.flat()).fill(color);
    /** Brightness of a wall by the way it faces (as in box) */
    const lit = (nu: number, nv: number) => shade(wall, nu > nv ? 0.8 : 0.62);
    // The side walls that face the viewer
    for (const s of [-1, 1]) {
      const nu = -p.dy * s;
      const nv = p.dx * s;
      if (nu + nv <= 0.01) continue;
      face([P(-l, w * s, 0), P(l, w * s, 0), P(l, w * s, SHED_H), P(-l, w * s, SHED_H)], lit(nu, nv));
      for (const a of p.len > 0.5 ? [-0.5, 0, 0.5] : [0])
        face([P(a * l - 0.05, w * s, 8), P(a * l + 0.05, w * s, 8), P(a * l + 0.05, w * s, 13), P(a * l - 0.05, w * s, 13)], 0x7f9db5);
    }
    // The end wall that faces the viewer: with the door, or the back
    const end = p.dx + p.dy > 0.01 ? 1 : p.dx + p.dy < -0.01 ? -1 : 0;
    if (end) {
      const c = lit(p.dx * end, p.dy * end);
      const a = l * end;
      if (end === 1) {
        const top = SHED_H - 2;
        for (const s of [-1, 1]) face([P(a, w * s, 0), P(a, (w - post) * s, 0), P(a, (w - post) * s, SHED_H), P(a, w * s, SHED_H)], c);
        face([P(a, -w, top), P(a, w, top), P(a, w, SHED_H), P(a, -w, SHED_H)], c);
        if (!p.over) {
          const b = w - post;
          face([P(a, -b, 0), P(a, b, 0), P(a, b, top), P(a, -b, top)], 0x4a4f58);
          for (let z = 3; z < top; z += 3) g.poly([P(a, -b, z), P(a, b, z)].flat(), false).stroke({ width: 0.6, color: 0x6b717c });
        }
      } else face([P(a, -w, 0), P(a, w, 0), P(a, w, SHED_H), P(a, -w, SHED_H)], c);
      face([P(a, -w, SHED_H), P(a, w, SHED_H), P(a, 0, SHED_H + SHED_ROOF)], c);
    }
    // The roof: the far slope first
    const o = 0.03;
    const slopes = [-1, 1].sort((s, t) => (-p.dy + p.dx) * s - (-p.dy + p.dx) * t);
    for (const s of slopes) {
      const near = (-p.dy + p.dx) * s > 0.01;
      const eave = SHED_H - 0.5;
      face([P(-l - o, (w + o) * s, eave), P(l + o, (w + o) * s, eave), P(l + o, 0, SHED_H + SHED_ROOF), P(-l - o, 0, SHED_H + SHED_ROOF)], shade(roof, near ? 0.88 : 1.12));
    }
    g.poly([P(-l - o, 0, SHED_H + SHED_ROOF), P(l + o, 0, SHED_H + SHED_ROOF)].flat(), false).stroke({ width: 1, color: shade(roof, 1.3) });
  }

  /** The siding of a depot (cached for a second: it is found by walking the map) */
  private yardCache = new Map<number, { at: number; ver: number; yard: number[] | null }>();
  private yardFor(d: import('../../shared/sim/network/transit').Depot): number[] | null {
    const now = performance.now();
    const c = this.yardCache.get(d.id);
    if (c && c.ver === this.transit.version && now - c.at < 1000) return c.yard;
    const yard = this.transit.yardOf(d);
    this.yardCache.set(d.id, { at: now, ver: this.transit.version, yard });
    return yard;
  }

  /** Vehicles parked in depot sidings: buses two to a tile, trains end to end, all nose-out toward the exit */
  private drawParked(m: GameMap, inView: (x: number, y: number) => boolean, nearDepot: (x: number, y: number) => boolean): void {
    for (const d of this.transit.depots.values()) {
      if (!d.stock?.length) continue;
      if (!nearDepot(this.wx(d.x + 0.5, d.y + 0.5), this.wy(d.x + 0.5, d.y + 0.5, 0))) continue;
      // (each car of a parked train is sorted by layer in drawCars; a bus depot is always on the surface)
      if (!this.showAll && d.kind !== 'rail' && this.underground) continue;
      if (d.center) {
        // One train per track, its tail against the dead end
        for (const sv of d.stock) {
          if (sv.slot === undefined || sv.slot >= d.center.tracks) continue;
          const tiles = sidingTiles(d.x, d.y, d.center, sv.slot).slice(-trainLen(sv.cars));
          const cars = tiles.map(([x, y]): TrainPoint => [x + 0.5, y + 0.5, !!d.under]);
          this.drawCars(modelOf(sv.modelId), sv.cars, cars, m, inView);
        }
        continue;
      }
      const yard = this.yardFor(d);
      if (!yard) continue;
      const c = yard.map((i): TrainPoint => [m.xOf(i) + 0.5, m.yOf(i) + 0.5, m.isUnderNode(i), m.isOverNode(i)]);
      const n = yard.length;
      // Unit vector pointing out of the siding at tile t (toward the exit)
      const outAt = (t: number): [number, number] => {
        const a = c[Math.max(0, t - 1)];
        const b = c[Math.min(n - 1, t)];
        const l = Math.hypot(a[0] - b[0], a[1] - b[1]);
        return t === 0 || l === 0 ? (n > 1 ? this.unit(c[1], c[0]) : [1, 0]) : [(a[0] - b[0]) / l, (a[1] - b[1]) / l];
      };
      let used = 0;
      d.stock.forEach((sv, j) => {
        const model = modelOf(sv.modelId);
        if (d.kind === 'rail') {
          const len = trainLen(sv.cars);
          const head = n - used - len;
          used += len;
          if (head < 0) return;
          this.drawCars(model, sv.cars, c.slice(head, head + len), m, inView);
          return;
        }
        const t = n - 1 - Math.floor(j / 2);
        if (t < 0) return;
        const [dx, dy] = outAt(t);
        const along = j % 2 === 0 ? -0.25 : 0.25;
        const cu = c[t][0] + dx * along + dy * 0.2;
        const cv = c[t][1] + dy * along - dx * 0.2;
        if (!inView(this.wx(cu, cv), this.wy(cu, cv, 0))) return;
        const tx = Math.floor(cu);
        const ty = Math.floor(cv);
        const lvl = m.smoothLevel(tx, ty, cu - tx, cv - ty);
        const di = dirIndex(dx, dy);
        const fr = vehicleFrame('bus', model.sprite ?? 0, di);
        if (fr) {
          this.put(`sh|bus|${di}`, () => this.shadow(0, 0, 0, DIRS[di][0], DIRS[di][1], BUS_SCALE * 1.05, BUS_SCALE * 0.3), cu, cv, lvl, -2);
          this.putTex(fr, cu, cv, lvl, 0, 0, BUS_SCALE * fr.sc);
        } else this.put(`b|p|${model.body}|${di}`, () => this.drawBusAt(0, 0, 0, DIRS[di][0], DIRS[di][1], model.body), cu, cv, lvl);
      });
    }
  }

  private unit(a: readonly [number, number, ...unknown[]], b: readonly [number, number, ...unknown[]]): [number, number] {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  }

  private drawPlane(v: import('../../shared/sim/network/transit').Vehicle, m: GameMap, inView: (x: number, y: number) => boolean): void {
    const model = modelOf(v.modelId);
    const p = this.transit.planePos(v);
    const lvl = m.levelAt(Math.floor(p.x), Math.floor(p.y));
    const wx = this.wx(p.x, p.y);
    const wy = this.wy(p.x, p.y, lvl);
    if (!inView(wx, wy - p.alt * AIR_ALT)) return;
    const g = this.air;
    const di = dirIndex(p.dx, p.dy);
    const fr = vehicleFrame('air', model.sprite ?? 0, di);
    // Ground shadow (fainter and smaller the higher it is)
    const sw = (10 + Math.sqrt(model.cap) * 0.9) * AIR_SCALE * (1 - p.alt * 0.25);
    this.shad.ellipse(wx, wy, sw, sw * 0.5).fill({ color: 0x000000, alpha: 0.28 - p.alt * 0.1 });
    if (fr) {
      this.putTex(fr, p.x, p.y, lvl, 1_000_000, p.alt * AIR_ALT, AIR_SCALE * fr.sc); // always in front of other vehicles
      return;
    }
    // A simple airframe for when the sprite could not be loaded
    const sdx = (p.dx - p.dy) * 32;
    const sdy = (p.dx + p.dy) * 16;
    const sl = Math.hypot(sdx, sdy) || 1;
    const fx = sdx / sl;
    const fy = sdy / sl;
    const rx = -fy;
    const ry = fx;
    const size = model.cap > 250 ? 1.5 : model.cap > 100 ? 1.2 : 1;
    const cy = wy - p.alt * AIR_ALT - 4;
    const pt = (f: number, s: number) => [wx + fx * f * size + rx * s * size, cy + fy * f * size + ry * s * size];
    g.poly([...pt(16, 0), ...pt(4, 3), ...pt(-14, 2), ...pt(-16, 0), ...pt(-14, -2), ...pt(4, -3)]).fill(model.body);
    g.poly([...pt(4, 3), ...pt(-3, 18), ...pt(-8, 18), ...pt(-4, 0), ...pt(-8, -18), ...pt(-3, -18), ...pt(4, -3)]).fill(model.body);
  }
}
