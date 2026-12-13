import type { Catalog } from '../locale';

/** Deutsch: industry (phase 1: the iron chain, freight buses, cargo at stops). Keys are `ja:` + the Japanese sentence */
export const DE_INDUSTRY: Catalog = {
  'ja:鉄鉱山': 'Eisenerzmine',
  'ja:製鋼所': 'Stahlwerk',
  'ja:工場': 'Fabrik',
  'ja:鉄鉱石': 'Eisenerz',
  'ja:鋼材': 'Stahl',
  'ja:商品': 'Waren',
  'ja:貨物バス': 'Güterbus',
  'ja:このワールドでは貨物を運べません': 'In dieser Welt gibt es keinen Güterverkehr.',
  'ja:貨物の路線は、いまはバス停だけで作れます': 'Güterlinien können vorerst nur Bushaltestellen nutzen.',
  'ja:貨物の路線「{name}」を作りました。「＋車両」で貨物バスを買うと走り出します': 'Güterlinie „{name}“ erstellt. Kaufe mit „+ Fahrzeug“ einen Güterbus, dann fährt sie los.',
  'ja:貨物の路線には、貨物バスだけを走らせられます': 'Auf einer Güterlinie fahren nur Güterbusse.',
  'ja:貨物バスは、貨物の路線にだけ走らせられます': 'Güterbusse fahren nur auf Güterlinien.',
  'ja:掘りつくしました': 'Erschöpft',
  'ja:稼働率 {rate}%': 'Auslastung {rate}%',
  'ja:停止中({input}が届いていません)': 'Steht still (kein {input} geliefert)',
  'ja:近くの産業:': 'Industrie in der Nähe:',
  'ja:{name}({status})': '{name} ({status})',
  'ja:貨物の待ち:': 'Wartende Güter:',
  'ja:{cargo} {n}トン': '{cargo} {n} t',
  'ja:受けとる貨物:': 'Nimmt an:',
  'ja:貨物の路線を作成(貨物バスで、産業の貨物を運ぶ)': 'Güterlinie erstellen (Güterbusse transportieren die Güter der Industrie)',
  'ja:＋貨物': '+ Güter',
  'ja:貨物の路線: 産業の近くのバス停と、その貨物を受けとるバス停を、順にクリックします':
    'Güterlinie: Klicke eine Haltestelle bei einer Industrie an, dann eine, die deren Güter annimmt.',
  'ja:貨物の待ち': 'Wartende Güter ',
  'ja:トン': 't',
  'ja:積載{cap}トン': 'Ladung {cap} t',
};
