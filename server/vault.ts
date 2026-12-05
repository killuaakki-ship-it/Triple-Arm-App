import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function decodeKey(encoded: string) {
  if (!/^[a-f0-9]{64}$/i.test(encoded)) throw new Error('Invalid TRIP_VAULT_KEY');
  return Buffer.from(encoded, 'hex');
}

export function seal(value: string, key: string, context: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', decodeKey(key), nonce);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function unseal(encoded: string, key: string, context: string) {
  if (!/^[A-Za-z0-9_-]{39,512}$/.test(encoded)) throw new Error('Invalid encrypted secret');
  const input = Buffer.from(encoded, 'base64url');
  try {
    const decipher = createDecipheriv('aes-256-gcm', decodeKey(key), input.subarray(0, 12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(input.subarray(12, 28));
    return Buffer.concat([decipher.update(input.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('SECRET_DECRYPTION_FAILED');
  }
}
