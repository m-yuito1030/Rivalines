/** Names as the stream's telop shows them in each language, like the station names on a train's display */
import type { LangCode, Locale } from '../../shared/i18n/locale';

/** The computer companies (shared/sim/economy/aiCompanies.ts). Languages without their own entry use the Latin one, as signs in Japan do */
const COMPANIES: Readonly<Record<string, { en: string } & Partial<Record<LangCode, string>>>> = {
  みなと交通: { en: 'Minato Transit', 'zh-TW': '港都交通', ko: '미나토 교통' },
  北星鉄道: { en: 'Hokusei Railway', 'zh-TW': '北星鐵道', ko: '호쿠세이 철도' },
  千歳不動産: { en: 'Chitose Real Estate', 'zh-TW': '千歲不動產', ko: '지토세 부동산' },
  白鷺ホールディングス: { en: 'Shirasagi Holdings', 'zh-TW': '白鷺控股', ko: '시라사기 홀딩스' },
  さくら急行電鉄: { en: 'Sakura Express Railway', 'zh-TW': '櫻花急行電鐵', ko: '사쿠라 급행전철' },
  あかつきバス: { en: 'Akatsuki Bus', 'zh-TW': '曉巴士', ko: '아카쓰키 버스' },
  やまびこ地所: { en: 'Yamabiko Estate', 'zh-TW': '山彥地產', ko: '야마비코 부동산' },
  大和総合開発: { en: 'Yamato Development', 'zh-TW': '大和綜合開發', ko: '야마토 종합개발' },
  朝日鉄道: { en: 'Asahi Railway', 'zh-TW': '朝日鐵道', ko: '아사히 철도' },
  うみかぜ運輸: { en: 'Umikaze Transport', 'zh-TW': '海風運輸', ko: '우미카제 운수' },
  緑風開発: { en: 'Ryokufu Development', 'zh-TW': '綠風開發', ko: '료쿠후 개발' },
  はるか総合: { en: 'Haruka Group', 'zh-TW': '遙綜合', ko: '하루카 종합' },
};

/** A company's name. Only computer companies are translated: a player's company name stays exactly as the player wrote it */
export function companyLabel(name: string, ai: boolean, code: LangCode): string {
  const names = ai && code !== 'ja' ? COMPANIES[name] : undefined;
  return names ? (names[code] ?? names.en) : name;
}

/** A route's name. Only the automatic ones ("鉄道11", see Transit.createRoute) are translated */
export function routeLabel(name: string, l: Locale): string {
  const auto = /^(バス|鉄道|航空)(\d+)$/.exec(name);
  if (!auto || l.code === 'ja') return name;
  return `${l.tr(auto[1])} ${auto[2]}`;
}
