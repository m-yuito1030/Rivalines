import type { LangCode } from './locale';

export type { LangCode };

/** Names of the languages, written in each language (the selector shows them without loading any catalog) */
export const NATIVE_NAMES: Readonly<Record<LangCode, string>> = {
  ja: '日本語',
  en: 'English',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  pt: 'Português',
  'zh-TW': '繁體中文（台灣）',
  ko: '한국어',
  th: 'ไทย',
};
export const LANG_CODES = Object.keys(NATIVE_NAMES) as LangCode[];
/** どれにも当てはまらないときの言語(世界向けなので英語) */
export const DEFAULT_LANG: LangCode = 'en';

export const isLangCode = (s: unknown): s is LangCode => typeof s === 'string' && Object.hasOwn(NATIVE_NAMES, s);

const isTraditionalChinese = (tag: string) => /^zh[-_](tw|hant|hk|mo)([-_]|$)/i.test(tag);

/**
 * 使う言語を決める。優先順位: 本人が選んだ言語 → ブラウザの言語設定(上から順に、対応している最初のもの) → 英語
 * @param saved 本人が選んで保存してある言語
 * @param preferred ブラウザの言語の一覧(navigator.languages など。'ja-JP' のような地域つきでもよい)
 */
export function detectLang(saved: string | null | undefined, preferred: readonly string[] = []): LangCode {
  if (isLangCode(saved)) return saved;
  if (saved && isTraditionalChinese(saved)) return 'zh-TW';
  for (const p of preferred) {
    if (isTraditionalChinese(p)) return 'zh-TW';
    const base = p.toLowerCase().split(/[-_]/)[0];
    if (isLangCode(base)) return base;
  }
  return DEFAULT_LANG;
}
