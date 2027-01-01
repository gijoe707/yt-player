import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

/** 256 random bits as 13 groups of four characters. */
export const newPasskey = () => base32(randomBytes(32)).match(/.{4}/g).join('-');

/** The canonical 52 characters, or null if this cannot be a passkey. 0 and 1 are not in the alphabet. */
export function normalisePasskey(input) {
  if (typeof input !== 'string' || input.length > 200) return null;
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/0/g, 'O').replace(/1/g, 'I');
  return /^[A-Z2-7]{52}$/.test(s) ? s : null;
}

export const hmac = (key, data) => createHmac('sha256', key).update(data).digest('hex');
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const newSecret = () => randomBytes(32).toString('base64url');
export const newAccountId = () => randomBytes(8).toString('hex');

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
