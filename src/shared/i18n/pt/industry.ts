import type { Catalog } from '../locale';

/** Português: industry (phase 1: the iron chain, freight buses, cargo at stops). Keys are `ja:` + the Japanese sentence */
export const PT_INDUSTRY: Catalog = {
  'ja:鉄鉱山': 'Mina de ferro',
  'ja:製鋼所': 'Siderúrgica',
  'ja:工場': 'Fábrica',
  'ja:鉄鉱石': 'Minério de ferro',
  'ja:鋼材': 'Aço',
  'ja:商品': 'Mercadorias',
  'ja:貨物バス': 'Ônibus de carga',
  'ja:このワールドでは貨物を運べません': 'Este mundo não transporta carga.',
  'ja:貨物の路線は、いまはバス停だけで作れます': 'Por enquanto, linhas de carga só podem usar pontos de ônibus.',
  'ja:貨物の路線「{name}」を作りました。「＋車両」で貨物バスを買うと走り出します':
    'Linha de carga “{name}” criada. Compre um ônibus de carga em “+ Veículo” para ela começar a rodar.',
  'ja:貨物の路線には、貨物バスだけを走らせられます': 'Numa linha de carga só podem rodar ônibus de carga.',
  'ja:貨物バスは、貨物の路線にだけ走らせられます': 'Ônibus de carga só rodam em linhas de carga.',
  'ja:掘りつくしました': 'Esgotada',
  'ja:稼働率 {rate}%': 'Atividade {rate}%',
  'ja:停止中({input}が届いていません)': 'Parada (não chegou {input})',
  'ja:近くの産業:': 'Indústrias próximas:',
  'ja:{name}({status})': '{name} ({status})',
  'ja:貨物の待ち:': 'Carga esperando:',
  'ja:{cargo} {n}トン': '{cargo} {n} t',
  'ja:受けとる貨物:': 'Aceita:',
  'ja:貨物の路線を作成(貨物バスで、産業の貨物を運ぶ)': 'Criar uma linha de carga (ônibus de carga levam a produção das indústrias)',
  'ja:＋貨物': '+ Carga',
  'ja:貨物の路線: 産業の近くのバス停と、その貨物を受けとるバス停を、順にクリックします':
    'Linha de carga: clique num ponto perto de uma indústria e depois num ponto que aceite a carga dela.',
  'ja:貨物の待ち': 'Carga esperando ',
  'ja:トン': 't',
  'ja:積載{cap}トン': 'Carrega {cap} t',
};
