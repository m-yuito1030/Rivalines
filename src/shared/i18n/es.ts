import { type Catalog, type LangCode, Locale } from './locale';
import { En } from './en';
import { ES_CLIENT } from './es/client';
import { ES_SERVER } from './es/server';
import { ES_PANELS } from './es/panels';
import { ES_RULES } from './es/rules';
import { ES_UI } from './es/ui';
import { ES_CENTER } from './es/center';
import { ES_SOCIAL } from './es/social';
import { ES_GOVERNMENT } from './es/government';
import { ES_INDUSTRY } from './es/industry';

/** Español. Los textos que faltan (p. ej. los nombres de los diseños de instalaciones) se completan con el inglés y luego con el japonés */
export const ES: Catalog = { ...ES_UI, ...ES_RULES, ...ES_CLIENT, ...ES_SERVER, ...ES_PANELS, ...ES_SOCIAL, ...ES_GOVERNMENT, ...ES_INDUSTRY, ...ES_CENTER };

export class Es extends En {
  override readonly code: LangCode = 'es';
  override readonly nativeName: string = 'Español';
  override readonly tag: string = 'es-ES';

  protected override lookup(key: string): string | undefined {
    return ES[key] ?? super.lookup(key);
  }

  override compactMoney(n: number): string {
    return Locale.prototype.compactMoney.call(this, n);
  }

  override date(year: number, month: number, day: number, weekday: number): string {
    return `${this.t(`weekday.${weekday}`)}, ${day} ${this.t(`month.${month}`)} ${year}`;
  }
}
