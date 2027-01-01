import { tr } from '../../i18n';
import type { NavTarget } from './navigate';
import { eventNotice } from './registry';

/** A notice in the screen (design v3 D-ui-shell.md 4.4, 00-interfaces 3). Toast stays for the short result of an action */
export interface Notice {
  key: string;
  title: string;
  body: string;
  level: 'info' | 'warn' | 'good';
  action?: { label: string; go: NavTarget };
  /** 'auto' goes away after a few seconds. 'stay' stays until closed */
  mode?: 'auto' | 'stay';
  onClose?: () => void;
}

export const MAX_SHOWN = 3;
export const AUTO_MS = 6000;

/** Draws the shown notices. `close` is called when the player closes one, `act` when they press its action */
export type NoticeView = (shown: readonly Notice[], close: (key: string) => void, act: (n: Notice) => void) => void;

/**
 * The notices on screen: a notice with the same key replaces the old one, at most 3 are shown
 * (the oldest 'auto' one goes first; 'stay' ones over the limit wait for a free place).
 */
export class NoticeStack {
  private shown: Notice[] = [];
  private waiting: Notice[] = [];
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private view: NoticeView,
    private go: (t: NavTarget) => void,
  ) {}

  get visible(): readonly Notice[] {
    return this.shown;
  }

  push(n: Notice): void {
    const at = this.shown.findIndex((s) => s.key === n.key);
    const wait = at >= 0 ? -1 : this.waiting.findIndex((s) => s.key === n.key);
    // The replaced notice counts as closed (bundle B acks it in onClose, or it would come back at the next login)
    const old = at >= 0 ? this.shown[at] : wait >= 0 ? this.waiting[wait] : undefined;
    if (at >= 0) this.shown[at] = n;
    else if (wait >= 0) this.waiting[wait] = n;
    else this.shown.push(n);
    if (old && old !== n) old.onClose?.();
    this.clearTimer(n.key);
    this.fit();
    if (this.shown.includes(n)) this.arm(n);
    this.draw();
  }

  close(key: string): void {
    const n = this.shown.find((s) => s.key === key) ?? this.waiting.find((s) => s.key === key);
    if (!n) return;
    this.remove(n);
    this.fill();
    this.draw();
  }

  private remove(n: Notice): void {
    this.shown = this.shown.filter((s) => s !== n);
    this.waiting = this.waiting.filter((s) => s !== n);
    this.clearTimer(n.key);
    n.onClose?.();
  }

  /** Over the limit: drop the oldest 'auto' notices, then let the newest 'stay' ones wait */
  private fit(): void {
    while (this.shown.length > MAX_SHOWN) {
      const auto = this.shown.find((s) => s.mode !== 'stay');
      if (auto) this.remove(auto);
      else this.waiting.unshift(this.shown.pop()!);
    }
  }

  /** Shows waiting notices while there is room */
  private fill(): void {
    while (this.shown.length < MAX_SHOWN && this.waiting.length) {
      const n = this.waiting.shift()!;
      this.shown.push(n);
      this.arm(n);
    }
  }

  private arm(n: Notice): void {
    if (n.mode === 'stay') return;
    this.timers.set(
      n.key,
      setTimeout(() => this.close(n.key), AUTO_MS),
    );
  }

  private clearTimer(key: string): void {
    const t = this.timers.get(key);
    if (t !== undefined) clearTimeout(t);
    this.timers.delete(key);
  }

  private draw(): void {
    this.view(
      this.shown,
      (k) => this.close(k),
      (n) => {
        this.go(n.action!.go);
        this.close(n.key);
      },
    );
  }
}

/** The DOM view: a column of small windows under the status bar */
export const domNoticeView: NoticeView = (shown, close, act) => {
  let box = document.getElementById('notices');
  if (!box) {
    box = document.createElement('div');
    box.id = 'notices';
    document.body.appendChild(box);
  }
  box.replaceChildren(
    ...shown.map((n) => {
      const el = document.createElement('div');
      el.className = `notice ${n.level}`;
      const title = document.createElement('b');
      title.textContent = n.title;
      const body = document.createElement('div');
      body.textContent = n.body;
      const x = document.createElement('button');
      x.className = 'notice-x';
      x.textContent = '×';
      x.setAttribute('aria-label', tr('閉じる'));
      x.title = tr('閉じる');
      x.onclick = () => close(n.key);
      el.append(x, title, body);
      if (n.action) {
        const a = document.createElement('button');
        a.className = 'notice-go';
        a.textContent = n.action.label;
        a.onclick = () => act(n);
        el.append(a);
      }
      return el;
    }),
  );
};

let stack: NoticeStack | null = null;

/** Sets up the notices (main.ts, once) */
export function initNotices(go: (t: NavTarget) => void, view: NoticeView = domNoticeView): void {
  stack = new NoticeStack(view, go);
}

/** Shows a notice. Before initNotices (or on the watch page) it does nothing */
export function notify(n: Notice): void {
  stack?.push(n);
}

/** Shows a company event (`frame.ev`, or a `CompanyNotice` of kind 'event') with the text its bundle registered */
export function notifyEvent(ev: { kind: string }, over?: Pick<Notice, 'mode' | 'onClose'>): void {
  const n = eventNotice(ev);
  if (n) notify({ ...n, ...over });
}
