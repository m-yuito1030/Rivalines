import { describe, expect, it } from 'vitest';
import { clampPos, loadPos, savePos } from './toolWindow';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('建設の小窓の位置', () => {
  it('覚えた位置で次も開く(種類ごと)', () => {
    const s = memory();
    savePos('rail', { x: 120, y: 300 }, s);
    expect(loadPos('rail', s)).toEqual({ x: 120, y: 300 });
    expect(loadPos('road', s)).toBeNull();
  });

  it('壊れた値は覚えていないものとして扱う', () => {
    const s = memory();
    s.setItem('rv.toolwin.rail', '{"x":"a"}');
    expect(loadPos('rail', s)).toBeNull();
    s.setItem('rv.toolwin.rail', 'not json');
    expect(loadPos('rail', s)).toBeNull();
  });

  it('画面の外の位置は画面の中へ戻す(下の帯の上まで)', () => {
    expect(clampPos({ x: 1800, y: 900 }, 400, 90, 1280, 800, 62)).toEqual({ x: 880, y: 648 });
    expect(clampPos({ x: -30, y: -5 }, 400, 90, 1280, 800, 62)).toEqual({ x: 0, y: 0 });
    expect(clampPos({ x: 100, y: 200 }, 400, 90, 1280, 800, 62)).toEqual({ x: 100, y: 200 });
  });
});
