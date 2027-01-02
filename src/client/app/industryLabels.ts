import { type Container, Graphics, Text } from 'pixi.js';
import { Camera } from '../render/camera';
import { tr } from '../i18n';
import { LEVEL_PX } from '../../shared/world/constants';
import type { GameMap } from '../../shared/world/gameMap';
import { CARGO_NAMES, IND_SIZE, INDUSTRY_SPECS, type IndustryKind } from '../../shared/sim/industry/config';
import type { IndustryView } from '../../shared/sim/industry/types';
import { industrySpritesReady } from '../render/industrySprites';

/** Not drawn when zoomed out beyond this (the whole map would be covered in text) */
export const INDUSTRY_MIN_ZOOM = 0.1;

/** Outline colour of each kind (raw material brown, processing grey, factory blue) */
const COLOR: Record<IndustryKind, number> = {
  mine: 0xc08a4a,
  mill: 0x9aa4b0,
  factory: 0x5f9be0,
  // v3: the food and wood chains
  farm: 0x9bbf4a,
  port: 0x3f9fb5,
  foodplant: 0xd9a03f,
  forest: 0x4f8a4a,
  sawmill: 0xa5784a,
};

/** The line under an industry's name: working rate, and why it is standing still */
export function industryStatus(i: IndustryView): string {
  const spec = INDUSTRY_SPECS[i.kind];
  if (spec.inputs && i.idle) return tr('停止中({input}が届いていません)', { input: spec.inputs.map((k) => tr(CARGO_NAMES[k])).join(tr('、')) });
  return tr('稼働率 {rate}%', { rate: i.rate });
}

/** Industries on the map: a label with the name and the working rate, and an outline of the site when its picture is missing (worlds with industry only) */
export class IndustryLabels {
  private texts = new Map<number, Text>();
  private g = new Graphics();

  constructor(
    private layer: Container,
    private map: GameMap,
    private list: () => IndustryView[],
    private spritesReady: () => boolean = industrySpritesReady,
  ) {
    layer.addChild(this.g);
  }

  update(camera: { x: number; y: number; zoom: number }, w: number, h: number): void {
    this.g.clear();
    const seen = new Set<number>();
    if (camera.zoom >= INDUSTRY_MIN_ZOOM) {
      for (const i of this.list()) {
        const size = IND_SIZE[i.kind];
        const lvl = this.map.levelAt(i.x + Math.floor(size / 2), i.y + Math.floor(size / 2));
        const pt = (tx: number, ty: number) => {
          const wp = Camera.tileToWorld(tx, ty);
          return { x: (wp.x - camera.x) * camera.zoom + w / 2, y: (wp.y - lvl * LEVEL_PX - camera.y) * camera.zoom + h / 2 };
        };
        const c = pt(i.x + size / 2, i.y + size / 2);
        if (c.x < -200 || c.x > w + 200 || c.y < -80 || c.y > h + 80) continue;
        // The sites are drawn with the map (industrySprites). The outline stays only while that picture is missing: before the atlas is loaded or when it failed, and for legacy sites that are not drawn
        if (i.unreserved || !this.spritesReady()) {
          const corners = [pt(i.x, i.y), pt(i.x + size, i.y), pt(i.x + size, i.y + size), pt(i.x, i.y + size)];
          this.g.poly(corners.flatMap((p) => [p.x, p.y])).fill({ color: COLOR[i.kind], alpha: i.unreserved ? 0.12 : 0.35 });
          this.g.poly(corners.flatMap((p) => [p.x, p.y])).stroke({ color: COLOR[i.kind], width: 2, alpha: 0.9 });
        }
        const label = this.labelFor(i.id);
        const text = `${tr(INDUSTRY_SPECS[i.kind].name)}\n${industryStatus(i)}`;
        if (label.text !== text) label.text = text;
        label.style.fill = i.idle ? 0xff8a7a : 0xffffff;
        label.visible = true;
        label.position.set(c.x, c.y - 10 * Math.max(1, camera.zoom * 2));
        seen.add(i.id);
      }
    }
    for (const [id, t] of this.texts) {
      if (seen.has(id)) continue;
      t.destroy();
      this.texts.delete(id);
    }
  }

  private labelFor(id: number): Text {
    let t = this.texts.get(id);
    if (!t) {
      t = new Text({ text: '', style: { fontSize: 12, fill: 0xffffff, stroke: { color: 0x000000, width: 3 }, fontFamily: 'sans-serif', fontWeight: 'bold', align: 'center' } });
      t.anchor.set(0.5, 1);
      this.layer.addChild(t);
      this.texts.set(id, t);
    }
    return t;
  }
}
