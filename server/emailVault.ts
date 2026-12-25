/**
 * Encrypts the e-mail addresses kept with the accounts (AES-256-GCM). The key is EMAIL_KEY in the environment, never in the data folder, so a copy of the
 * data (a backup, a stolen database file) does not give the addresses. Losing the key loses the addresses: they cannot be shown or mailed again
 * (logging in by address and "forgot" still work, because they match a separate keyed hash of what the player types).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export class EmailVault {
  private readonly key: Buffer;

  constructor(secret: string) {
    if (secret.length < 32) throw new Error('EMAIL_KEY は32文字以上にしてください(openssl rand -hex 32 で作れます)');
    this.key = createHash('sha256').update(`rivalines-email|${secret}`).digest();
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
