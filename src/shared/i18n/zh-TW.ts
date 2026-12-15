import { En } from './en';
import type { Catalog, LangCode } from './locale';

import { ZHTW_UI } from './zh-TW/ui';
import { ZHTW_CLIENT } from './zh-TW/client';
import { ZHTW_RULES } from './zh-TW/rules';
import { ZHTW_SERVER } from './zh-TW/server';
import { ZHTW_PANELS } from './zh-TW/panels';
import { ZHTW_CENTER } from './zh-TW/center';
import { ZHTW_SOCIAL } from './zh-TW/social';
import { ZHTW_GOVERNMENT } from './zh-TW/government';
import { ZHTW_INDUSTRY } from './zh-TW/industry';

export const ZHTW: Catalog = { ...ZHTW_UI, ...ZHTW_CLIENT, ...ZHTW_RULES, ...ZHTW_SERVER, ...ZHTW_PANELS, ...ZHTW_CENTER, ...ZHTW_SOCIAL, ...ZHTW_GOVERNMENT, ...ZHTW_INDUSTRY };

export class ZhTW extends En {
  override readonly code: LangCode = 'zh-TW';
  override readonly tag: string = 'zh-TW';
  override readonly nativeName: string = '繁體中文（台灣）';
  protected override lookup(key: string): string | undefined {
    return ZHTW[key] ?? super.lookup(key);
  }
  override date(year: number, month: number, day: number, weekday: number): string {
    const wd = this.t(`weekday.${weekday}`);
    return `${year}年${month}月${day}日（${wd}）`;
  }
}
