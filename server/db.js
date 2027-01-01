import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('owner', 'customer')),
      premium_status TEXT NOT NULL DEFAULT 'none' CHECK (premium_status IN ('none', 'active', 'revoked')),
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      session_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
    -- No foreign key: payment records outlive a deleted account.
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY,
      account_id TEXT NOT NULL,
      razorpay_order_id TEXT NOT NULL UNIQUE,
      razorpay_payment_id TEXT,
      amount_paise INTEGER NOT NULL,
      currency TEXT NOT NULL,
      -- created, verified (checkout signature), paid (webhook), refunded, disputed
      status TEXT NOT NULL,
      verified_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS payments_account ON payments(account_id);
    CREATE INDEX IF NOT EXISTS payments_payment ON payments(razorpay_payment_id);
    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY,
      account_id TEXT NOT NULL,
      razorpay_subscription_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      cancel_at_cycle_end INTEGER NOT NULL DEFAULT 0,
      verified_at INTEGER,
      verified_payment_id TEXT,
      last_event_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS subscriptions_account ON subscriptions(account_id);
    -- One row per month paid. Kept for tax purposes, like payments.
    CREATE TABLE IF NOT EXISTS charges (
      razorpay_payment_id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      razorpay_subscription_id TEXT NOT NULL,
      amount_paise INTEGER NOT NULL,
      currency TEXT NOT NULL,
      period_end INTEGER NOT NULL,
      paid_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS charges_subscription ON charges(razorpay_subscription_id);
    CREATE TABLE IF NOT EXISTS revoked_payments (
      razorpay_payment_id TEXT PRIMARY KEY,
      reason TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS device_tokens (
      id INTEGER PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_used_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS device_tokens_account ON device_tokens(account_id);
    CREATE TABLE IF NOT EXISTS webhook_events (
      event_id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      received_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS curricula (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      payload_json TEXT NOT NULL,
      version INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  return db;
}
