import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** The browser carries the round, answer included, but cannot read or change it. */
const key = () => {
  const secret = process.env.ROUND_SECRET;
  if (!secret) throw new Error('ROUND_SECRET is not set');
  return createHash('sha256').update(secret).digest();
};

export function seal(value: object, ttlMs = 60 * 60 * 1000): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify({ value, until: Date.now() + ttlMs }), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

export function open<T>(token: string): T | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(raw.subarray(12, 28));
    const { value, until } = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
    return Date.now() < until ? (value as T) : null;
  } catch {
    return null;
  }
}
