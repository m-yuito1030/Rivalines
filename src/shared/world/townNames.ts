/**
 * Town names: a first character and a last character put together (like Aoba-hara, Shirakawa-hama), at least 10,000 names with no duplicates.
 * Once all of them are used, a direction or "new" is put in front of a name (Shin-Aobahara, Higashi-Shirakawa...), which gives many times more.
 */
export const TOWN_NAME_PREFIX =
  '青白緑朝夕星月霧桜松朱雲風光銀金深新大小東西南北千八赤黒紫紅藍灰黄春夏秋冬旭明暁暮日陽雪雨霜花梅竹杉檜柏柳楓藤菊蓮萩葵椿栗桃梨柿柚橘桑若古今長高中上下前後内外本元岩石砂泉湖池滝渚峰嶺谷坂森林木草稲麦米豆綿鐘笛鶴亀鷹鳩鷺燕鳳龍虎鹿熊馬牛鯉鮎貝玉翠碧宝福寿喜楽幸栄豊富貴仁平和安静優鳥雀雁鴨鯨海波潮舟港船橋堤堰坪窪沙瀬磯嶽巌丹茜萌葉楠樫樺榎榛椎栃橡檀欅槙楢桂芹蓬薄菖蒲藻蘆葦穂粟蕎桐榊梓槐楡';
export const TOWN_NAME_SUFFIX = '原野崎浜台川丘橋里港沢見山島田谷森林岡峰坂瀬浦江津沼池湖泉宮寺城関畑間部洲淵根尾岬岸辻宿堀井口越町庄郷沖石堤';

/** The base names (a first character and a last character, never the same character twice in a row) */
export const TOWN_NAME_BASE: readonly string[] = (() => {
  const out: string[] = [];
  for (const p of TOWN_NAME_PREFIX) for (const s of TOWN_NAME_SUFFIX) if (p !== s) out.push(p + s);
  return out;
})();

const MODIFIERS = ['新', '東', '西', '南', '北', '上', '下'];

/** Pick a name that is not in "used" and add it to "used". Two random numbers per call, so the same seed always gives the same name */
export function pickTownName(rng: () => number, used: Set<string>): string {
  const n = TOWN_NAME_BASE.length;
  // Two random numbers per name, as before the names were widened, so that the towns of a seed (their places) do not change with the names
  const first = rng();
  const second = rng();
  const start = (Math.floor(first * n) + Math.floor(second * 7)) % n;
  for (let round = 0; round <= MODIFIERS.length; round++) {
    const mod = round === 0 ? '' : MODIFIERS[round - 1];
    for (let k = 0; k < n; k++) {
      const base = TOWN_NAME_BASE[(start + k) % n];
      if (mod && base.startsWith(mod)) continue; // no "Shin-Shin-..."
      const name = mod + base;
      if (!used.has(name)) {
        used.add(name);
        return name;
      }
    }
  }
  return `街${used.size + 1}`; // practically never reached (tens of thousands of names are used first)
}

/** A name left over from the numbered fallback ("街621") */
export const isNumberedTownName = (name: string): boolean => /^街\d+$/.test(name);
