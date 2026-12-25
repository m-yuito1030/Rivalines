import { BASE } from '../connection/net';
import { lang, tr } from '../i18n';

/** The human check (Cloudflare Turnstile). On only when the server has the keys: /api/status then tells the public site key. */
interface Turnstile {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<string> | null = null;

/** The site key (empty when the check is off, or cannot be loaded). Loads Cloudflare's script once */
function siteKey(): Promise<string> {
  loading ??= (async () => {
    try {
      const r = await fetch(`${BASE}api/status`, { cache: 'no-store' });
      const s = (await r.json()) as { captcha?: { siteKey?: string } | null };
      const key = s.captcha?.siteKey ?? '';
      if (!key) return '';
      await new Promise<void>((ok, ng) => {
        const el = document.createElement('script');
        el.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        el.onload = () => ok();
        el.onerror = () => ng(new Error('captcha script'));
        document.head.appendChild(el);
      });
      return key;
    } catch {
      return ''; // the server's answer decides (it asks for the token)
    }
  })();
  return loading;
}

export interface CaptchaHandle {
  /** The token of a passed check, or '' (not done yet) */
  token(): string;
  /** A token works only once: ask for a new check after each attempt */
  reset(): void;
  /** Take the widget off the page */
  remove(): void;
}

/** Show the check in `el`. Resolves to null when the check is off */
export async function mountCaptcha(el: HTMLElement): Promise<CaptchaHandle | null> {
  const key = await siteKey();
  if (!key || !window.turnstile) return null;
  let tok = '';
  const id = window.turnstile.render(el, {
    sitekey: key,
    theme: 'dark',
    language: lang(),
    callback: (t: string) => (tok = t),
    'expired-callback': () => (tok = ''),
    'error-callback': () => (tok = ''),
  });
  return {
    token: () => tok,
    reset: () => {
      tok = '';
      window.turnstile?.reset(id);
    },
    remove: () => window.turnstile?.remove(id),
  };
}

/** What to show when the check is required but not done yet */
export const captchaWaitMessage = (): string => tr('先に画面に表示されている認証を完了してください');
