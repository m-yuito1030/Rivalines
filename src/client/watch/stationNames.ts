/**
 * Station names on the stream's train display: kanji, hiragana, Latin letters, traditional Chinese and Korean, as on a train in Japan.
 * Town names are put together from fixed characters (shared/world/townNames.ts), so a reading for each character is enough.
 */
export type Page = 'ja' | 'kana' | 'en' | 'zh-TW' | 'ko';

const table = (s: string): ReadonlyMap<string, string> => new Map(s.split(/\s+/).map((w) => [w[0], w.slice(1)]));

/** The reading of a town name's first character */
export const FIRST = table(
  '青あお 白しら 緑みどり 朝あさ 夕ゆう 星ほし 月つき 霧きり 桜さくら 松まつ 朱あか 雲くも 風かざ 光ひかり 銀ぎん 金かな 深ふか 新にい 大おお 小お 東ひがし 西にし 南みなみ 北きた 千ち 八や 赤あか 黒くろ 紫むらさき 紅べに 藍あい 灰はい 黄き ' +
    '春はる 夏なつ 秋あき 冬ふゆ 旭あさひ 明あけ 暁あかつき 暮くれ 日ひ 陽ひ 雪ゆき 雨あめ 霜しも 花はな 梅うめ 竹たけ 杉すぎ 檜ひのき 柏かしわ 柳やなぎ 楓かえで 藤ふじ 菊きく 蓮はす 萩はぎ 葵あおい 椿つばき 栗くり 桃もも 梨なし 柿かき 柚ゆず 橘たちばな 桑くわ ' +
    '若わか 古ふる 今いま 長なが 高たか 中なか 上かみ 下しも 前まえ 後あと 内うち 外そと 本もと 元もと 岩いわ 石いし 砂すな 泉いずみ 湖うみ 池いけ 滝たき 渚なぎさ 峰みね 嶺みね 谷たに 坂さか 森もり 林はやし 木き 草くさ 稲いな 麦むぎ 米よね 豆まめ 綿わた ' +
    '鐘かね 笛ふえ 鶴つる 亀かめ 鷹たか 鳩はと 鷺さぎ 燕つばめ 鳳おおとり 龍たつ 虎とら 鹿しか 熊くま 馬うま 牛うし 鯉こい 鮎あゆ 貝かい 玉たま 翠みどり 碧あお 宝たから 福ふく 寿ことぶき 喜き 楽らく 幸さち 栄さかえ 豊とよ 富とみ 貴たか 仁に 平ひら 和わ 安やす 静しず 優ゆう ' +
    '鳥とり 雀すずめ 雁かり 鴨かも 鯨くじら 海うみ 波なみ 潮しお 舟ふな 港みなと 船ふな 橋はし 堤つつみ 堰せき 坪つぼ 窪くぼ 沙すな 瀬せ 磯いそ 嶽たけ 巌いわ 丹に 茜あかね 萌もえ 葉は 楠くす 樫かし 樺かば 榎えのき 榛はん 椎しい 栃とち 橡くぬぎ 檀まゆみ 欅けやき 槙まき 楢なら 桂かつら ' +
    '芹せり 蓬よもぎ 薄すすき 菖あやめ 蒲がま 藻も 蘆あし 葦よし 穂ほ 粟あわ 蕎そば 桐きり 榊さかき 梓あずさ 槐えんじゅ 楡にれ',
);
/** The reading of its last character */
export const LAST = table(
  '原はら 野の 崎さき 浜はま 台だい 川かわ 丘おか 橋はし 里さと 港みなと 沢さわ 見み 山やま 島しま 田た 谷たに 森もり 林ばやし 岡おか 峰みね 坂さか 瀬せ 浦うら 江え 津つ 沼ぬま 池いけ 湖こ 泉いずみ 宮みや 寺でら 城じょう 関せき 畑はた 間ま 部べ 洲す 淵ふち 根ね 尾お 岬みさき 岸きし 辻つじ 宿じゅく 堀ほり 井い 口ぐち 越こし 町まち 庄しょう 郷ごう 沖おき 石いし 堤つつみ',
);
/** A direction in front of a name */
const MODIFIER = table('新しん 東ひがし 西にし 南みなみ 北きた 上かみ 下しも');

/** Characters whose traditional form differs */
const TRADITIONAL = table(
  '緑綠 桜櫻 雲雲 黒黑 黄黃 暁曉 楓楓 栄榮 豊豐 寿壽 楽樂 亀龜 静靜 巌巖 浜濱 沢澤 滝瀧 麦麥 稲稻 内內 関關 郷鄉 宝寶 鶏雞 蘆蘆 穂穗 横橫 島島 広廣 帰歸 辺邊 岳嶽 欅櫸 槙槙 灰灰 間間 薄薄 庄莊 瀬瀨 戸戶',
);

/** The readings of a town name, one per character. null if it is not one of the world's own names (then it is shown as it is) */
export function readings(town: string): string[] | null {
  const chars = [...town];
  if (chars.length < 2 || chars.length > 3) return null;
  const parts = [chars.length === 3 ? MODIFIER.get(chars[0]) : '', FIRST.get(chars[chars.length - 2]), LAST.get(chars[chars.length - 1])];
  return parts.some((p) => p === undefined) ? null : (parts.filter(Boolean) as string[]);
}

const ROWS: readonly [string, string, string, string][] = [
  // kana, Latin, Korean at the start of a name, Korean elsewhere
  ['あいうえお', 'a i u e o', '아이우에오', '아이우에오'],
  ['かきくけこ', 'ka ki ku ke ko', '가기구게고', '카키쿠케코'],
  ['がぎぐげご', 'ga gi gu ge go', '가기구게고', '가기구게고'],
  ['さしすせそ', 'sa shi su se so', '사시스세소', '사시스세소'],
  ['ざじずぜぞ', 'za ji zu ze zo', '자지즈제조', '자지즈제조'],
  ['たちつてと', 'ta chi tsu te to', '다지쓰데도', '타치쓰테토'],
  ['だぢづでど', 'da ji zu de do', '다지즈데도', '다지즈데도'],
  ['なにぬねの', 'na ni nu ne no', '나니누네노', '나니누네노'],
  ['はひふへほ', 'ha hi fu he ho', '하히후헤호', '하히후헤호'],
  ['ばびぶべぼ', 'ba bi bu be bo', '바비부베보', '바비부베보'],
  ['まみむめも', 'ma mi mu me mo', '마미무메모', '마미무메모'],
  ['らりるれろ', 'ra ri ru re ro', '라리루레로', '라리루레로'],
  ['やゆよわ', 'ya yu yo wa', '야유요와', '야유요와'],
];
const LATIN = new Map<string, string>([
  ['ん', 'n'],
  ['しょ', 'sho'],
  ['じょ', 'jo'],
  ['じゅ', 'ju'],
]);
const HANGUL = new Map<string, [string, string]>([
  ['しょ', ['쇼', '쇼']],
  ['じょ', ['조', '조']],
  ['じゅ', ['주', '주']],
]);
for (const [kana, latin, first, rest] of ROWS) {
  const l = latin.split(' ');
  [...kana].forEach((k, i) => {
    LATIN.set(k, l[i]);
    HANGUL.set(k, [first[i], rest[i]]);
  });
}
const sounds = (reading: string): string[] => reading.match(/.[ゃゅょ]?/g) ?? [];

/** Latin letters as on Japanese station signs (long o and u get a bar) */
export function toLatin(parts: readonly string[]): string {
  const s = parts
    .map((p) =>
      sounds(p)
        .map((k) => LATIN.get(k)!)
        .join('')
        .replace(/o[ou]/g, 'ō')
        .replace(/uu/g, 'ū'),
    )
    .join('');
  return s[0].toUpperCase() + s.slice(1);
}

/** Korean letters, by the usual rules for Japanese names (long vowels are not written) */
export function toHangul(parts: readonly string[]): string {
  let out = '';
  for (const p of parts) {
    let vowel = '';
    for (const k of sounds(p)) {
      if (k === 'ん') {
        out = out.slice(0, -1) + String.fromCharCode(out.charCodeAt(out.length - 1) + 4); // add a final n
        continue;
      }
      const latin = LATIN.get(k)!;
      const long = (vowel === 'o' && (k === 'う' || k === 'お')) || (vowel === 'u' && k === 'う');
      vowel = latin[latin.length - 1];
      if (!long) out += HANGUL.get(k)![out ? 1 : 0];
    }
  }
  return out;
}

export function townLabel(town: string, page: Page): string {
  if (town === '郊外') return { ja: '郊外', kana: 'こうがい', en: 'Suburbs', 'zh-TW': '郊區', ko: '교외' }[page];
  const r = readings(town);
  if (!r || page === 'ja') return town;
  if (page === 'kana') return r.join('');
  if (page === 'en') return toLatin(r);
  if (page === 'ko') return toHangul(r);
  return [...town].map((c) => TRADITIONAL.get(c) ?? c).join('');
}

const AIRPORT: Record<Page, string> = { ja: '空港', kana: 'くうこう', en: ' Airport', 'zh-TW': '機場', ko: ' 공항' };

/** A stop's name and its number. The automatic names ("青浜駅12") are split like a station and its number on a sign; a name a player chose is left alone */
export function stationLabel(name: string, page: Page): { name: string; no: string } {
  const auto = /^(.{2,3})(駅|バス停|空港)(\d+)$/.exec(name);
  if (!auto || (auto[1] !== '郊外' && !readings(auto[1]))) return { name, no: '' };
  return { name: townLabel(auto[1], page) + (auto[2] === '空港' ? AIRPORT[page] : ''), no: auto[3].padStart(2, '0') };
}
