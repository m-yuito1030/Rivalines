/**
 * Checks the Japanese text players read (screens, messages, the portal, the Japanese site and manual) against docs/JAPANESE_STYLE_GUIDE.md and
 * docs/JAPANESE_GLOSSARY.md. It finds what a machine can find (terms, banned phrases, punctuation, a few habits); whether a sentence reads naturally
 * still needs a person's (or Claude's) reading: docs/JAPANESE_QA.md.
 *
 *   npm run check:ja            list errors and warnings (exit code 1 if there is an error)
 *   npm run check:ja -- --all   every example of every warning
 *   npm run check:ja -- --json  the findings as JSON
 *   npm run check:ja -- --new   the texts without a review record, as table rows for docs/japanese-review/ (docs/JAPANESE_RULES.md)
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EN } from '../src/shared/i18n/en';
import { EN_NAMES } from '../src/shared/i18n/en/names';
import { JA } from '../src/shared/i18n/ja';
import { releases } from '../src/shared/releaseNews';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8');

export type Level = 'error' | 'warn';
export interface Finding {
  level: Level;
  rule: string;
  /** Where the text is (catalog key, file) */
  where: string;
  text: string;
  hint: string;
}
interface Item {
  where: string;
  text: string;
  /** 'ui' = screens and messages (short); 'prose' = the manual and site (long sentences are normal) */
  kind: 'ui' | 'prose';
}

// ---------------------------------------------------------------- the text to check
const stripTags = (s: string): string =>
  s
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();

export function collect(): Item[] {
  const items: Item[] = [];
  // 1. Screens and messages: the Japanese catalog, and every `ja:` key of the English catalog (the Japanese sentence the program uses)
  for (const [k, v] of Object.entries(JA)) items.push({ where: `ja/${k}`, text: v, kind: 'ui' });
  for (const k of Object.keys(EN)) if (k.startsWith('ja:') && !(k in EN_NAMES)) items.push({ where: 'tr()', text: k.slice(3), kind: 'ui' });
  // 2. The portal's Japanese text
  const portal = read('portal/portal.js');
  const a = portal.indexOf('\n    ja: {');
  const b = portal.indexOf('\n    },', a);
  if (a > 0 && b > a) {
    for (const m of portal.slice(a, b).matchAll(/^\s+(\w+):\s*\n?\s*(['"`])((?:\\.|(?!\2)[\s\S])*)\2/gm))
      items.push({ where: `portal/${m[1]}`, text: stripTags(m[3].replace(/\\'/g, "'")), kind: m[1].startsWith('about') || m[1].startsWith('feat') ? 'prose' : 'ui' });
  }
  // 3. The Japanese site and manual (the legal pages are not checked here: their wording is confirmed with the owner before it changes)
  for (const f of ['public/ja.html', 'public/manual.html', 'public/whatsnew.html']) {
    read(f)
      .split('\n')
      .forEach((line, i) => {
        const t = stripTags(line);
        if (/[ぁ-んァ-ヶ一-龠]/.test(t)) items.push({ where: `${f}:${i + 1}`, text: t, kind: 'prose' });
      });
  }
  // 4. The release news shown in the game
  for (const n of releases) items.push({ where: `releaseNews/${n.id}`, text: n.text.ja, kind: 'prose' });
  // 5. Sentences written directly in the code (reasons, errors) that are not in the catalog
  const known = new Set(items.map((i) => i.text));
  for (const f of sourceFiles()) {
    read(f)
      .split('\n')
      .forEach((line, i) => {
        for (const text of sentencesInCode(line)) if (!known.has(text)) items.push({ where: `${f}:${i + 1}`, text, kind: 'ui' });
      });
  }
  return items;
}

/** Files only the operator or a developer reads the output of */
const NOT_PLAYER = /\.test\.ts$|\/i18n\/|\/save\/|releaseNews|^server\/(admin|alerts|announcements|index|watchdog|usage)/;
const sourceFiles = (): string[] =>
  ['src', 'server']
    .flatMap((d) => (readdirSync(join(ROOT, d), { recursive: true }) as string[]).map((f) => `${d}/${f.replace(/\\/g, '/')}`))
    .filter((f) => f.endsWith('.ts') && !NOT_PLAYER.test(f))
    .sort();

/** Japanese sentences in the string literals of one line of code; `${...}` becomes {…}. HTML built around tr() is skipped: its texts are in the catalog */
export function sentencesInCode(line: string): string[] {
  if (/^\s*(\/\/|\*|\/\*)|console\.|new Error\(/.test(line)) return [];
  return [...line.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)]
    .map((m) => m[2].replace(/\$\{[^}]*\}/g, '{…}'))
    .filter((t) => !/<|\btr\(/.test(t) && /[ぁ-んァ-ヶ一-龠]/.test(t) && /(です|ます|ません|ました|ください|でした)(?:$|[。、()（）])/.test(t));
}

// ---------------------------------------------------------------- the review records (docs/JAPANESE_RULES.md)
const REVIEW_DIR = 'docs/japanese-review';
const oneLine = (s: string): string =>
  s
    .replace(/\\n|\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
export const textHash = (s: string): string => createHash('sha256').update(oneLine(s)).digest('hex').slice(0, 16);

export interface Review {
  file: string;
  text: string;
  kind: string;
  alternatives: string;
  basis: string;
}

/** The rows of the review tables: | 文 | 種類 | 比べた案 | 根拠 | (a "|" inside a cell is written "\\|") */
export function parseReviews(file: string, md: string): Review[] {
  return md
    .split('\n')
    .filter((l) => l.startsWith('|') && !/^\|\s*(文\s*\||-+)/.test(l))
    .map((l) => {
      const c = l
        .trim()
        .replace(/\|$/, '')
        .split(/(?<!\\)\|/)
        .slice(1)
        .map((x) => x.replace(/\\\|/g, '|').trim());
      return { file, text: c[0] ?? '', kind: c[1] ?? '', alternatives: c[2] ?? '', basis: c[3] ?? '' };
    });
}

/** What is missing in a record (undefined = complete) */
export function reviewProblem(r: Review): string | undefined {
  if (r.kind !== '名称' && r.kind !== '文') return '種類は「名称」か「文」';
  if (!r.alternatives || r.alternatives === '—' || oneLine(r.alternatives) === oneLine(r.text)) return '比べた案がない';
  if (r.kind === '名称' && !/https?:\/\/\S+|用語集[:：]\s*\S+/.test(r.basis)) return '名称の根拠に、見たページの URL か「用語集: 語」がない';
  if (r.kind === '文' && r.basis.length < 10) return '根拠が短すぎる';
  return undefined;
}

const loadReviews = (): Review[] =>
  readdirSync(join(ROOT, REVIEW_DIR))
    .filter((f) => f.endsWith('.md'))
    .flatMap((f) => parseReviews(`${REVIEW_DIR}/${f}`, read(`${REVIEW_DIR}/${f}`)));

/** Texts that are neither in the baseline (written before the rule) nor in a complete review record, and incomplete records */
export function reviewFindings(
  items: Item[] = collect(),
  reviews: Review[] = loadReviews(),
  baseline: Set<string> = new Set(read(`${REVIEW_DIR}/baseline.txt`).trim().split('\n')),
): Finding[] {
  const out: Finding[] = [];
  const done = new Set<string>(baseline);
  for (const r of reviews) {
    const problem = reviewProblem(r);
    if (problem) out.push({ level: 'error', rule: 'review:記録の不備', where: r.file, text: r.text, hint: problem });
    done.add(textHash(r.text)); // an incomplete record is reported once, above
  }
  for (const it of items) {
    const h = textHash(it.text);
    if (done.has(h)) continue;
    done.add(h);
    out.push({
      level: 'error',
      rule: 'review:未確認の文',
      where: it.where,
      text: it.text,
      hint: 'docs/JAPANESE_RULES.md の手順で確認し、docs/japanese-review/ に記録する(--new で表が出ます)',
    });
  }
  return out;
}

// ---------------------------------------------------------------- the rules
interface Rule {
  id: string;
  level: Level;
  re: RegExp;
  hint: string;
  /** Only for these kinds of text */
  kind?: Item['kind'];
}

/** The glossary's "do not use" column (docs/JAPANESE_GLOSSARY.md) */
export function glossaryRules(): Rule[] {
  const rules: Rule[] = [];
  for (const line of read('docs/JAPANESE_GLOSSARY.md').split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length < 4 || cells[0] === '英語' || /^-+$/.test(cells[0])) continue;
    const [, good, bad] = cells;
    for (const w of bad.split(/[,、]/).map((x) => x.trim())) {
      if (!w || w === '—' || w.includes('(')) continue;
      rules.push({ id: `term:${w}`, level: 'error', re: new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), hint: `用語集: 「${good}」に統一` });
    }
  }
  return rules;
}

const RULES: Rule[] = [
  // Errors: the writing habits the style guide bans outright
  { id: 'ban:行うことができる', level: 'error', re: /(を)?行うことができ/, hint: '「〜できます」' },
  { id: 'ban:することが可能', level: 'error', re: /することが可能/, hint: '「〜できます」' },
  { id: 'ban:いただく必要', level: 'error', re: /していただく必要/, hint: '「〜してください」' },
  { id: 'ban:あなたの会社を成長', level: 'error', re: /あなたの会社を成長/, hint: '「会社を発展させましょう」など、文脈に合わせて短く' },
  { id: 'ban:理想の交通網', level: 'error', re: /理想の交通網/, hint: '抽象的な言い回し。文脈に応じて簡潔に' },
  { id: 'ban:どちらの世界で遊びますか', level: 'error', re: /どちらの世界で遊びますか/, hint: '「プレイするワールドを選択してください。」' },
  { id: 'typo:句読点の重なり', level: 'error', re: /。。|、、|[。、]、|、。/, hint: '句読点が重なっています' },
  { id: 'typo:語尾の重なり', level: 'error', re: /(です|ます)(です|ます)/, hint: '語尾が重なっています' },
  // The world: 世界 means the game's world / server → ワールド (世界各国 / 世界観 / 世界中 are other meanings)
  { id: 'term:世界', level: 'error', re: /世界(?!各国|観|中|一)/, hint: '用語集: ゲームの世界・サーバーは「ワールド」' },
  // Warnings: candidates to read again
  { id: 'style:あなた', level: 'warn', re: /あなた/, hint: '日本語は主語を省く。「会社」「自社」などに' },
  { id: 'style:ぜひ・自由に・さまざま', level: 'warn', re: /ぜひ|自由に|さまざま|様々|素晴らしい|快適な/, hint: '意味のある所だけに' },
  { id: 'style:敬語の重なり', level: 'warn', re: /いただけ(ます|ません)|くださいませ|お[^\s、。]{1,6}になられ/, hint: '丁寧さが過剰になっていないか' },
  { id: 'style:半角の?', level: 'warn', re: /[ぁ-んァ-ヶ一-龠ー]\?(?!\.)/, hint: '疑問文の「?」は全角「？」' },
  { id: 'style:三点リーダ', level: 'warn', re: /[ぁ-んァ-ヶ一-龠ー]\.\.\./, hint: '「...」ではなく「…」' },
  { id: 'style:感嘆符', level: 'warn', re: /[ぁ-んァ-ヶ一-龠ー]!|！/, hint: '感嘆符は、できるだけ使わない' },
  { id: 'term:基地(単独)', level: 'warn', re: /(?<!車両)(?<!バス)基地/, hint: '用語集: 「車両基地」(狭い所の略だけ許す)' },
  { id: 'style:〜について', level: 'warn', re: /について(?:の説明)?(?:を行|します)/, hint: '前置き・直訳調になっていないか' },
  { id: 'style:自分は〜できません', level: 'warn', re: /自分は[^。]*できません/, hint: '「自分自身を〜することはできません」' },
  { id: 'style:項目名の(もう一度)', level: 'warn', re: /[(（]もう一度[)）]/, hint: '「(確認用)」' },
  { id: 'style:人かどうか', level: 'warn', re: /人かどうか/, hint: '直訳調。認証の案内として一般的な言い方に' },
  {
    id: 'style:何のことか分からない文',
    level: 'warn',
    re: /^(失敗しました|見つかりません|不正な(値|操作)です|不正なリクエスト|購入できません|買収できません|複製できません|出発できません|完了しました)$/,
    hint: '何が起きたか、どうすればよいかを書く',
  },
  { id: 'style:ひらがなの多用', level: 'warn', re: /くわし[いく]|つくりかた|はじめかた|のはし|となりの/, hint: '「詳しい」「作り方」「始め方」「端」「隣の」' },
  { id: 'style:〜に関して', level: 'warn', re: /に関して|において(は)?/, hint: '硬い・直訳調。「〜で」「〜は」などに' },
];

/** Text that is fine as it is although a rule matches (a short label, a word for the player themself) */
const ALLOW = new Set(['(あなた)', '基地']);

const STOP = /[。]/;
const ending = (s: string): string => s.replace(/[)）」』\s]+$/, '').slice(-3);

export function runChecks(items: Item[] = collect()): Finding[] {
  const rules = [...glossaryRules(), ...RULES];
  const out: Finding[] = [];
  const seen = new Set<string>();
  const add = (f: Finding) => {
    const key = `${f.rule}|${f.text}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(f);
  };
  for (const it of items) {
    if (ALLOW.has(it.text)) continue;
    for (const r of rules) if (r.re.test(it.text) && (!r.kind || r.kind === it.kind)) add({ level: r.level, rule: r.id, where: it.where, text: it.text, hint: r.hint });
    const plain = it.text.replace(/\{\w+\}/g, '□');
    const sentences = plain.split(STOP).filter((s) => s.trim());
    // The same ending three times in a row
    let run = 1;
    for (let i = 1; i < sentences.length; i++) {
      run = ending(sentences[i]) === ending(sentences[i - 1]) && /[ぁ-ん]/.test(ending(sentences[i])) ? run + 1 : 1;
      if (run >= 3) {
        add({ level: 'warn', rule: 'style:同じ語尾の連続', where: it.where, text: it.text, hint: '同じ語尾が3文以上続いています。言い換えるか、文を結ぶ' });
        break;
      }
    }
    // A long sentence in a screen text
    if (it.kind === 'ui' && sentences.some((s) => s.length > 90))
      add({ level: 'warn', rule: 'style:長い文', where: it.where, text: it.text, hint: '1文が長すぎます(90文字超)。分ける' });
  }
  return out;
}

// ---------------------------------------------------------------- command line
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const items = collect();
  const unreviewed = reviewFindings(items);
  const findings = [...unreviewed, ...runChecks(items)];
  const all = process.argv.includes('--all');
  if (process.argv.includes('--new')) {
    const rows = unreviewed.filter((f) => f.rule === 'review:未確認の文');
    if (rows.length) console.log('| 文 | 種類 | 比べた案 | 根拠 |\n|---|---|---|---|');
    for (const f of rows) console.log(`| ${oneLine(f.text).replace(/\|/g, '\\|')} |  |  |  |`);
    if (!rows.length) console.log('記録のない文はありません');
  } else if (process.argv.includes('--json')) {
    console.log(JSON.stringify(findings, null, 1));
  } else {
    const byRule = new Map<string, Finding[]>();
    for (const f of findings) byRule.set(f.rule, [...(byRule.get(f.rule) ?? []), f]);
    const errors = findings.filter((f) => f.level === 'error').length;
    for (const level of ['error', 'warn'] as const) {
      for (const [rule, list] of [...byRule].filter(([, l]) => l[0].level === level).sort((x, y) => y[1].length - x[1].length)) {
        console.log(`\n[${level === 'error' ? 'エラー' : '警告'}] ${rule}  ${list.length}件  ${list[0].hint}`);
        for (const f of list.slice(0, all || level === 'error' ? 999 : 5)) console.log(`  ${f.where}: ${f.text.slice(0, 110)}${f.text.length > 110 ? '…' : ''}`);
        if (!all && level === 'warn' && list.length > 5) console.log(`  …ほか ${list.length - 5} 件(--all ですべて)`);
      }
    }
    console.log(`\nエラー ${errors} 件 / 警告 ${findings.length - errors} 件`);
    if (errors) process.exitCode = 1;
  }
}
