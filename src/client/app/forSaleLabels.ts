import { type Container, Text } from 'pixi.js';
import { Camera } from '../render/camera';
import { tr } from '../i18n';
import { LEVEL_PX } from '../../shared/world/constants';
import type { Facility } from '../../shared/world/facilities';
import type { GameMap } from '../../shared/world/gameMap';
import { askingPrice, isOpenForSale, listingLeft } from '../../shared/sim/facility/listings';
import { yen } from '../../shared/sim/economy/economy';

/** So it is clear a property is for sale, show "For sale ¥price N days left" above it (only when zoomed in; zoomed far out it would be all text) */
export const FORSALE_MIN_ZOOM = 0.18;

export class ForSaleLabels {
  private texts = new Map<number, Text>();
  /** The properties for sale, refreshed twice a second: scanning every facility of the world each frame (and again for each label) made frames slow in a big world */
  private listed: Facility[] = [];
  private listedIds = new Set<number>();
  private listedAt = -Infinity;

  constructor(
    private layer: Container,
    private map: GameMap,
    private day: () => number,
  ) {}

  private refresh(): void {
    const now = performance.now();
    if (now - this.listedAt < 500) return;
    this.listedAt = now;
    this.listed = this.map.facilities.filter(isOpenForSale);
    this.listedIds = new Set(this.listed.map((f) => f.id));
  }

  update(camera: { x: number; y: number; zoom: number }, w: number, h: number): void {
    this.refresh();
    const seen = new Set<number>();
    const day = this.day();
    if (camera.zoom >= FORSALE_MIN_ZOOM) {
      for (const f of this.listed) {
        // A little above the centre of the site (by the facility's height)
        const cx = f.x0 + f.w / 2;
        const cy = f.y0 + f.h / 2;
        const wp = Camera.tileToWorld(cx, cy);
        const lvl = this.map.levelAt(Math.floor(cx), Math.floor(cy));
        const x = (wp.x - camera.x) * camera.zoom + w / 2;
        const y = (wp.y - lvl * LEVEL_PX - camera.y) * camera.zoom + h / 2 - (40 + 22 * f.w) * camera.zoom;
        if (x < -140 || x > w + 140 || y < -40 || y > h + 40) continue; // off screen: no label is made for it
        const label = this.labelFor(f);
        const text = tr('売出 {price} あと{days}日', { price: yen(askingPrice(f)), days: listingLeft(f, day) });
        if (label.text !== text) label.text = text;
        label.visible = true;
        label.position.set(x, y);
        seen.add(f.id);
      }
    }
    for (const [id, t] of this.texts) {
      if (seen.has(id)) continue;
      // Clean up the labels of properties no longer for sale (bought or demolished)
      if (!this.listedIds.has(id)) {
        t.destroy();
        this.texts.delete(id);
      } else t.visible = false;
    }
  }

  private labelFor(f: Facility): Text {
    let t = this.texts.get(f.id);
    if (!t) {
      t = new Text({ text: '', style: { fontSize: 12, fill: 0xffd34d, stroke: { color: 0x000000, width: 3 }, fontFamily: 'sans-serif', fontWeight: 'bold' } });
      t.anchor.set(0.5, 1);
      this.layer.addChild(t);
      this.texts.set(f.id, t);
    }
    return t;
  }
}
