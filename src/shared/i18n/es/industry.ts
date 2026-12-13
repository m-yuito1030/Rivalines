import type { Catalog } from '../locale';

/** Español: industry (phase 1: the iron chain, freight buses, cargo at stops). Keys are `ja:` + the Japanese sentence */
export const ES_INDUSTRY: Catalog = {
  'ja:鉄鉱山': 'Mina de hierro',
  'ja:製鋼所': 'Acería',
  'ja:工場': 'Fábrica',
  'ja:鉄鉱石': 'Mineral de hierro',
  'ja:鋼材': 'Acero',
  'ja:商品': 'Mercancías',
  'ja:貨物バス': 'Autobús de carga',
  'ja:このワールドでは貨物を運べません': 'En este mundo no se transporta carga.',
  'ja:貨物の路線は、いまはバス停だけで作れます': 'Por ahora, las líneas de carga solo pueden usar paradas de autobús.',
  'ja:貨物の路線「{name}」を作りました。「＋車両」で貨物バスを買うと走り出します':
    'Se creó la línea de carga «{name}». Compra un autobús de carga con «+ Vehículo» para que empiece a funcionar.',
  'ja:貨物の路線には、貨物バスだけを走らせられます': 'En una línea de carga solo pueden circular autobuses de carga.',
  'ja:貨物バスは、貨物の路線にだけ走らせられます': 'Los autobuses de carga solo circulan en líneas de carga.',
  'ja:掘りつくしました': 'Agotada',
  'ja:稼働率 {rate}%': 'Actividad {rate}%',
  'ja:停止中({input}が届いていません)': 'Parada (no llega {input})',
  'ja:近くの産業:': 'Industrias cercanas:',
  'ja:{name}({status})': '{name} ({status})',
  'ja:貨物の待ち:': 'Carga en espera:',
  'ja:{cargo} {n}トン': '{cargo} {n} t',
  'ja:受けとる貨物:': 'Acepta:',
  'ja:貨物の路線を作成(貨物バスで、産業の貨物を運ぶ)': 'Crear una línea de carga (autobuses de carga llevan la producción de las industrias)',
  'ja:＋貨物': '+ Carga',
  'ja:貨物の路線: 産業の近くのバス停と、その貨物を受けとるバス停を、順にクリックします':
    'Línea de carga: haz clic en una parada cerca de una industria y luego en una que acepte su carga.',
  'ja:貨物の待ち': 'Carga en espera ',
  'ja:トン': 't',
  'ja:積載{cap}トン': 'Carga {cap} t',
};
