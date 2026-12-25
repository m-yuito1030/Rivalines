import { randomUUID } from 'node:crypto';
import { connect } from 'node:net';

/**
 * Sending mail, only about accounts (the sign-up code, a changed address, and the "forgot my name / password" mail). News goes to Discord, never by mail.
 * With nothing set no mail is sent, and the screens hide the e-mail choices (development and tests); EMAIL_REQUIRED=1 then closes sign-up instead.
 *
 * Two ways to send. The public site uses its own sender (deploy/mail):
 *   MAIL_SMTP     host:port of that sender, such as "mail:25". It is on the private Docker network, so there is no login and no TLS on this step
 *   MAIL_API_KEY  or the private key of an HTTP mail service (Resend-compatible API). It is used when set, in place of MAIL_SMTP
 * and for both:
 *   MAIL_FROM     the sender, such as "Rivalines <no-reply@example.com>"
 *   PUBLIC_URL    the address players open (the links in the mail point here), such as "https://example.com/"
 * A failure is logged with the answer code only, never the address.
 */
export interface MailConfig {
  key: string;
  from: string;
  baseUrl: string;
  endpoint: string;
  smtp?: { host: string; port: number };
}

export function mailConfig(env: Record<string, string | undefined> = process.env): MailConfig | null {
  const key = env.MAIL_API_KEY ?? '';
  const from = env.MAIL_FROM ?? '';
  const base = env.PUBLIC_URL ?? '';
  const m = /^([a-z0-9.-]+):(\d+)$/i.exec(env.MAIL_SMTP ?? '');
  const smtp = !key && m ? { host: m[1], port: Number(m[2]) } : undefined;
  if ((!key && !smtp) || !from || !/^https?:\/\//.test(base)) return null;
  return { key, from, baseUrl: base.endsWith('/') ? base : `${base}/`, endpoint: env.MAIL_API_URL ?? 'https://api.resend.com/emails', smtp };
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
/** Header text in UTF-8 (RFC 2047): each encoded word is short, and never cuts a character in half */
export function encodeHeader(text: string): string {
  const words: string[] = [];
  let cur = '';
  for (const ch of text.replace(/[\r\n]+/g, ' ')) {
    if (Buffer.byteLength(cur + ch) > 42) {
      words.push(cur);
      cur = '';
    }
    cur += ch;
  }
  words.push(cur);
  return words.map((w) => `=?UTF-8?B?${b64(w)}?=`).join('\r\n ');
}

/** The address inside "Name <address>" */
const bare = (from: string) => /<([^<>\s]+)>\s*$/.exec(from)?.[1] ?? from.trim();

export function mimeMessage(from: string, to: string, subject: string, text: string): string {
  const address = bare(from);
  const name = from.includes('<') ? from.slice(0, from.lastIndexOf('<')).trim() : '';
  const body = b64(text.replace(/\r?\n/g, '\r\n')).replace(/.{76}(?=.)/g, '$&\r\n');
  return [
    `From: ${name ? `${encodeHeader(name)} ` : ''}<${address}>`,
    `To: <${to}>`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${address.split('@')[1]}>`,
    'Auto-Submitted: auto-generated',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

/** Hand one mail to our own sender. It queues the mail, tries again when the other side is busy, and signs it. Resolves with the refusing answer, or null */
function sendSmtp(smtp: { host: string; port: number }, from: string, to: string, message: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    // base64 bodies and our headers have no line that starts with a dot, so no dot-stuffing is needed
    const steps: [string, string][] = [
      ['220', 'EHLO rivalines'],
      ['250', `MAIL FROM:<${bare(from)}>`],
      ['250', `RCPT TO:<${to}>`],
      ['250', 'DATA'],
      ['354', `${message}\r\n.`],
      ['250', 'QUIT'],
    ];
    const s = connect(smtp);
    let buf = '';
    let step = 0;
    const end = (r: string | null) => {
      s.destroy();
      resolve(r);
    };
    s.setTimeout(8000, () => s.destroy(new Error('timeout')));
    s.on('error', reject);
    s.on('close', () => reject(new Error('closed'))); // no effect once it is resolved
    s.setEncoding('utf8');
    s.on('data', (d: string) => {
      buf += d;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (/^\d{3}-/.test(line)) continue; // more lines follow
        if (step >= steps.length) return;
        const [want, next] = steps[step++];
        if (!line.startsWith(want)) return end(line.slice(0, 3));
        s.write(`${next}\r\n`);
        if (step === steps.length) return end(null); // the mail is queued
      }
    });
  });
}

/** Send one plain-text mail. Returns whether the service accepted it (the caller never tells the player which, so addresses cannot be probed) */
export async function sendMail(cfg: MailConfig, to: string, subject: string, text: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  // normalizeEmail has checked the address already; this keeps SMTP commands out whatever the caller does
  if (/[\s<>]/.test(to)) return false;
  try {
    if (cfg.smtp) {
      const refused = await sendSmtp(cfg.smtp, cfg.from, to, mimeMessage(cfg.from, to, subject, text));
      if (refused) console.warn(`[mail] 送れませんでした: ${refused}`);
      return !refused;
    }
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
