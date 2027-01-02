import { $ } from './dom';
import { onLangChange, tr } from '../i18n';
import { yen } from '../../shared/sim/economy/economy';
import { CENTER_MAX_CARS, CENTER_MAX_TRACKS, CENTER_MIN_CARS, type CenterShape, centerCost, centerTiles } from '../../shared/world/vehicleCenter';
import type { CenterBuildPlan } from '../../shared/sim/network/centerOps';

type Tile = { x: number; y: number };

/**
 * The vehicle center tool: how many tracks, how long, which way it faces, and to which side the tracks spread. A click on the map only chooses the place;
 * "Build here" builds it, so on a phone the outline can be checked and moved first.
 */
export class CenterPicker {
  readonly shape: CenterShape = { rot: 1, tracks: 4, cars: 10 };
  depth = 1;
  under = false;
  /** The chosen place of the entrance (null: the outline follows the pointer) */
  pos: Tile | null = null;
  private readonly el = $('centerOpts');
  /** Check and price the center at (x,y) with the current shape (set by main: the same planAdd the server runs) */
  planner: ((x: number, y: number) => CenterBuildPlan) | null = null;
  /** Changes whenever the map or the network changes (set by main), so the plan is only made again then */
  version: () => string = () => '';
  private memo: { key: string; plan: CenterBuildPlan | null } = { key: '', plan: null };
  onBuild: (at: Tile) => void = () => {};

  constructor() {
    const step = (id: string, apply: () => void) =>
      $(id).addEventListener('click', () => {
        apply();
        this.render();
      });
    const s = this.shape;
    step('cTracksDown', () => (s.tracks = Math.max(1, s.tracks - 1)));
    step('cTracksUp', () => (s.tracks = Math.min(CENTER_MAX_TRACKS, s.tracks + 1)));
    step('cCarsDown', () => (s.cars = Math.max(CENTER_MIN_CARS, s.cars - 2)));
    step('cCarsUp', () => (s.cars = Math.min(CENTER_MAX_CARS, s.cars + 2)));
    step('cRotate', () => (s.rot = (s.rot + 1) & 3));
    step('cReverse', () => (s.rot = (s.rot + 2) & 3));
    step('cMirror', () => {
      if (s.left) delete s.left;
      else s.left = true;
    });
    $('cDepth').addEventListener('change', () => {
      this.depth = Number($<HTMLSelectElement>('cDepth').value) || 1;
    });
    $('cBuild').addEventListener('click', () => this.pos && this.onBuild(this.pos));
    onLangChange(() => this.render());
    this.render();
  }

  setVisible(on: boolean, under: boolean): void {
    this.el.hidden = !on;
    this.under = under;
    this.pos = null;
    if (on) this.render();
  }

  choose(at: Tile): void {
    this.pos = at;
    this.render();
  }

  /**
   * The plan for the entrance at (x,y). The outline is drawn every frame, so it is remembered and made again only
   * when the place, the shape, surface or subway, or the map changes
   */
  private site(x: number, y: number): CenterBuildPlan | null {
    const s = this.shape;
    const key = `${x},${y},${s.rot},${s.tracks},${s.cars},${s.left ? 1 : 0},${this.under ? 1 : 0},${this.version()}`;
    if (this.memo.key !== key) this.memo = { key, plan: this.planner?.(x, y) ?? null };
    return this.memo.plan;
  }

  /** The tiles the center would take with its entrance at (x,y), whether it fits, and the tiles cleared first: buildings removed and ground levelled */
  plan(x: number, y: number): { tiles: [number, number][]; ok: boolean; demolish: [number, number][]; level: [number, number][] } {
    const p = this.site(x, y);
    const ok = !!p && !p.reason;
    return { tiles: centerTiles(x, y, this.shape), ok, demolish: ok ? p.plan.buildingTiles : [], level: ok ? p.plan.levelTiles : [] };
  }

  render(): void {
    $('cTracks').textContent = tr('{n}本', { n: this.shape.tracks });
    $('cCars').textContent = tr('{n}両', { n: this.shape.cars });
    $('cDepthRow').hidden = !this.under;
    const p = this.pos ? this.site(this.pos.x, this.pos.y) : null;
    const why = p?.reason;
    const cost = p && !why ? p.cost : undefined;
    $('cPrice').textContent = yen(cost?.build ?? centerCost(this.shape, this.under));
    // The breakdown only when the chosen place has buildings to remove or ground to level (never underground)
    const clearing = !!cost && !this.under && cost.total !== cost.build;
    $('cClearRows').hidden = !clearing;
    if (cost && clearing) {
      $('cTerraform').textContent = yen(cost.terraform);
      $('cDemolish').textContent = yen(cost.demolish);
      $('cTotal').textContent = yen(cost.total);
    }
    $('centerHow').hidden = this.under;
    $('cNote').textContent = !this.pos ? tr('地図を押して、出入口の場所を決めます') : why ? tr('ここには建てられません: {reason}', { reason: tr(why) }) : tr('ここに建てられます');
    $<HTMLButtonElement>('cBuild').disabled = !this.pos || !!why;
  }
}
