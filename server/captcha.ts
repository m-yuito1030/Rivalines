/**
 * The human check at sign-up and login (Cloudflare Turnstile). It is optional: with no keys set, nothing is checked (development and tests).
 * TURNSTILE_SITE_KEY (public; the screens read it from /api/status) and TURNSTILE_SECRET_KEY (private; only the server has it).
 */
export interface CaptchaConfig {
  siteKey: string;
  secret: string;
}

export function captchaConfig(env: Record<string, string | undefined> = process.env): CaptchaConfig | null {
  const siteKey = env.TURNSTILE_SITE_KEY ?? '';
  const secret = env.TURNSTILE_SECRET_KEY ?? '';
  return siteKey && secret ? { siteKey, secret } : null;
}

export type CaptchaResult = 'ok' | 'bad' | 'unavailable';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Ask Cloudflare whether the token the screen sent is a passed check. 'bad' = a missing, used or failed token;
 * 'unavailable' = Cloudflare could not be reached (the caller lets the request through, so players are not locked out by an outage, and logs it).
 * The player's address is not sent to Cloudflare.
 */
export async function verifyCaptcha(cfg: CaptchaConfig, token: unknown, fetcher: typeof fetch = fetch): Promise<CaptchaResult> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 4096) return 'bad';
  try {
    const res = await fetcher(VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: cfg.secret, response: token }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return 'unavailable';
    const j = (await res.json()) as { success?: boolean };
    return j.success === true ? 'ok' : 'bad';
  } catch {
    return 'unavailable';
  }
}
