import { describe, expect, it } from 'vitest';
import { collect, glossaryRules, runChecks } from '../scripts/japanese-check';

describe('日本語の品質(用語集・スタイルガイドの検査)', () => {
  it('用語集の「使わない表記」を読み取れ、検査する文章が十分にある', () => {
    const rules = glossaryRules().map((r) => r.id);
    for (const t of ['term:本稼働', 'term:次期バージョン', 'term:競り', 'term:ユーザー']) expect(rules).toContain(t);
    expect(collect().length).toBeGreaterThan(1000);
  });
  it('エラー(用語集の使わない表記・禁止表現・句読点の重なり)が 0 件(直し方は docs/JAPANESE_QA.md)', () => {
    const errors = runChecks().filter((f) => f.level === 'error');
    expect(errors.map((f) => `[${f.rule}] ${f.where}: ${f.text.slice(0, 80)}  → ${f.hint}`)).toEqual([]);
  });
  it('検査が働く: 使わない表記や禁止表現を含む文は、エラーになる', () => {
    const f = runChecks([
      { where: 'test', text: '本稼働で遊ぶ', kind: 'ui' },
      { where: 'test', text: '次期バージョンを試す', kind: 'ui' },
      { where: 'test', text: '競りに参加する', kind: 'ui' },
      { where: 'test', text: '道路を建設することが可能です。', kind: 'ui' },
      { where: 'test', text: 'ログインしていただく必要があります。', kind: 'ui' },
      { where: 'test', text: 'ワールドを選択してください。。', kind: 'ui' },
      { where: 'test', text: '世界各国の通貨に対応しています。', kind: 'ui' },
    ]);
    const rules = f.filter((x) => x.level === 'error').map((x) => x.rule);
    for (const r of ['term:本稼働', 'term:次期バージョン', 'term:競り', 'ban:することが可能', 'ban:いただく必要', 'typo:句読点の重なり']) expect(rules).toContain(r);
    expect(f.some((x) => x.rule === 'term:世界')).toBe(false); // 世界各国 は別の意味
  });
});
