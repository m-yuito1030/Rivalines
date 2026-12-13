import { STATION_KIT_BASE, STATION_KIT_COUNT, designName, planStation, type StationOptions, type StationPlan } from '../../shared/world/stations';
import type { GameMap } from '../../shared/world/gameMap';
import { $ } from './dom';
import { onLangChange, tr } from '../i18n';
import { drawStationPreview, loadStationSprites } from '../render/stationSprites';

/** Inputs for the station placement options (platform tracks, platform length, design, orientation) */
export class StationPicker {
  readonly opts: StationOptions = { axis: 1, len: 4, tracks: 1, design: STATION_KIT_BASE + 12 };
  /** What to do when a new station is near one of the company's own (not touching it: a touching one is always extended): false = a new station */
  joinNear = false;
  /** Depth (1-4) of an underground station, used where no subway track exists yet */
  depth = 1;
  private under = false;
  private readonly el = $('stationOpts');

  constructor() {
    const opts = this.opts;
    const bindOpt = (id: string, apply: (v: number) => void) => {
      const el = $<HTMLSelectElement | HTMLInputElement>(id);
      const sync = () => {
        apply(Number(el.value));
        const lab = document.getElementById(id + 'Val');
        if (lab) lab.textContent = el.value;
      };
      el.addEventListener('input', sync);
      sync();
    };
    // Let the 80 designs (20 styles x 4 variants) be chosen in groups by style. Show a preview of the chosen one
    const designSel = $<HTMLSelectElement>('optDesign');
    const fillDesigns = () => {
      designSel.innerHTML = '';
      for (let b = 0; b < STATION_KIT_COUNT / 4; b++) {
        const og = document.createElement('optgroup');
        og.label = tr(designName(STATION_KIT_BASE + b * 4)).replace(/\s*\(.*\)$/, '');
        for (let v = 0; v < 4; v++) {
          const d = STATION_KIT_BASE + b * 4 + v;
          const op = document.createElement('option');
          op.value = String(d);
          op.textContent = tr(designName(d));
          og.appendChild(op);
        }
        designSel.appendChild(og);
      }
      designSel.value = String(opts.design);
    };
    fillDesigns();
    $('optRand').addEventListener('click', () => {
      designSel.value = String(STATION_KIT_BASE + Math.floor(Math.random() * STATION_KIT_COUNT));
      designSel.dispatchEvent(new Event('input'));
    });
    const preview = () => drawStationPreview($<HTMLCanvasElement>('stPreview'), { ...opts, x0: 0, y0: 0 });
    bindOpt('optTracks', (v) => ((opts.tracks = v), preview()));
    bindOpt('optLen', (v) => ((opts.len = v), preview()));
    bindOpt('optDesign', (v) => {
      opts.design = v;
      $('optDesignInfo').textContent = tr('デザイン {n} / {total}: {name}', { n: v - STATION_KIT_BASE + 1, total: STATION_KIT_COUNT, name: tr(designName(v)) });
      preview();
    });
    bindOpt('optStDepth', (v) => (this.depth = v));
    document.querySelectorAll<HTMLInputElement>('input[name=stJoin]').forEach((r) => r.addEventListener('change', () => r.checked && (this.joinNear = r.value === 'near')));
    bindOpt('optAxis', (v) => ((opts.axis = v as 0 | 1), preview()));
    // When the language changes, rebuild the list of design names and the description
    onLangChange(() => {
      fillDesigns();
      designSel.dispatchEvent(new Event('input'));
    });
    // After the images finish loading, draw the preview again
    void loadStationSprites().then(preview);
  }

  /** Show the panel for the surface station tool, or (under=true) for the underground one, which also asks for the depth */
  setVisible(on: boolean, under = false): void {
    this.el.hidden = !on;
    this.under = on && under;
    $('optDepthRow').hidden = !this.under;
  }

  /** Whether the panel is in underground mode */
  get isUnder(): boolean {
    return this.under;
  }

  /** The line under the choice: what would happen at the pointer (empty: nothing is near) */
  setNote(text: string): void {
    const el = $('stJoinNote');
    if (el.textContent !== text) el.textContent = text;
  }

  /** Whether it can be placed at (x,y) (for the preview) */
  plan(map: GameMap, x: number, y: number, occupied: (idx: number) => boolean): StationPlan {
    return planStation(map, x, y, this.opts, occupied);
  }
}
