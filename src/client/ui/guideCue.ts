import type { BottomBar } from '../app/bottomBar';
import { tr } from '../i18n';

export interface GuideState {
  bar: Pick<BottomBar, 'guideTarget'>;
  tool: string;
  building: { kind: string; stops: number[]; freight?: boolean } | null;
}

export function nextCue(step: number, { bar, tool, building }: GuideState) {
  if (step < 2) {
    const next = step === 0 ? 'stop' : 'depot';
    return { target: tool === next ? null : bar.guideTarget(`[data-tool="${next}"]`) };
  }
  const panel = document.querySelector('#routes.open');
  if (!panel) return { target: bar.guideTarget('#routesBtn') };
  const button = (selector: string) => panel.querySelector<HTMLButtonElement>(selector);
  if (step === 2) {
    if (building?.kind !== 'road' || building.freight) return { target: button('[data-act="build"][data-kind="road"]:not([data-freight])'), label: tr('バス路線を作成') };
    if (building.stops.length < 2) return { target: null, label: tr('地図でバス停を順に選びます ({n}/2)', { n: building.stops.length }) };
    return { target: button('[data-act="finish"]:enabled'), label: tr('確定 (Enter)') };
  }
  const road = button('[data-act="gen"][data-kind="road"]');
  const buy = button('.route[data-mode="road"] [data-act="addveh"]');
  if (buy) return { target: buy, label: tr('バスを買う') };
  return { target: button('.rl[data-mode="road"] [data-act="pick"]') ?? road };
}

export class GuideCue {
  private target: HTMLElement | null = null;
  private tip = document.createElement('div');
  constructor() {
    this.tip.className = 'guide-tip';
    this.tip.hidden = true;
    document.body.append(this.tip);
  }
  private hide(): void {
    this.tip.hidden = true;
    document.body.classList.remove('cue-on-toolbar');
  }
  show(target: HTMLElement | null, label?: string) {
    if (this.target !== target) {
      this.target?.classList.remove('guide-glow');
      this.target = target;
      target?.classList.add('guide-glow');
    }
    if (!target) return this.hide();
    const r = target.getBoundingClientRect();
    const x = r.left + r.width / 2;
    if (!target.contains(document.elementFromPoint(x, r.top + r.height / 2))) return this.hide();
    const text = label ?? target.textContent?.trim() ?? '';
    if (this.tip.textContent !== text) this.tip.textContent = text;
    this.tip.hidden = false;
    // On a phone the tip over a bottom bar button lands on the first-steps card: the card moves up to make room (guide.css)
    document.body.classList.toggle('cue-on-toolbar', !!target.closest('#bottomBar'));
    const w = this.tip.offsetWidth,
      h = this.tip.offsetHeight;
    const left = Math.max(6, Math.min(x - w / 2, innerWidth - w - 6));
    const below = r.top < h + 14;
    this.tip.classList.toggle('below', below);
    this.tip.style.left = left + 'px';
    this.tip.style.top = (below ? r.bottom + 9 : r.top - h - 9) + 'px';
    this.tip.style.setProperty('--arrow', Math.max(9, Math.min(w - 9, x - left)) + 'px');
  }
}
