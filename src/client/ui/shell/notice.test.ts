import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_MS, NoticeStack, type Notice, type NoticeView } from './notice';

let shown: readonly Notice[] = [];
let closeBtn: (key: string) => void = () => {};
let actBtn: (n: Notice) => void = () => {};
const view: NoticeView = (s, close, act) => {
  shown = s;
  closeBtn = close;
  actBtn = act;
};
const n = (key: string, more: Partial<Notice> = {}): Notice => ({ key, title: key, body: '', level: 'info', ...more });
const keys = () => shown.map((s) => s.key);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('知らせ', () => {
  it('同じ key の知らせは重ねず、新しい内容で置き換える', () => {
    const st = new NoticeStack(view, () => {});
    st.push(n('delay', { body: '1' }));
    st.push(n('delay', { body: '2' }));
    expect(shown.map((s) => s.body)).toEqual(['2']);
  });

  it('置き換えたら、古い知らせの onClose が1回呼ばれる(出ているものも、待っているものも)', () => {
    const st = new NoticeStack(view, () => {});
    const shownOld = vi.fn();
    const waitOld = vi.fn();
    const same = n('s', { mode: 'stay', onClose: vi.fn() });
    st.push(n('a', { mode: 'stay', onClose: shownOld }));
    st.push(same);
    st.push(n('c', { mode: 'stay' }));
    st.push(n('w', { mode: 'stay', onClose: waitOld }));
    st.push(n('a', { mode: 'stay' }));
    st.push(n('w', { mode: 'stay' }));
    st.push(same);
    expect(shownOld).toHaveBeenCalledTimes(1);
    expect(waitOld).toHaveBeenCalledTimes(1);
    expect(same.onClose).not.toHaveBeenCalled();
    expect(keys()).toEqual(['a', 's', 'c']);
  });

  it('同時に出すのは3つまでで、古い auto から消す', () => {
    const st = new NoticeStack(view, () => {});
    st.push(n('s1', { mode: 'stay' }));
    st.push(n('a1'));
    st.push(n('a2'));
    st.push(n('a3'));
    expect(keys()).toEqual(['s1', 'a2', 'a3']);
  });

  it('stay が3つを超えると、あふれた分は待ち、空いたら出る', () => {
    const st = new NoticeStack(view, () => {});
    for (const k of ['s1', 's2', 's3', 's4']) st.push(n(k, { mode: 'stay' }));
    expect(keys()).toEqual(['s1', 's2', 's3']);
    closeBtn('s1');
    expect(keys()).toEqual(['s2', 's3', 's4']);
  });

  it('auto は数秒で消え、stay は閉じるまで残る。閉じると onClose が1回呼ばれる', () => {
    const onClose = vi.fn();
    const st = new NoticeStack(view, () => {});
    st.push(n('a'));
    st.push(n('s', { mode: 'stay', onClose }));
    vi.advanceTimersByTime(AUTO_MS * 3);
    expect(keys()).toEqual(['s']);
    closeBtn('s');
    closeBtn('s');
    expect(keys()).toEqual([]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('行き先のボタンでその場所へ移り、知らせを閉じる', () => {
    const go = vi.fn();
    const st = new NoticeStack(view, go);
    st.push(n('acc', { mode: 'stay', action: { label: '見る', go: { kind: 'vehicle', id: 7 } } }));
    actBtn(shown[0]);
    expect(go).toHaveBeenCalledWith({ kind: 'vehicle', id: 7 });
    expect(keys()).toEqual([]);
  });
});
