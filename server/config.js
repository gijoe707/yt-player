import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSigner } from './entitlement.js';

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
    graceDays: env.PREMIUM_GRACE_DAYS === undefined || env.PREMIUM_GRACE_DAYS === '' ? 3 : Number(env.PREMIUM_GRACE_DAYS),
    entitlementKey: env.ENTITLEMENT_PRIVATE_KEY || '',
  };
  if (!Number.isInteger(config.graceDays) || config.graceDays < 0) throw new Error('PREMIUM_GRACE_DAYS must be a whole number of days');
  if (config.entitlementKey) createSigner(config.entitlementKey);
  if (config.pepper && config.pepper.length < 32) throw new Error('SERVER_PEPPER must be at least 32 characters');
  if (config.ownerTokenHash && !/^[0-9a-f]{64}$/.test(config.ownerTokenHash)) {
    throw new Error('OWNER_TOKEN_HASH must be 64 hex characters; make one with: npm run owner-passkey');
  }

  const names = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'RAZORPAY_PLAN_ID'];
  const missing = names.filter((n) => !env[n]);
  if (missing.length && missing.length < names.length) throw new Error(`Razorpay is only partly set up. Missing: ${missing.join(', ')}`);
  if (!missing.length) {
    config.billing = {
      keyId: env.RAZORPAY_KEY_ID,
      keySecret: env.RAZORPAY_KEY_SECRET,
      webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
      planId: env.RAZORPAY_PLAN_ID,
    };
  }
  if (!config.pepper && (config.ownerTokenHash || config.billing)) {
    throw new Error('SERVER_PEPPER is required when OWNER_TOKEN_HASH or the Razorpay variables are set');
  }
  return config;
}
