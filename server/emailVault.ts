/**
 * Encrypts the e-mail addresses kept with the accounts (AES-256-GCM). The key is EMAIL_KEY in the environment, never in the data folder, so a copy of the
 * data (a backup, a stolen database file) does not give the addresses. Losing the key loses the addresses: they cannot be shown or mailed again
 * and the server does not start with another key. The hash that finds an account by its address uses this key too, so the data alone cannot be
 * matched against a list of addresses.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

export class EmailVault {
  private readonly key: Buffer;
  private readonly lookupKey: Buffer;

  constructor(secret: string) {
    if (secret.length < 32) throw new Error('EMAIL_KEY は32文字以上にしてください(openssl rand -hex 32 で作れます)');
    this.key = createHash('sha256').update(`rivalines-email|${secret}`).digest();
    this.lookupKey = createHash('sha256').update(`rivalines-email-lookup|${secret}`).digest();
  }

  /** Keyed hash of a normalized address */
  lookup(address: string): string {
    return createHmac('sha256', this.lookupKey).update(address).digest('hex');
  }

  /** The account ID is bound in: a value copied to another account does not open */
  seal(accountId: number, address: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv).setAAD(Buffer.from(String(accountId)));
    const text = Buffer.concat([c.update(address, 'utf8'), c.final()]);
    return `v1.${Buffer.concat([iv, c.getAuthTag(), text]).toString('base64url')}`;
  }

  /** Null when it was made with another key, for another account, or altered */
  open(accountId: number, sealed: string): string | null {
    if (!sealed.startsWith('v1.')) return null;
    try {
      const b = Buffer.from(sealed.slice(3), 'base64url');
      const d = createDecipheriv('aes-256-gcm', this.key, b.subarray(0, 12))
        .setAAD(Buffer.from(String(accountId)))
        .setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}
