import { tr } from '../i18n';
import { type StopForm, canPlaceForm } from '../../shared/sim/network/stopForm';
import { Graphics } from 'pixi.js';
import { Camera } from '../render/camera';
import { LEVEL_PX } from '../../shared/world/constants';
import type { GameMap } from '../../shared/world/gameMap';
import { canConnect, lineTiles } from '../../shared/world/roads';
import { type DragTool, applyBuild, dragRect } from '../../shared/world/buildApply';
import { canConnectRail, railLineTiles } from '../../shared/world/rails';
import { DX8, DY8 } from '../../shared/world/directions';
import { airportTileOk, canPlaceAirport } from '../../shared/world/airports';
import { AIR_COLORS_HEX } from '../render/airColors';
import { type AirportAxis, type AirportSize, buildLayout } from '../../shared/world/airportLayout';
import { planSpan, planViaduct } from '../../shared/world/spans';
import { canDigAt, subwayLine } from '../../shared/world/subway';
import { DEPTH_COLORS } from '../render/undergroundView';
import type { ClickTarget } from '../app/bulldozeTargets';
import type { StationPlan } from '../../shared/world/stations';
import { FACILITY_TYPES, NEW_FACILITY_TYPES, type FacilityPlan, type FacilityType, type NewFacilityType } from '../../shared/world/facilities';

export type Tool =
  | 'pan'
  | 'road'
  | 'oneway'
  | 'twoway'
  | 'bulldoze'
  | 'stop'
  | 'route'
  | 'rail'
  | 'railauto'
  | 'signalline'
  | 'station'
  | 'airport'
  | 'raise'
  | 'lower'
  | 'level'
  | 'roadspan'
  | 'railspan'
  | 'railviaduct'
  | 'subway'
  | 'subwaydel'
  | 'portal'
  | 'substation'
  | 'subcenter'
  | 'center'
  | 'signal'
  | 'waypoint'
  | 'depot'
  | 'stadium'
  | 'amusement'
  | 'mall'
  | 'park'
  | 'department'
  | 'hotel'
  | NewFacilityType;
const RECT: Tool[] = ['raise', 'lower', 'level', 'bulldoze', 'subwaydel'];
/** Tools that involve new development (construction). Unavailable when the company's rating is the worst (demolition, move, and route creation are allowed) */
const BUILD: Tool[] = [
  'road',
  'oneway',
  'rail',
  'railauto',
  'signalline',
  'station',
  'airport',
  'raise',
  'lower',
  'level',
  'roadspan',
  'railspan',
  'railviaduct',
  'subway',
  'portal',
  'substation',
  'subcenter',
  'center',
  'signal',
  'waypoint',
  'stop',
  'depot',
  'stadium',
  'amusement',
  'mall',
  'park',
  'department',
  'hotel',
  ...NEW_FACILITY_TYPES,
];
const SINGLE: Tool[] = [
  'stop',
  'route',
  'substation',
  'subcenter',
  'center',
  'station',
  'airport',
  'signal',
  'waypoint',
  'depot',
  'stadium',
  'amusement',
  'mall',
  'park',
  'department',
  'hotel',
  ...NEW_FACILITY_TYPES,
];
type Tile = { x: number; y: number };
/** How far a finger may move (px) and still count as a tap */
const TAP_SLOP = 10;
const isDemolish = (t: Tool): boolean => t === 'bulldoze' || t === 'subwaydel';
const isFacilityTool = (t: string): t is FacilityType => (FACILITY_TYPES as string[]).includes(t);

/** Construction tool: drag to lay a straight road / one-way / demolition, and show a preview */
export class ToolController {
  tool: Tool = 'pan';
  readonly overlay = new Graphics();
  /** Funds: whether it can be paid / pay (false if short). main connects it to the company */
  afford: (cost: number) => boolean = () => true;
  pay: (cost: number) => boolean = () => true;
  /** Whether new development is possible (false when the company's rating is the worst) */
  canBuild: () => boolean = () => true;
  /** Checking the placement area of the station tool (set by main) */
  stationPlanner: ((x: number, y: number) => StationPlan) | null = null;
  /** The vehicle center tool: the chosen place (null: follow the pointer) and the outline there (set by main) */
  centerTool: {
    pos: Tile | null;
    plan: (x: number, y: number) => { tiles: [number, number][]; ok: boolean; demolish: [number, number][]; level: [number, number][] };
  } | null = null;
  /** The chosen airport size and direction, and where its top-left tile is for a click at (x,y) (the airport is centred on the click) */
  airportSel: { sel: { size: AirportSize; axis: AirportAxis; design: number }; origin: (x: number, y: number) => { x: number; y: number } } | null = null;
  /** Checking the placement area of large facilities (set by main) */
  facilityPlanner: ((x: number, y: number, type: FacilityType) => FacilityPlan) | null = null;
  /** The chosen bus stop form (null: no form, plain blue hover). onlyValid shows every road tile that fits the form in green */
  stopForm: { form: StopForm; onlyValid: boolean } | null = null;
  /** The demolish tool: the one thing a click on (x,y) removes (set by main) */
  demolishTarget: ((x: number, y: number) => ClickTarget | null) | null = null;
  /** The thing under the pointer while the demolish tool is not dragging (null: nothing there) */
  aimed: ClickTarget | null = null;
  private start: Tile | null = null;
  private hover: Tile | null = null;
  private downAt = { x: 0, y: 0 };

  constructor(
    private map: GameMap,
    private camera: Camera,
    canvas: HTMLElement,
    private pick: (sx: number, sy: number) => Tile | null,
    /** Clicks of the stop/route tools */
    private onClickTile: (tool: Tool, tile: Tile) => void,
    /** A message about an action's result (whether a bridge or tunnel is possible, etc.) */
    public onMessage?: (msg: string) => void,
  ) {
    this.camera.touchPans = () => SINGLE.includes(this.tool);
    canvas.addEventListener('pointerdown', (e) => {
      if (this.camera.multiTouch) this.start = null;
      if (e.button !== 0 || this.tool === 'pan' || this.camera.multiTouch) return;
      this.start = this.pick(e.clientX, e.clientY);
      this.hover = this.start;
      this.downAt = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointermove', (e) => {
      this.hover = this.pick(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.button !== 0 || !this.start) return;
      if (this.camera.multiTouch) {
        // Do not build during a two-finger gesture
        this.start = null;
        return;
      }
      if (BUILD.includes(this.tool) && !this.canBuild()) {
        this.onMessage?.(tr('会社の評価が最悪のため、新規の開発はできません。待ち人数や渋滞を減らして評価を上げてください(撤去・路線編集・車両購入は可能です)'));
        this.start = null;
        return;
      }
      // On a touch screen, a swipe with a place-one-thing tool moves the map (the camera pans); only a tap places
      if (e.pointerType === 'touch' && SINGLE.includes(this.tool) && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > TAP_SLOP) {
        this.start = null;
        return;
      }
      // A hand that shakes a little while clicking must not turn a demolition click into an area
      const still = isDemolish(this.tool) && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) <= TAP_SLOP;
      const end = still ? this.start : (this.pick(e.clientX, e.clientY) ?? this.start);
      if (SINGLE.includes(this.tool)) this.onClickTile(this.tool, this.tool === 'airport' && this.airportSel ? this.airportSel.origin(end.x, end.y) : end);
      else this.apply(this.start, end);
      this.start = null;
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.start = null;
    });
  }

  setTool(t: Tool): void {
    this.tool = t;
    this.camera.leftPans = t === 'pan';
    this.start = null;
  }

  /** Rectangle drag range (with a cap) */
  private rect(a: Tile, b: Tile): Tile[] {
    return dragRect(a, b);
  }

  /** In communication (multiplayer): drag actions are sent to the server. Otherwise run locally */
  remoteBuild: ((tool: DragTool, a: Tile, b: Tile) => void) | null = null;
  /** Whether a station, a stop, or a depot on a tile keeps a bridge from passing over it (set by main) */
  bridgeBlocked: ((i: number) => boolean) | undefined;
  /** The subway tool: depth at the start and at the end of the line */
  subwayZ: [number, number] = [1, 1];

  private apply(a: Tile, b: Tile): void {
    if (this.remoteBuild) return this.remoteBuild(this.tool as DragTool, a, b);
    applyBuild(this.map, this.tool as DragTool, a, b, {
      z: this.subwayZ,
      blocked: this.bridgeBlocked,
      afford: (c) => this.afford(c),
      pay: (c) => this.pay(c),
      msg: (m) => this.onMessage?.(m),
    });
  }

  /** Every frame: draw the hover/drag range */
  draw(): void {
    const g = this.overlay;
    g.clear();
    this.aimed = null;
    if (this.tool === 'pan') return;
    const w = 2.5 / this.camera.zoom;
    if ((this.tool === 'center' || this.tool === 'subcenter') && this.centerTool) return this.drawCenterPreview(g, w);
    if (this.tool === 'stop' && this.stopForm) return this.drawStopFormPreview(g, w);
    if (!this.hover) return;
    if (RECT.includes(this.tool)) {
      let tl = this.start ? this.rect(this.start, this.hover) : [this.hover];
      if (isDemolish(this.tool) && tl.length === 1) {
        // Not dragging: outline the whole thing that a click removes (red if it cannot be removed)
        this.aimed = this.demolishTarget?.(this.hover.x, this.hover.y) ?? null;
        if (this.aimed) tl = this.aimed.tiles.map(([x, y]) => ({ x, y }));
      }
      const col = this.tool === 'raise' ? 0xffd24a : this.tool === 'lower' ? 0x9a7cff : isDemolish(this.tool) ? (this.aimed?.blocked ? 0xff4455 : 0xff8844) : 0x66ddff;
      const draw = tl.length <= 1500;
      for (const t of tl) {
        const lvl = this.map.inBounds(t.x, t.y) ? this.map.levelAt(t.x, t.y) : 0;
        const wx = (t.x - t.y) * 32;
        const wy = (t.x + t.y) * 16 - lvl * LEVEL_PX;
        if (draw)
          g.poly([wx, wy, wx + 32, wy + 16, wx, wy + 32, wx - 32, wy + 16])
            .fill({ color: col, alpha: 0.22 })
            .stroke({ width: w, color: col, alpha: 0.7 });
      }
      return;
    }
    if (this.tool === 'roadspan' || this.tool === 'railspan' || this.tool === 'railviaduct') return this.drawSpanPreview(g, w);
    if (this.tool === 'subway' || this.tool === 'subwaydel') return this.drawSubwayPreview(g, w);
    if (isFacilityTool(this.tool) && this.facilityPlanner) {
      const plan = this.facilityPlanner(this.hover.x, this.hover.y, this.tool);
      const color = plan.ok ? 0x66ff99 : 0xff4455;
      for (const [x, y] of plan.tiles) {
        const lvl = this.map.inBounds(x, y) ? this.map.levelAt(x, y) : 0;
        const wx = (x - y) * 32;
        const wy = (x + y) * 16 - lvl * LEVEL_PX;
        g.poly([wx, wy, wx + 32, wy + 16, wx, wy + 32, wx - 32, wy + 16])
          .fill({ color, alpha: 0.25 })
          .stroke({ width: w, color, alpha: 0.9 });
      }
      return;
    }
    if ((this.tool === 'station' || this.tool === 'substation') && this.stationPlanner) {
      const plan = this.stationPlanner(this.hover.x, this.hover.y);
      const color = plan.ok ? 0x66ff99 : 0xff4455;
      for (const [x, y] of plan.tiles) {
        const lvl = this.map.inBounds(x, y) ? this.map.levelAt(x, y) : 0;
        const wx = (x - y) * 32;
        const wy = (x + y) * 16 - lvl * LEVEL_PX;
        g.poly([wx, wy, wx + 32, wy + 16, wx, wy + 32, wx - 32, wy + 16])
          .fill({ color, alpha: 0.25 })
          .stroke({ width: w, color, alpha: 0.9 });
      }
      return;
    }
    const single = SINGLE.includes(this.tool);
    if (this.tool === 'airport') return this.drawAirportPreview(g);
    const tiles =
      this.start && !single
        ? (this.tool === 'rail' || this.tool === 'signalline' || this.tool === 'bulldoze' ? railLineTiles : lineTiles)(this.start.x, this.start.y, this.hover.x, this.hover.y)
        : [{ ...this.hover, d: 0 }];
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      let ok = true;
      if (this.start && (this.tool === 'road' || this.tool === 'oneway' || this.tool === 'rail')) {
        const can = this.tool === 'rail' ? canConnectRail : canConnect;
        // Whether this edge (or, at the end, the edge before it) can be laid
        if (tiles.length > 1) ok = i < tiles.length - 1 ? can(this.map, t.x, t.y, t.d, true) : can(this.map, t.x - DX8[t.d], t.y - DY8[t.d], t.d, true);
      }
      const lvl = this.map.inBounds(t.x, t.y) ? this.map.levelAt(t.x, t.y) : 0;
      const wx = (t.x - t.y) * 32;
      const wy = (t.x + t.y) * 16 - lvl * LEVEL_PX;
      const color = this.tool === 'bulldoze' ? 0xff8844 : single ? 0x66bbff : ok ? 0x66ff99 : 0xff4455;
      g.poly([wx, wy, wx + 32, wy + 16, wx, wy + 32, wx - 32, wy + 16])
        .fill({ color, alpha: 0.25 })
        .stroke({ width: w, color, alpha: 0.9 });
    }
  }

  /** Bus stop tool: the hovered tile in green/red by whether the chosen form fits, and (if asked) every fitting road tile in view */
  private drawStopFormPreview(g: Graphics, w: number): void {
    const sel = this.stopForm!;
    const diamond = (x: number, y: number, color: number, fill: number, line: number) => {
      const lvl = this.map.levelAt(x, y);
      const wx = (x - y) * 32;
      const wy = (x + y) * 16 - lvl * LEVEL_PX;
      g.poly([wx, wy, wx + 32, wy + 16, wx, wy + 32, wx - 32, wy + 16])
        .fill({ color, alpha: fill })
        .stroke({ width: w, color, alpha: line });
    };
    const fits = (x: number, y: number) => this.map.inBounds(x, y) && canPlaceForm(sel.form, this.map.road.get(this.map.idx(x, y)));
    if (sel.onlyValid) {
      // Visible tile range from the screen corners
      const W = window.innerWidth;
      const H = window.innerHeight;
      const cs = [this.camera.screenToWorld(0, 0), this.camera.screenToWorld(W, 0), this.camera.screenToWorld(0, H), this.camera.screenToWorld(W, H)].map((c) =>
        Camera.worldToTile(c.x, c.y),
      );
      const x0 = Math.max(0, Math.floor(Math.min(...cs.map((c) => c.x))) - 2);
      const x1 = Math.min(this.map.size - 1, Math.ceil(Math.max(...cs.map((c) => c.x))) + 4);
      const y0 = Math.max(0, Math.floor(Math.min(...cs.map((c) => c.y))) - 2);
      const y1 = Math.min(this.map.size - 1, Math.ceil(Math.max(...cs.map((c) => c.y))) + 4);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (fits(x, y)) diamond(x, y, 0x66ff99, 0.3, 0.8);
    }
    if (this.hover && this.map.inBounds(this.hover.x, this.hover.y)) {
      const ok = fits(this.hover.x, this.hover.y);
      diamond(this.hover.x, this.hover.y, ok ? 0x66ff99 : 0xff4455, 0.4, 1);
    }
  }

  /**
   * Outline of a vehicle center: its tracks, with the entrance (where the player joins the line) in yellow.
   * Before it is built, the buildings to be removed are orange (also the parts of a large building outside it) and the ground to be levelled light yellow
   */
  private drawCenterPreview(g: Graphics, w: number): void {
    const at = this.centerTool!.pos ?? this.hover;
    if (!at) return;
    const plan = this.centerTool!.plan(at.x, at.y);
    const key = (x: number, y: number) => y * this.map.size + x;
    const demolish = new Set(plan.demolish.map(([x, y]) => key(x, y)));
    const level = new Set(plan.level.map(([x, y]) => key(x, y)));
    const tile = (x: number, y: number, color: number, alpha: number) => {
      const lvl = this.map.inBounds(x, y) ? this.map.levelAt(x, y) : 0;
      const wx = (x - y) * 32;
      const wy = (x + y) * 16 - lvl * LEVEL_PX;
      g.poly([wx, wy, wx + 32, wy + 16, wx, wy + 32, wx - 32, wy + 16])
        .fill({ color, alpha })
        .stroke({ width: w, color, alpha: 0.9 });
    };
    const inside = new Set<number>();
    plan.tiles.forEach(([x, y], i) => {
      inside.add(key(x, y));
      if (!plan.ok) return tile(x, y, 0xff4455, 0.35);
      if (i === 0) return tile(x, y, 0xffd400, 0.75);
      const k = key(x, y);
      tile(x, y, demolish.has(k) ? 0xff8c1a : level.has(k) ? 0xfff27a : 0x66ff99, 0.35);
    });
    for (const [x, y] of plan.demolish) if (!inside.has(key(x, y))) tile(x, y, 0xff8c1a, 0.25);
  }

  /** Preview of a subway line: tiles take the colour of their depth (red if the line cannot be built) */
  private drawSubwayPreview(g: Graphics, w: number): void {
    const hover = this.hover;
    if (!hover) return;
    const a = this.start ?? hover;
    const del = this.tool === 'subwaydel';
    const line = this.start && !del ? subwayLine(a, hover, this.subwayZ[0], this.subwayZ[1]) : null;
    const tiles = this.start ? railLineTiles(a.x, a.y, hover.x, hover.y) : [{ x: a.x, y: a.y }];
    tiles.forEach((t, i) => {
      const lvl = this.map.inBounds(t.x, t.y) ? this.map.levelAt(t.x, t.y) : 0;
      const wx = (t.x - t.y) * 32;
      const wy = (t.x + t.y) * 16 - lvl * LEVEL_PX;
      const ok = this.map.inBounds(t.x, t.y) && (del || canDigAt(this.map, t.x, t.y));
      const depth = line?.[i]?.depth ?? this.subwayZ[0];
      const color = del ? 0xff8844 : !this.start ? DEPTH_COLORS[depth - 1] : line && ok ? DEPTH_COLORS[depth - 1] : 0xff4455;
      g.poly([wx, wy, wx + 32, wy + 16, wx, wy + 32, wx - 32, wy + 16])
        .fill({ color, alpha: 0.3 })
        .stroke({ width: w, color, alpha: 0.95 });
    });
  }

  private drawSpanPreview(g: Graphics, w: number): void {
    const a = this.start ?? this.hover;
    const b = this.hover;
    if (!a || !b) return;
    const mode = this.tool === 'roadspan' ? 'road' : 'rail';
    const plan = this.tool === 'railviaduct' ? planViaduct(this.map, a.x, a.y, b.x, b.y, this.bridgeBlocked) : planSpan(this.map, a.x, a.y, b.x, b.y, mode, this.bridgeBlocked);
    const color = !this.start ? 0x66bbff : plan.ok ? (plan.kind === 'tunnel' ? 0xffcc55 : 0x66ff99) : 0xff4455;
    const dragged = this.start ? lineTiles(a.x, a.y, b.x, b.y) : [{ x: a.x, y: a.y }];
    const used = plan.ok && this.start ? new Set(plan.tiles) : null;
    const diamond = (x: number, y: number, c: number, fillAlpha: number, lineAlpha: number) => {
      const lvl = this.map.inBounds(x, y) ? this.map.levelAt(x, y) : 0;
      const wx = (x - y) * 32;
      const wy = (x + y) * 16 - lvl * LEVEL_PX;
      g.poly([wx, wy, wx + 32, wy + 16, wx, wy + 32, wx - 32, wy + 16])
        .fill({ color: c, alpha: fillAlpha })
        .stroke({ width: w, color: c, alpha: lineAlpha });
    };
    // The dragged line; when the plan uses only a stretch of it (the automatic fit), that stretch is drawn strongly and the rest dimly
    for (const t of dragged) {
      const k = this.map.inBounds(t.x, t.y) ? this.map.idx(t.x, t.y) : -1;
      if (used && !used.has(k)) diamond(t.x, t.y, 0x99aab8, 0.08, 0.4);
      else diamond(t.x, t.y, color, 0.25, 0.9);
    }
  }

  private drawAirportPreview(g: Graphics): void {
    if (!this.hover) return;
    const sel = this.airportSel?.sel ?? { size: 'S' as AirportSize, axis: 'x' as AirportAxis, design: 0 };
    const o = this.airportSel ? this.airportSel.origin(this.hover.x, this.hover.y) : { x: this.hover.x - 1, y: this.hover.y - 1 };
    const L = buildLayout(sel.size, sel.axis, sel.design);
    const ok = canPlaceAirport(this.map, o.x, o.y, sel.size, sel.axis, sel.design);
    const lv0 = this.map.inBounds(o.x, o.y) ? this.map.levelAt(o.x, o.y) : 0;
    const diamond = (tx: number, ty: number, lvl: number): number[] => {
      const wx = (tx - ty) * 32;
      const wy = (tx + ty) * 16 - lvl * LEVEL_PX;
      return [wx, wy, wx + 32, wy + 16, wx, wy + 32, wx - 32, wy + 16];
    };
    // Each tile shows what it will become (runway, taxiway, stand, terminal...); a tile that cannot be built on is red
    for (let j = 0; j < L.h; j++) {
      for (let i = 0; i < L.w; i++) {
        const tx = o.x + i;
        const ty = o.y + j;
        const lvl = this.map.inBounds(tx, ty) ? this.map.levelAt(tx, ty) : 0;
        const good = airportTileOk(this.map, tx, ty, lv0);
        g.poly(diamond(tx, ty, lvl)).fill({ color: good ? (AIR_COLORS_HEX[L.codes[j * L.w + i]] ?? 0x888888) : 0xff4455, alpha: good ? 0.72 : 0.6 });
      }
    }
    // The outline of the whole airport: green when it can be placed, red when not
    const corners = [
      [o.x, o.y],
      [o.x + L.w, o.y],
      [o.x + L.w, o.y + L.h],
      [o.x, o.y + L.h],
    ].map(([cx, cy]) => {
      const lvl = this.map.inBounds(Math.min(cx, o.x + L.w - 1), Math.min(cy, o.y + L.h - 1)) ? this.map.levelAt(Math.min(cx, o.x + L.w - 1), Math.min(cy, o.y + L.h - 1)) : lv0;
      return [(cx - cy) * 32, (cx + cy) * 16 - lvl * LEVEL_PX];
    });
    g.poly(corners.flat()).stroke({ width: 3 / this.camera.zoom, color: ok ? 0x66ff99 : 0xff4455, alpha: 0.95 });
  }
}
