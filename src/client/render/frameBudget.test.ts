import { describe, expect, it } from 'vitest';
import { FRAME_BUDGET, LongFrames } from './frameBudget';

describe('LongFrames', () => {
  it('長いフレームと、ひどく長いフレームを数える。普通のフレームは数えない', () => {
    const f = new LongFrames();
    f.add(0, 16);
    f.add(20, FRAME_BUDGET.longFrameMs + 1);
    f.add(60, FRAME_BUDGET.veryLongFrameMs + 1);
    expect(f.long).toBe(2);
    expect(f.veryLong).toBe(1);
  });

  it('窓(10秒)より古いフレームは数えない', () => {
    const f = new LongFrames(1000);
    f.add(0, 200);
    f.add(500, 200);
    f.add(1600, 10);
    expect(f.long).toBe(0);
    expect(f.veryLong).toBe(0);
  });

  it('一番長いフレームを覚え、少しずつ忘れる', () => {
    const f = new LongFrames();
    f.add(0, 300);
    expect(f.worst).toBe(300);
    for (let i = 1; i <= 100; i++) f.add(i * 16, 16);
    expect(f.worst).toBeLessThan(300);
    expect(f.worst).toBeGreaterThan(16);
  });
});
