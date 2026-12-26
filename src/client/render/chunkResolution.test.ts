import { describe, expect, it } from 'vitest';
import { pickResolution, type View } from './chunkRenderer';

/** The visible area of a phone screen (430 x 900 CSS px) at a zoom, centred on the origin */
const phoneView = (zoom: number): View => {
  const w = 430 / zoom;
  const h = 900 / zoom;
  return { zoom, left: -w / 2, right: w / 2, top: -h / 2, bottom: h / 2 } as View;
};

describe('pickResolution: テクスチャの細かさ', () => {
  it('デスクトップ: 近いと2倍、中間は1倍、遠いと0.5倍', () => {
    expect(pickResolution(phoneView(1.5), false, 0.5)).toBe(2);
    expect(pickResolution(phoneView(0.8), false, 0.5)).toBe(1);
    expect(pickResolution(phoneView(0.3), false, 0.5)).toBe(0.5);
  });
  it('スマホ: 引くほど画面に入る区画が増えるので、細かさは下がるだけ(上がらない)', () => {
    let prev = 3;
    for (const z of [2, 1.5, 1, 0.8, 0.6, 0.5, 0.4, 0.3]) {
      const r = pickResolution(phoneView(z), true, 0.4);
      expect(r).toBeLessThanOrEqual(prev);
      prev = r;
    }
  });
  it('スマホ: 拡大すると 2 倍、少し引いても 1 倍以上を保つ', () => {
    expect(pickResolution(phoneView(1.5), true, 0.4)).toBe(2);
    expect(pickResolution(phoneView(0.5), true, 0.4)).toBeGreaterThanOrEqual(1);
  });
});
