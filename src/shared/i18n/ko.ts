import { En } from './en';
import type { Catalog, LangCode } from './locale';

import { KO_UI } from './ko/ui';
import { KO_CLIENT } from './ko/client';
import { KO_RULES } from './ko/rules';
import { KO_SERVER } from './ko/server';
import { KO_PANELS } from './ko/panels';
import { KO_CENTER } from './ko/center';
import { KO_SOCIAL } from './ko/social';
import { KO_GOVERNMENT } from './ko/government';
import { KO_INDUSTRY } from './ko/industry';

export const KO: Catalog = { ...KO_UI, ...KO_CLIENT, ...KO_RULES, ...KO_SERVER, ...KO_PANELS, ...KO_CENTER, ...KO_SOCIAL, ...KO_GOVERNMENT, ...KO_INDUSTRY };

export class Ko extends En {
  override readonly code: LangCode = 'ko';
  override readonly tag: string = 'ko-KR';
  override readonly nativeName: string = '한국어';
  protected override lookup(key: string): string | undefined {
    return KO[key] ?? super.lookup(key);
  }
  override date(year: number, month: number, day: number, weekday: number): string {
    const wd = this.t(`weekday.${weekday}`);
    return `${year}년 ${month}월 ${day}일 (${wd})`;
  }
}
