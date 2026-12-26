import type { BulldozeKinds } from '../../shared/protocol';
import type { ClickTarget } from './bulldozeTargets';
import { $ } from './dom';

/** What "all transport" covers. Buildings and airports are left out, so that a wide drag cannot wipe them out by accident */
const TRANSPORT = ['road', 'rail', 'signal', 'stop', 'depot', 'waypoint', 'span'];
const KINDS = [...TRANSPORT, 'building', 'airport', 'subway'];

/**
 * The demolish tool's window. A click removes the one thing under the pointer (its name is shown here);
 * a drag removes everything of the one chosen kind in the area.
 */
export class BulldozeOptions {
  private readonly el = $('bulldozeOpts');
  private readonly buttons = [...document.querySelectorAll<HTMLButtonElement>('#bulldozeOpts [data-bk]')];
  private choice = 'all';

  constructor() {
    for (const b of this.buttons) b.addEventListener('click', () => this.choose(b.dataset.bk!));
    this.choose('all');
  }

  private choose(kind: string): void {
    this.choice = kind;
    for (const b of this.buttons) {
      b.classList.toggle('on', b.dataset.bk === kind);
      b.setAttribute('aria-pressed', String(b.dataset.bk === kind));
    }
  }

  /** Opening the tool starts from "all transport" again, so that a choice made long ago does not surprise the player */
  setVisible(on: boolean): void {
    if (on && this.el.hidden) this.choose('all');
    this.el.hidden = !on;
  }

  /** Every frame: the thing under the pointer, and whether only the underground is being demolished (then there is no kind to choose) */
  update(target: ClickTarget | null, under: boolean): void {
    if (this.el.hidden) return;
    const text = target ? (target.blocked ?? target.label) : '';
    const out = $('bkTarget');
    if (out.textContent !== text) out.textContent = text;
    out.classList.toggle('blocked', !!target?.blocked);
    $('bkSurface').hidden = under;
    $('bkUnder').hidden = !under;
  }

  /** The kinds a drag removes */
  kinds(): BulldozeKinds {
    return Object.fromEntries(KINDS.map((k) => [k, this.choice === 'all' ? TRANSPORT.includes(k) : k === this.choice])) as unknown as BulldozeKinds;
  }
}
