import { describe, expect, it } from 'vitest';
import { keepScroll } from './keepScroll';

const table = (heads: string[], scrollLeft = 0) => ({ scrollLeft, querySelectorAll: () => heads.map((textContent) => ({ textContent })) });
const rootOf = (tables: ReturnType<typeof table>[]) => {
  const root = { tables, querySelectorAll: () => root.tables };
  return root;
};
const run = (root: ReturnType<typeof rootOf>, next: ReturnType<typeof table>[]) => keepScroll(root as unknown as ParentNode, () => (root.tables = next));

describe('keepScroll', () => {
  it('書き直しても、表の横スクロールの位置が残る', () => {
    const root = rootOf([table(['街', '入札'], 180), table(['街', '持ち主'])]);
    run(root, [table(['街', '入札']), table(['街', '持ち主'])]);
    expect(root.tables.map((t) => t.scrollLeft)).toEqual([180, 0]);
  });

  it('前にある表が消えても、別の表に位置が移らない', () => {
    const root = rootOf([table(['街', '入札'], 180), table(['街', '持ち主'], 40)]);
    run(root, [table(['街', '持ち主'])]);
    expect(root.tables.map((t) => t.scrollLeft)).toEqual([40]);
  });
});
