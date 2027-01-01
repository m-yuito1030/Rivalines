import { $ } from './dom';
import { onLangChange, tr } from '../i18n';
import { yen } from '../../shared/sim/economy/economy';
import { CENTER_MAX_CARS, CENTER_MAX_TRACKS, CENTER_MIN_CARS, type CenterShape, centerCost, centerTiles } from '../../shared/world/vehicleCenter';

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
  /** Why it cannot be built there (set by main) */
  check: (x: number, y: number) => string | undefined = () => undefined;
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

  /** The tiles the center would take with its entrance at (x,y), and whether it fits */
  plan(x: number, y: number): { tiles: [number, number][]; ok: boolean } {
    return { tiles: centerTiles(x, y, this.shape), ok: !this.check(x, y) };
  }

  render(): void {
    $('cTracks').textContent = tr('{n}本', { n: this.shape.tracks });
    $('cCars').textContent = tr('{n}両', { n: this.shape.cars });
    $('cDepthRow').hidden = !this.under;
    $('cPrice').textContent = yen(centerCost(this.shape, this.under));
    const why = this.pos ? this.check(this.pos.x, this.pos.y) : undefined;
    $('cNote').textContent = !this.pos ? tr('地図を押して、出入口の場所を決めます') : why ? tr('ここには建てられません: {reason}', { reason: tr(why) }) : tr('ここに建てられます');
    $<HTMLButtonElement>('cBuild').disabled = !this.pos || !!why;
  }
}
