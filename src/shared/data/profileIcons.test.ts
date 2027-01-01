/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import table from './profileIcons.json';

/** Width and height of a WebP file, read from its header (VP8X, VP8 or VP8L). */
function webpSize(buf: Buffer): { w: number; h: number } {
  expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
  expect(buf.toString('ascii', 8, 12)).toBe('WEBP');
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
  if (chunk === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) };
  }
  return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
}

const atlas = webpSize(readFileSync(new URL('../../../public/assets/profile-icons.webp', import.meta.url)));

describe('profileIcons.json: プロフィールの絵の表', () => {
  it('40種類あり、番号の順に種類(バス・電車・リニア・飛行機・駅・街並み)が並ぶ', () => {
    expect(table.icons).toHaveLength(40);
    expect(table.kinds).toEqual(['bus', 'train', 'maglev', 'air', 'station', 'town']);
    const order = table.icons.map((i) => table.kinds.indexOf(i.kind));
    expect(order.every((k) => k >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(table.icons.map((i) => i.key)).size).toBe(40);
  });

  it('どの絵も 64×64(アトラスでは 128×128)の枠を持ち、枠がアトラスの外に出ず、重ならない', () => {
    expect(table.size).toBe(64);
    const seen = new Set<string>();
    for (const { f } of table.icons) {
      const [x, y, w, h, ax, ay] = f;
      expect([w, h, ax, ay]).toEqual([128, 128, 64, 64]);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(atlas.w);
      expect(y + h).toBeLessThanOrEqual(atlas.h);
      seen.add(`${x},${y}`);
    }
    expect(seen.size).toBe(40);
  });

  it('番号は固定(保存されるので、今ある番号の絵を入れ替えない)', () => {
    expect(table.icons.slice(0, 3).map((i) => i.key)).toEqual(['city-bus-blue', 'city-bus-green', 'articulated-bus']);
    expect(table.icons[10].key).toBe('shinkansen');
    expect(table.icons[17].key).toBe('maglev-white');
    expect(table.icons[21].key).toBe('jumbo-jet');
    expect(table.icons[27].key).toBe('wooden-station');
    expect(table.icons[39].key).toBe('park');
  });
});
