import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { Transit } from '../../shared/sim/network/transit';
import { SEA_LEVEL } from '../../shared/world/constants';
import { GameMap } from '../../shared/world/gameMap';
import { ConstructionFx } from './constructionFx';
import { BACKGROUND, Daylight, addUnderground, mapGround, times, tintOf } from './dayTint';
import { TransitLayer } from './transitLayer';

const NIGHT = tintOf(0);

/** The world as main.ts puts it together */
function world() {
  const m = new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 1));
  const chunks = new Container();
  const backdrop = new Graphics();
  const tracks = new Graphics();
  const ground = mapGround(chunks);
  const root = new Container();
  root.addChild(ground);
  const layer = new TransitLayer(m, new Transit(m));
  root.addChild(layer.g);
  const fx = new ConstructionFx(m);
  root.addChild(fx.g);
  addUnderground(ground, backdrop, tracks);
  const overlay = new Graphics();
  root.addChild(overlay);
  const background: { color: number } = { color: BACKGROUND };
  const daylight = new Daylight(background, layer, [ground, fx.g]);
  return { root, ground, chunks, backdrop, tracks, layer, fx, overlay, background, daylight };
}

describe('夜の色付け', () => {
  it('地図の土台には、地下鉄の背景・チャンク・地下鉄の線路がこの順に入り、土台は一番下にある', () => {
    const w = world();
    expect(w.ground.children).toEqual([w.backdrop, w.chunks, w.tracks]);
    expect(w.root.children[0]).toBe(w.ground);
  });

  it('夜は土台・駅や車両の層(乗り物の層を除く)・工事の印・背景に色が付き、建てる予定地には付かない', () => {
    const w = world();
    w.daylight.update(NIGHT);
    const veh = (w.layer as unknown as { veh: Container }).veh;
    expect(w.ground.tint).toBe(NIGHT);
    expect(w.fx.g.tint).toBe(NIGHT);
    for (const c of w.layer.g.children) expect(c.tint).toBe(c === veh ? 0xffffff : NIGHT);
    expect(w.layer.g.tint).toBe(0xffffff);
    expect(w.overlay.tint).toBe(0xffffff);
    expect(w.background.color).toBe(times(BACKGROUND, NIGHT));
  });

  it('乗り物の絵は1つずつ、出すときにその時刻の色が付く', () => {
    const w = world();
    w.daylight.update(NIGHT);
    const layer = w.layer as unknown as { putTex(e: { tex: Texture; ax: number; ay: number }, u: number, v: number, lvl: number): void; veh: Container };
    layer.putTex({ tex: Texture.WHITE, ax: 0.5, ay: 0.5 }, 3, 3, 0);
    const sp = layer.veh.children[0] as Sprite;
    expect(sp.tint).toBe(NIGHT);
    w.daylight.update(0xffffff);
    layer.putTex({ tex: Texture.WHITE, ax: 0.5, ay: 0.5 }, 3, 3, 0);
    expect((layer.veh.children[1] as Sprite).tint).toBe(0xffffff);
  });

  it('地下鉄の画面(白)に戻すと、どの層の色も背景も元に戻る', () => {
    const w = world();
    w.daylight.update(NIGHT);
    w.daylight.update(0xffffff);
    expect(w.ground.tint).toBe(0xffffff);
    expect(w.fx.g.tint).toBe(0xffffff);
    for (const c of w.layer.g.children) expect(c.tint).toBe(0xffffff);
    expect(w.background.color).toBe(BACKGROUND);
  });
});
