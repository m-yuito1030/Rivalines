import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { collect, glossaryRules, parseReviews, reviewFindings, runChecks, sentencesInCode, textHash } from '../scripts/japanese-check';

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

  it('新しい文・直した文には、確認の記録がある(手順は docs/JAPANESE_RULES.md)', () => {
    expect(reviewFindings().map((f) => `[${f.rule}] ${f.where}: ${f.text.slice(0, 80)}  → ${f.hint}`)).toEqual([]);
  });
  it('規約の前からある文の控え(baseline.txt)は、変更しない', () => {
    const sha = createHash('sha256')
      .update(readFileSync(new URL('../docs/japanese-review/baseline.txt', import.meta.url), 'utf8').replace(/\r/g, ''))
      .digest('hex');
    expect(sha, 'baseline.txt に足さず、docs/japanese-review/ に記録してください').toBe('957334794f25c15d153f46776f22dd6ae55d0b9c82fbfc40f667bb2e251fd5ad');
  });
  it('記録の検査が働く: 記録なし・根拠なしはエラー、そろっていれば通る', () => {
    const items = [{ where: 'test', text: '車両基地を|開く', kind: 'ui' as const }];
    const rules = (row: string, base = new Set<string>()) =>
      reviewFindings(items, parseReviews('t.md', `| 文 | 種類 | 比べた案 | 根拠 |\n|---|---|---|---|\n${row}`), base).map((f) => f.rule);
    expect(rules('')).toEqual(['review:未確認の文']);
    expect(rules('', new Set([textHash(items[0].text)]))).toEqual([]);
    expect(rules('| 車両基地を\\|開く | 名称 | 基地へ | なんとなく自然に読めるため |')).toEqual(['review:記録の不備']);
    expect(rules('| 車両基地を\\|開く | 名称 |  | 用語集: 車両基地 |')).toEqual(['review:記録の不備']);
    expect(rules('| 車両基地を\\|開く | 名称 | 基地へ | 用語集: 車両基地 |')).toEqual([]);
  });
  it('プログラムに直接書いた文も集める', () => {
    expect(sentencesInCode("if (!x) return '自社とは提携できません';")).toEqual(['自社とは提携できません']);
    expect(sentencesInCode('io.msg(`資金が足りません(高架 ${yen(cost)})`);')).toEqual(['資金が足りません(高架 {…})']);
    expect(sentencesInCode("// '自社とは提携できません'")).toEqual([]);
  });
});
