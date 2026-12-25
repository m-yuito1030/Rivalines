import { type LangCode, Locale } from './locale';
import { Ja } from './ja';
import { En } from './en';
import { De } from './de';
import { Fr } from './fr';
import { Es } from './es';
import { Pt } from './pt';
import { ZhTW } from './zh-TW';
import { Ko } from './ko';
import { Th } from './th';

export { type LangCode, Locale, type Params, format } from './locale';
export { Ja } from './ja';
export { En } from './en';
export { De } from './de';
export { Fr } from './fr';
export { Es } from './es';
export { Pt } from './pt';
export { ZhTW } from './zh-TW';
export { Ko } from './ko';
export { Th } from './th';

export { DEFAULT_LANG, LANG_CODES, NATIVE_NAMES, detectLang, isLangCode } from './meta';

/** 使える言語(言語の選択の並び順) */
export const LOCALES: Readonly<Record<LangCode, Locale>> = {
  ja: new Ja(),
  en: new En(),
  de: new De(),
  fr: new Fr(),
  es: new Es(),
  pt: new Pt(),
  'zh-TW': new ZhTW(),
  ko: new Ko(),
  th: new Th(),
};
