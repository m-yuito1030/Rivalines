import { En } from './en';
import type { Catalog, LangCode } from './locale';

import { TH_UI } from './th/ui';
import { TH_CLIENT } from './th/client';
import { TH_RULES } from './th/rules';
import { TH_SERVER } from './th/server';
import { TH_PANELS } from './th/panels';
import { TH_CENTER } from './th/center';
import { TH_SOCIAL } from './th/social';
import { TH_GOVERNMENT } from './th/government';
import { TH_INDUSTRY } from './th/industry';

export const TH: Catalog = { ...TH_UI, ...TH_CLIENT, ...TH_RULES, ...TH_SERVER, ...TH_PANELS, ...TH_CENTER, ...TH_SOCIAL, ...TH_GOVERNMENT, ...TH_INDUSTRY };

export class Th extends En {
  override readonly code: LangCode = 'th';
  override readonly tag: string = 'th-TH';
  override readonly nativeName: string = 'ไทย';
  protected override lookup(key: string): string | undefined {
    return TH[key] ?? super.lookup(key);
  }
  override date(year: number, month: number, day: number, weekday: number): string {
    const wd = this.t(`weekday.${weekday}`);
    return `${wd} ${day} ${this.t(`month.${month}`)} ${year}`;
  }
}
