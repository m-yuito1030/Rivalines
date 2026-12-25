import { createServer, type AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { encodeHeader, mailConfig, mimeMessage, sendMail } from './mail';

const BASE = { MAIL_FROM: 'Rivalines <no-reply@example.com>', PUBLIC_URL: 'https://example.com' };
const decode = (h: string) => [...h.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => Buffer.from(m[1], 'base64').toString('utf8')).join('');

/** A mail server that records what it hears. `refuse` answers that command with 550 */
async function fakeSmtp(refuse?: string) {
  const heard: string[] = [];
  const srv = createServer((c) => {
    let data = false;
    c.setEncoding('utf8');
    c.on('error', () => {});
    c.write('220 fake\r\n');
    let buf = '';
    c.on('data', (d: string) => {
      buf += d;
      for (let i = buf.indexOf('\r\n'); i >= 0; i = buf.indexOf('\r\n')) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 2);
        heard.push(l);
        if (data && l !== '.') continue;
        if (refuse && l.startsWith(refuse)) c.write('550 no\r\n');
        else if (l.startsWith('EHLO')) c.write('250-fake\r\n250 SIZE\r\n');
        else if (l === 'DATA') c.write('354 go\r\n');
        else c.write('250 ok\r\n');
        data = l === 'DATA';
      }
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const cfg = mailConfig({ ...BASE, MAIL_SMTP: `127.0.0.1:${(srv.address() as AddressInfo).port}` })!;
  return { cfg, heard, close: () => srv.close() };
}

describe('mail', () => {
  it('is on with our own sender or a service key, and the key wins', () => {
    expect(mailConfig(BASE)).toBeNull();
    expect(mailConfig({ ...BASE, MAIL_SMTP: 'mail' })).toBeNull();
    expect(mailConfig({ ...BASE, MAIL_SMTP: 'mail:25' })).toMatchObject({ smtp: { host: 'mail', port: 25 }, baseUrl: 'https://example.com/' });
    expect(mailConfig({ ...BASE, MAIL_SMTP: 'mail:25', MAIL_API_KEY: 'k' })!.smtp).toBeUndefined();
    expect(mailConfig({ MAIL_SMTP: 'mail:25', MAIL_FROM: BASE.MAIL_FROM })).toBeNull();
  });

  it('writes Japanese headers and bodies that decode back, in short lines', () => {
    const subject = 'Rivalines: このメールアドレスは登録済みです。とても長い件名でも文字は切れません';
    expect(decode(encodeHeader(subject))).toBe(subject);
    const text = `確認コードは 123456 です。\n\n${'あ'.repeat(200)}`;
    const m = mimeMessage(BASE.MAIL_FROM, 'a@example.org', subject, text);
    const [head, body] = m.split('\r\n\r\n');
    expect(Buffer.from(body, 'base64').toString('utf8')).toBe(text.replace(/\n/g, '\r\n'));
    expect(head).toContain('<no-reply@example.com>');
    for (const l of m.split('\r\n')) expect(l.length).toBeLessThanOrEqual(78);
    expect(encodeHeader('a\r\nBcc: x@example.org')).not.toMatch(/Bcc/);
  });

  it('hands the mail to the sender, and reports a refusal and an unreachable sender as not sent', async () => {
    const a = await fakeSmtp();
    expect(await sendMail(a.cfg, 'a@example.org', '件名', '本文')).toBe(true);
    expect(a.heard.slice(0, 4)).toEqual(['EHLO rivalines', 'MAIL FROM:<no-reply@example.com>', 'RCPT TO:<a@example.org>', 'DATA']);
    expect(a.heard).toContain('.');
    const before = a.heard.length;
    expect(await sendMail(a.cfg, 'a@example.org>\r\nRCPT TO:<b@example.org', 's', 't')).toBe(false);
    expect(a.heard.filter((l) => l !== 'QUIT').length).toBeLessThanOrEqual(before);
    a.close();
    expect(await sendMail(a.cfg, 'a@example.org', 's', 't')).toBe(false);
    const b = await fakeSmtp('RCPT');
    expect(await sendMail(b.cfg, 'a@example.org', 's', 't')).toBe(false);
    b.close();
  });
});
