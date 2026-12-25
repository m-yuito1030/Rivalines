/**
 * Sending mail, only about accounts (the sign-up code, a changed address, and the "forgot my name / password" mail). News goes to Discord, never by mail.
 * With no keys set nothing is sent, and the screens hide the e-mail choices (development and tests); EMAIL_REQUIRED=1 then closes sign-up instead.
 *
 * The mail goes through an HTTP mail service (Resend-compatible API), so the server needs no mail software of its own.
 *   MAIL_API_KEY  the service's key (private)
 *   MAIL_FROM     the sender, such as "Rivalines <no-reply@example.com>"
 *   PUBLIC_URL    the address players open (the links in the mail point here), such as "https://example.com/"
 * A failure is logged with the service's status only, never the address.
 */
export interface MailConfig {
  key: string;
  from: string;
  baseUrl: string;
  endpoint: string;
}

export function mailConfig(env: Record<string, string | undefined> = process.env): MailConfig | null {
  const key = env.MAIL_API_KEY ?? '';
  const from = env.MAIL_FROM ?? '';
  const base = env.PUBLIC_URL ?? '';
  if (!key || !from || !/^https?:\/\//.test(base)) return null;
  return { key, from, baseUrl: base.endsWith('/') ? base : `${base}/`, endpoint: env.MAIL_API_URL ?? 'https://api.resend.com/emails' };
}

/** Send one plain-text mail. Returns whether the service accepted it (the caller never tells the player which, so addresses cannot be probed) */
export async function sendMail(cfg: MailConfig, to: string, subject: string, text: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetcher(cfg.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
      body: JSON.stringify({ from: cfg.from, to: [to], subject, text }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.warn(`[mail] 送れませんでした: ${res.status}`); // 429 = the service's daily or monthly limit
    return res.ok;
  } catch (e) {
    console.warn(`[mail] 送信サービスに届きません: ${(e as Error).name}`);
    return false;
  }
}
