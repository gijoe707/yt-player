import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Reads and checks the environment. Throws on a half-finished setup instead of running with it. */
export function readConfig(env = process.env) {
  const config = {
    appPassword: env.APP_PASSWORD || '',
    mediaDir: env.MEDIA_DIR || path.join(root, 'media'),
    distDir: path.join(root, 'dist'),
    dbFile: env.DB_FILE || path.join(root, 'data', 'learning-room.db'),
    pepper: env.SERVER_PEPPER || '',
    // Which proxies' X-Forwarded-* headers to believe, in Express's "trust proxy" syntax.
    trustProxy: env.TRUST_PROXY || 'loopback',
    ownerTokenHash: (env.OWNER_TOKEN_HASH || '').toLowerCase(),
    billing: null,
  };
  if (config.pepper && config.pepper.length < 32) throw new Error('SERVER_PEPPER must be at least 32 characters');
  if (config.ownerTokenHash && !/^[0-9a-f]{64}$/.test(config.ownerTokenHash)) {
    throw new Error('OWNER_TOKEN_HASH must be 64 hex characters; make one with: npm run owner-passkey');
  }

  const names = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'PREMIUM_PRICE_PAISE'];
  const missing = names.filter((n) => !env[n]);
  if (missing.length && missing.length < names.length) throw new Error(`Razorpay is only partly set up. Missing: ${missing.join(', ')}`);
  if (!missing.length) {
    const pricePaise = Number(env.PREMIUM_PRICE_PAISE);
    if (!Number.isInteger(pricePaise) || pricePaise < 100) throw new Error('PREMIUM_PRICE_PAISE must be a whole number of paise, at least 100');
    config.billing = {
      keyId: env.RAZORPAY_KEY_ID,
      keySecret: env.RAZORPAY_KEY_SECRET,
      webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
      pricePaise,
    };
  }
  if (!config.pepper && (config.ownerTokenHash || config.billing)) {
    throw new Error('SERVER_PEPPER is required when OWNER_TOKEN_HASH or the Razorpay variables are set');
  }
  return config;
}
