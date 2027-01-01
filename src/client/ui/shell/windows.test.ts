import { describe, expect, it } from 'vitest';
import { Windows } from './windows';

const win = () => {
  const w = {
    isOpen: false,
    open() {
      w.isOpen = true;
    },
    close() {
      w.isOpen = false;
    },
  };
  return w;
};

describe('全画面の窓', () => {
  it('1つ開くとほかは閉じる', () => {
    const ws = new Windows();
    const a = win();
    const b = win();
    ws.add(a);
    ws.add(b);
    a.open();
    b.open();
    expect([a.isOpen, b.isOpen]).toEqual([false, true]);
  });

  it('exclusive でない窓は、ほかを閉じないが、ほかが開くと閉じる', () => {
    const ws = new Windows();
    const a = win();
    const info = win();
    ws.add(a);
    ws.add(info, false);
    a.open();
    info.open();
    expect([a.isOpen, info.isOpen]).toEqual([true, true]);
    ws.closeAll(info);
    expect([a.isOpen, info.isOpen]).toEqual([false, true]);
    a.open();
    expect(info.isOpen).toBe(false);
  });
});
