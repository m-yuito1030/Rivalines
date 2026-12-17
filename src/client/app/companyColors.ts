import { lang, onLangChange } from '../i18n';
import type { LangCode } from '../../shared/i18n';
import { $ } from './dom';
import './companyColors.css';

const colors = ['#0067b1', '#167348', '#d62837', '#f47b20', '#693bb0', '#741e38', '#58bced', '#18202d'] as const;
type Names = [string, string, string, string, string, string, string, string, string];
const names: Record<LangCode, Names> = {
  ja: [
    'オーシャンブルー',
    'フォレストグリーン',
    'エクスプレスレッド',
    'サンセットオレンジ',
    'ロイヤルパープル',
    'クラシックマルーン',
    'スカイブルー',
    'ミッドナイトブラック',
    'その他の色',
  ],
  en: ['Ocean Blue', 'Forest Green', 'Express Red', 'Sunset Orange', 'Royal Purple', 'Classic Maroon', 'Sky Blue', 'Midnight Black', 'Custom color'],
  de: ['Ozeanblau', 'Waldgrün', 'Expressrot', 'Abendorange', 'Königsviolett', 'Klassisches Weinrot', 'Himmelblau', 'Mitternachtsschwarz', 'Eigene Farbe'],
  fr: ['Bleu océan', 'Vert forêt', 'Rouge express', 'Orange crépuscule', 'Violet royal', 'Bordeaux classique', 'Bleu ciel', 'Noir de minuit', 'Autre couleur'],
  es: ['Azul océano', 'Verde bosque', 'Rojo exprés', 'Naranja atardecer', 'Púrpura real', 'Granate clásico', 'Azul cielo', 'Negro medianoche', 'Otro color'],
  pt: ['Azul oceano', 'Verde floresta', 'Vermelho expresso', 'Laranja pôr do sol', 'Roxo real', 'Bordô clássico', 'Azul céu', 'Preto meia-noite', 'Outra cor'],
  'zh-TW': ['海洋藍', '森林綠', '特快紅', '夕陽橘', '皇家紫', '經典酒紅', '天空藍', '午夜黑', '自訂顏色'],
  ko: ['오션 블루', '포레스트 그린', '익스프레스 레드', '선셋 오렌지', '로열 퍼플', '클래식 마룬', '스카이 블루', '미드나이트 블랙', '직접 선택'],
  th: ['น้ำเงินมหาสมุทร', 'เขียวพนา', 'แดงรถด่วน', 'ส้มอาทิตย์ตก', 'ม่วงราชัน', 'แดงเลือดหมูคลาสสิก', 'ฟ้าท้องฟ้า', 'ดำเที่ยงคืน', 'เลือกสีเอง'],
};

export class CompanyColors {
  private readonly panel = $<HTMLDetailsElement>('colorChoices');
  private readonly buttons = colors.map((value) => {
    const button = document.createElement('button');
    button.type = 'button';
    const chip = document.createElement('i');
    chip.style.backgroundColor = value;
    chip.setAttribute('aria-hidden', 'true');
    button.append(chip, document.createElement('span'));
    button.onclick = () => {
      this.input.value = value;
      this.render();
      this.panel.open = false;
      this.panel.querySelector('summary')!.focus();
    };
    $('colorPresets').append(button);
    return button;
  });
  constructor(private readonly input: HTMLInputElement) {
    input.addEventListener('input', () => this.render());
    onLangChange(() => this.render());
    this.render();
  }
  reset(color: number) {
    this.input.value = '#' + color.toString(16).padStart(6, '0');
    this.panel.open = false;
    this.render();
  }
  private render() {
    const value = this.input.value;
    const labels = names[lang()];
    const index = colors.findIndex((c) => c === value);
    this.panel.querySelector<HTMLElement>('summary i')!.style.backgroundColor = value;
    $('colorName').textContent = labels[index] ?? labels[8];
    $('colorHex').textContent = value.toUpperCase();
    $('customColorName').textContent = labels[8];
    this.buttons.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === index));
      button.querySelector('span')!.textContent = labels[i];
    });
  }
}
