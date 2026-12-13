import type { Catalog } from '../locale';

/** Français: industry (phase 1: the iron chain, freight buses, cargo at stops). Keys are `ja:` + the Japanese sentence */
export const FR_INDUSTRY: Catalog = {
  'ja:鉄鉱山': 'Mine de fer',
  'ja:製鋼所': 'Aciérie',
  'ja:工場': 'Usine',
  'ja:鉄鉱石': 'Minerai de fer',
  'ja:鋼材': 'Acier',
  'ja:商品': 'Marchandises',
  'ja:貨物バス': 'Bus de fret',
  'ja:このワールドでは貨物を運べません': 'Ce monde ne transporte pas de fret.',
  'ja:貨物の路線は、いまはバス停だけで作れます': 'Pour l’instant, les lignes de fret n’utilisent que des arrêts de bus.',
  'ja:貨物の路線「{name}」を作りました。「＋車両」で貨物バスを買うと走り出します': 'Ligne de fret « {name} » créée. Achetez un bus de fret avec « + Véhicule » pour la lancer.',
  'ja:貨物の路線には、貨物バスだけを走らせられます': 'Seuls les bus de fret peuvent circuler sur une ligne de fret.',
  'ja:貨物バスは、貨物の路線にだけ走らせられます': 'Les bus de fret ne circulent que sur les lignes de fret.',
  'ja:掘りつくしました': 'Épuisée',
  'ja:稼働率 {rate}%': 'Activité {rate} %',
  'ja:停止中({input}が届いていません)': 'À l’arrêt (pas de {input} livré)',
  'ja:近くの産業:': 'Industries proches :',
  'ja:{name}({status})': '{name} ({status})',
  'ja:貨物の待ち:': 'Fret en attente :',
  'ja:{cargo} {n}トン': '{cargo} {n} t',
  'ja:受けとる貨物:': 'Accepte :',
  'ja:貨物の路線を作成(貨物バスで、産業の貨物を運ぶ)': 'Créer une ligne de fret (des bus de fret transportent la production des industries)',
  'ja:＋貨物': '+ Fret',
  'ja:貨物の路線: 産業の近くのバス停と、その貨物を受けとるバス停を、順にクリックします':
    'Ligne de fret : cliquez sur un arrêt près d’une industrie, puis sur un arrêt qui accepte sa production.',
  'ja:貨物の待ち': 'Fret en attente ',
  'ja:トン': 't',
  'ja:積載{cap}トン': 'Charge {cap} t',
};
