import { type Catalog, type LangCode, Locale } from './locale';
import { En } from './en';
import { PT_CLIENT } from './pt/client';
import { PT_SERVER } from './pt/server';
import { PT_PANELS } from './pt/panels';
import { PT_RULES } from './pt/rules';
import { PT_UI } from './pt/ui';
import { PT_CENTER } from './pt/center';
import { PT_SOCIAL } from './pt/social';
import { PT_GOVERNMENT } from './pt/government';
import { PT_INDUSTRY } from './pt/industry';

/** Português (Brasil). Os textos ausentes (p. ex. os nomes dos designs das instalações) são completados pelo inglês, depois pelo japonês */
export const PT: Catalog = { ...PT_UI, ...PT_RULES, ...PT_CLIENT, ...PT_SERVER, ...PT_PANELS, ...PT_SOCIAL, ...PT_GOVERNMENT, ...PT_INDUSTRY, ...PT_CENTER };

export class Pt extends En {
  override readonly code: LangCode = 'pt';
  override readonly nativeName: string = 'Português';
  override readonly tag: string = 'pt-BR';

  protected override lookup(key: string): string | undefined {
    return PT[key] ?? super.lookup(key);
  }

  override compactMoney(n: number): string {
    return Locale.prototype.compactMoney.call(this, n);
  }

  override date(year: number, month: number, day: number, weekday: number): string {
    return `${this.t(`weekday.${weekday}`)}, ${day} de ${this.t(`month.${month}`)} de ${year}`;
  }
}
