import { describe, expect, it } from 'vitest';
import { facilityGeom } from './buildingSprites';
import sheetInfo from '../../shared/data/facilitySprites.json';
import { SIZED_TYPES, facilityDims } from '../../shared/world/facilities';
import facilityDesigns from '../../shared/data/facilityDesigns.json';
import facilityDesigns2 from '../../shared/data/facilityDesigns2.json';
import civicDesigns from '../../shared/data/civicDesigns.json';
import sightDesigns from '../../shared/data/sightDesigns.json';

type Band = { w: number; h: number; y0: number; cx: number; cy: number };
const bands = sheetInfo as unknown as Record<string, { sizes: Record<string, Band> }>;

const FAC_3D_TYPES = ['hotel', 'hospital', 'stadium', 'amusement'];
const FAC2_TYPES = ['park', 'cinema', 'zoo', 'ski', 'beach', 'arena', 'convention', 'bizhotel', 'campus', 'golf', 'stationmall'] as const;
/** v2's facilities still use the older one-image-per-kind sheets (no 3D art yet) */
const SHEET_TYPES = ['parking', 'supermarket', 'resort', 'onsen'] as const;
const CIVIC_TYPES = ['school', 'cityhall', 'department', 'mall'] as const;

describe('facilityGeom: 施設スプライトの切り出しと描画位置', () => {
  it('立体モデルから作った学校・市役所・百貨店・モール: 敷地の中心に足元を合わせ、半分の大きさで描く', () => {
    for (const t of CIVIC_TYPES) {
      const table = (civicDesigns as unknown as Record<string, Record<string, (number[] | null)[]>>)[t];
      for (const size of ['S', 'M', 'L'] as const) {
        const n = size === 'L' ? 2 : 1;
        expect(table[size].length).toBeGreaterThan(0);
        table[size].forEach((fr, d) => {
          expect(fr).not.toBeNull();
          const g = facilityGeom({ type: t, design: d, size, w: n })!;
          expect(g).toMatchObject({ atlas: 'civic', sx: fr![0], sy: fr![1], sc: civicDesigns.sc });
          expect(g.dy).toBeCloseTo((n === 2 ? 0 : 16) - fr![5] * civicDesigns.sc);
        });
      }
    }
  });

  it('立体モデルから作った施設(ホテル・病院・スタジアム・遊園地): 敷地の中心に足元を合わせ、半分の大きさで描く', () => {
    for (const t of FAC_3D_TYPES as ('hotel' | 'hospital' | 'stadium' | 'amusement')[]) {
      const table = (facilityDesigns as unknown as Record<string, Record<string, (number[] | null)[]>>)[t];
      for (const size of ['S', 'M', 'L'] as const) {
        const n = facilityDims(t, size).w;
        expect(table[size].length).toBe((bands[t] as unknown as { count: number }).count);
        table[size].forEach((fr, d) => {
          expect(fr).not.toBeNull();
          const g = facilityGeom({ type: t, design: d, size, w: n })!;
          expect(g).toMatchObject({ atlas: 'facilities', sx: fr![0], sy: fr![1], w: fr![2], h: fr![3], sc: facilityDesigns.sc });
          expect(g.dy).toBeCloseTo(-(n - 2) * 16 - fr![5] * facilityDesigns.sc);
        });
      }
    }
  });

  it('立体モデルから作ったその他の施設(公園・映画館・動物園ほか11種): 敷地の中心に足元を合わせ、半分の大きさで描く', () => {
    for (const t of FAC2_TYPES) {
      const table = (facilityDesigns2 as unknown as Record<string, Record<string, (number[] | null)[]>>)[t];
      for (const size of ['S', 'M', 'L'] as const) {
        const n = facilityDims(t, size).w;
        expect(table[size].length).toBe((bands[t] as unknown as { count: number }).count);
        table[size].forEach((fr, d) => {
          expect(fr).not.toBeNull();
          const g = facilityGeom({ type: t, design: d, size, w: n })!;
          expect(g).toMatchObject({ atlas: 'facilities2', sx: fr![0], sy: fr![1], w: fr![2], h: fr![3], sc: facilityDesigns2.sc });
          expect(g.dy).toBeCloseTo(-(n - 2) * 16 - fr![5] * facilityDesigns2.sc);
        });
      }
    }
  });

  it('名所: 立体モデルから作った 180 デザイン。S/Mは1タイル、Lは2x2で、敷地の中心に足元を合わせる', () => {
    for (const size of ['S', 'M', 'L'] as const) {
      const n = size === 'L' ? 2 : 1;
      expect(sightDesigns[size].length).toBe(180);
      sightDesigns[size].forEach((fr, d) => {
        expect(fr).not.toBeNull();
        const g = facilityGeom({ type: 'sight', design: d, size, w: n })!;
        expect(g).toMatchObject({ atlas: 'sights', sx: fr![0], sy: fr![1], w: fr![2], h: fr![3], sc: sightDesigns.sc });
        expect(g.dy).toBeCloseTo((n === 2 ? 0 : 16) - fr![5] * sightDesigns.sc);
      });
    }
  });

  it('描けないもの: デザインのない古い施設・スプライトのない種類は null', () => {
    expect(facilityGeom({ type: 'stadium', design: undefined, size: undefined, w: 4 })).toBeNull();
    expect(facilityGeom({ type: 'amusement', design: 2, size: undefined, w: 5 })).toBeNull();
    expect(facilityGeom({ type: 'stadium', design: 0, size: 'L', w: 4 })).not.toBeNull();
  });

  it('駐車場・スーパー・リゾートホテル・スーパー温泉: 従来の画像を等倍で使い、敷地の中心に足元を合わせる', () => {
    for (const t of SHEET_TYPES) {
      for (const size of ['S', 'M', 'L'] as const) {
        const n = facilityDims(t, size).w;
        const band = bands[t].sizes[size];
        const g = facilityGeom({ type: t, design: 6, size, w: n })!;
        expect(g).toMatchObject({ atlas: t, sx: band.w, sy: band.y0 + band.h, w: band.w, h: band.h, dx: -band.cx, dy: -(n - 2) * 16 - band.cy, sc: 1 });
      }
    }
  });

  it('サイズのある全ての種類に、描けるスプライトがある', () => {
    for (const t of SIZED_TYPES) {
      expect([...FAC_3D_TYPES, ...FAC2_TYPES, ...SHEET_TYPES]).toContain(t);
      for (const size of ['S', 'M', 'L'] as const) {
        expect(facilityGeom({ type: t, design: 0, size, w: facilityDims(t, size).w })).not.toBeNull();
      }
    }
  });
});

describe('housing-complex blocks', () => {
  it('the mark is told apart from ordinary buildings, and every design can be picked', async () => {
    const { DANCHI_DESIGNS, DANCHI_VARIANT, isDanchi, makeBuilding } = await import('../../shared/world/buildings');
    expect(isDanchi(makeBuilding(3, DANCHI_VARIANT, false))).toBe(true);
    expect(isDanchi(makeBuilding(3, 24, false))).toBe(false); // an ordinary big building
    expect(isDanchi(makeBuilding(2, DANCHI_VARIANT, false))).toBe(false); // a level-2 building with the medium mark is not a block
    expect(isDanchi(makeBuilding(3, DANCHI_VARIANT, true))).toBe(false); // nor an office
    const { danchiDesignOf } = await import('./buildingSprites');
    const seen = new Set<number>();
    for (let i = 0; i < 100000; i++) seen.add(danchiDesignOf(i / 100000));
    expect(seen.size).toBe(DANCHI_DESIGNS);
    expect(Math.max(...seen)).toBe(DANCHI_DESIGNS - 1);
    expect(danchiDesignOf(1)).toBe(DANCHI_DESIGNS - 1); // hv = 1 does not run off the end
  });
});
