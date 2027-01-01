import { describe, expect, it } from 'vitest';
import { PROFILE_ICON_COUNT, profileIconFrame } from './profileIcons';

describe('profileIcons: プロフィールの絵の枠', () => {
  it('0〜39 の番号で枠が取れ、範囲の外と小数は null(丸だけを出す)', () => {
    expect(PROFILE_ICON_COUNT).toBe(40);
    expect(profileIconFrame(0)).toEqual([0, 0, 128, 128, 64, 64]);
    expect(profileIconFrame(39)).toEqual([896, 512, 128, 128, 64, 64]);
    for (const bad of [-1, 40, 1.5, Number.NaN]) expect(profileIconFrame(bad)).toBeNull();
  });
});
