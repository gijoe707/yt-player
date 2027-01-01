import express from 'express';
import { hmac, newAccountId, newPasskey, newSecret, normalisePasskey, safeEqual, sha256 } from './crypto.js';
import { createSigner } from './entitlement.js';
import { createLimiter, ipKey } from './rateLimit.js';
import { BillingError, createSubscriptions, UNCONFIRMED_MS } from './subscriptions.js';
import { InvalidCurriculum, validateCurriculum } from './validate.js';

const COOKIE = '__Host-learning-room';
const MINUTE = 60_000;
const SESSION_MS = 30 * 24 * 60 * MINUTE;
/** The Android app's token. Not Authorization, which APP_PASSWORD uses. */
const DEVICE_HEADER = 'x-device-token';
const MAX_DEVICES = 10;

const isLoopback = (ip = '') => ip === '::1' || ip.replace('::ffff:', '').startsWith('127.');

/** Accounts, payments and curriculum sync (master-prompt section 9). */
export function createPremium({ db, pepper, ownerTokenHash, billing, graceDays, entitlementKey, fetch = globalThis.fetch, log = console.log, now = Date.now }) {
  const subscriptions = createSubscriptions({ db, billing, graceDays, fetch, log, now });
  const signClaims = entitlementKey ? createSigner(entitlementKey) : null;
  const sql = {
    accountByHash: db.prepare('SELECT * FROM accounts WHERE token_hash = ?'),
    accountById: db.prepare('SELECT * FROM accounts WHERE id = ?'),
    owner: db.prepare("SELECT * FROM accounts WHERE role = 'owner'"),
    addAccount: db.prepare('INSERT INTO accounts (id, token_hash, role, created_at) VALUES (?, ?, ?, ?)'),
    setTokenHash: db.prepare('UPDATE accounts SET token_hash = ? WHERE id = ?'),
    setPremium: db.prepare('UPDATE accounts SET premium_status = ? WHERE id = ?'),
    deleteAccount: db.prepare('DELETE FROM accounts WHERE id = ?'),
    addSession: db.prepare('INSERT INTO sessions (account_id, session_hash, expires_at) VALUES (?, ?, ?)'),
    session: db.prepare('SELECT * FROM sessions WHERE session_hash = ? AND expires_at > ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
    deleteSessions: db.prepare('DELETE FROM sessions WHERE account_id = ? AND id <> ?'),
    deleteExpired: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    addDevice: db.prepare('INSERT INTO device_tokens (account_id, token_hash, label, created_at, last_used_at) VALUES (?, ?, ?, ?, ?)'),
    device: db.prepare('SELECT * FROM device_tokens WHERE token_hash = ?'),
    devicesOf: db.prepare('SELECT * FROM device_tokens WHERE account_id = ? ORDER BY id'),
    useDevice: db.prepare('UPDATE device_tokens SET last_used_at = ? WHERE id = ?'),
    deleteDevice: db.prepare('DELETE FROM device_tokens WHERE id = ? AND account_id = ?'),
    deleteDevices: db.prepare('DELETE FROM device_tokens WHERE account_id = ? AND id <> ?'),
    paymentsOf: db.prepare('SELECT * FROM payments WHERE account_id = ?'),
    paymentByOrder: db.prepare('SELECT * FROM payments WHERE razorpay_order_id = ?'),
    paymentById: db.prepare('SELECT * FROM payments WHERE razorpay_payment_id = ?'),
    setPayment: db.prepare('UPDATE payments SET status = ?, razorpay_payment_id = COALESCE(?, razorpay_payment_id), verified_at = COALESCE(verified_at, ?) WHERE id = ?'),
    addEvent: db.prepare('INSERT OR IGNORE INTO webhook_events (event_id, type, received_at) VALUES (?, ?, ?)'),
    curriculum: db.prepare('SELECT * FROM curricula WHERE account_id = ?'),
    saveCurriculum: db.prepare(`INSERT INTO curricula (account_id, payload_json, version, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (account_id) DO UPDATE SET payload_json = excluded.payload_json, version = excluded.version, updated_at = excluded.updated_at`),
    deleteCurriculum: db.prepare('DELETE FROM curricula WHERE account_id = ?'),
  };

  db.transaction(() => {
    const owner = sql.owner.get();
    if (owner && owner.token_hash !== ownerTokenHash) {
      sql.deleteSessions.run(owner.id, -1);
      sql.deleteDevices.run(owner.id, -1);
    }
    // Without the variable the owner account stays, but no passkey can open it.
    if (!ownerTokenHash) return owner && sql.setTokenHash.run('disabled', owner.id);
    if (owner) return sql.setTokenHash.run(ownerTokenHash, owner.id);
    sql.addAccount.run(newAccountId(), ownerTokenHash, 'owner', now());
  })();

  // --- Sessions ---

  function readCookie(req) {
    for (const part of (req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return '';
  }

  const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };

  function startSession(res, accountId) {
    sql.deleteExpired.run(now());
    const secret = newSecret();
    sql.addSession.run(accountId, hmac(pepper, secret), now() + SESSION_MS);
    res.cookie(COOKIE, secret, { ...cookieOptions, maxAge: SESSION_MS });
  }

  /** One-time payments made before subscriptions: confirmed ones never expire. */
  function lifetime(accountId) {
    const payments = sql.paymentsOf.all(accountId);
    const paid = payments.some((p) => p.status === 'paid');
    const unconfirmed = payments.filter((p) => p.status === 'verified').map((p) => p.verified_at + UNCONFIRMED_MS);
    const until = paid ? null : Math.max(0, ...unconfirmed);
    return { active: paid || until > now(), expiresAt: until || null, revoked: payments.some((p) => p.status === 'refunded' || p.status === 'disputed') };
  }

  /** Recomputed from what was paid, so it is right whatever order the events came in. */
  function refreshPremium(accountId) {
    const account = sql.accountById.get(accountId);
    if (!account) return null;
    const once = lifetime(accountId);
    const monthly = subscriptions.state(accountId);
    const active = once.active || monthly.active;
    const status = active ? 'active' : once.revoked || monthly.revoked ? 'revoked' : 'none';
    if (status !== account.premium_status) sql.setPremium.run(status, accountId);
    // null: no end date (owner, or a one-time payment).
    const expiresAt = once.active ? once.expiresAt && Math.max(once.expiresAt, monthly.expiresAt ?? 0) : monthly.expiresAt;
    return { ...account, premium_status: status, expiresAt: account.role === 'owner' ? null : expiresAt, renews: monthly.renews };
  }

  /** The account behind the request's device token or cookie, or null. */
  function accountOf(req) {
    const token = req.get(DEVICE_HEADER);
    if (token !== undefined) {
      const device = sql.device.get(hmac(pepper, token));
      if (!device) return null;
      if (now() - device.last_used_at > MINUTE) sql.useDevice.run(now(), device.id);
      const account = refreshPremium(device.account_id);
      return account && { ...account, deviceId: device.id };
    }
    const secret = readCookie(req);
    const session = secret && sql.session.get(hmac(pepper, secret), now());
    if (!session) return null;
    const account = refreshPremium(session.account_id);
    return account && { ...account, sessionId: session.id };
  }

  /** A token that no longer works is answered 401, so the app can tell "revoked" from "signed out". */
  const checkDevice = (req, res, next) => {
    const token = req.get(DEVICE_HEADER);
    if (token === undefined || sql.device.get(hmac(pepper, token))) return next();
    res.status(401).json({ error: 'This device has been signed out' });
  };

  const isPremium = (a) => a.role === 'owner' || a.premium_status === 'active';
  const ownFilesAllowed = (account) => (account ? account.role === 'owner' : !ownerTokenHash);
  const describe = (a) => ({ id: a.id, role: a.role, premium_status: isPremium(a) ? 'active' : a.premium_status });
  const plan = (a) => ({ expiresAt: a.expiresAt, renews: a.renews });

  // --- Guards ---

  const limitAuthIp = createLimiter(10, 15 * MINUTE, now);
  const limitAuthKey = createLimiter(10, 15 * MINUTE, now);
  const limitOrders = createLimiter(20, 60 * MINUTE, now);

  const tooMany = (res, seconds) => res.set('Retry-After', String(seconds)).status(429).json({ error: 'Too many attempts. Try again later.' });

  const authLimit = (req, res, next) => {
    const wait = limitAuthIp(ipKey(req.ip));
    return wait ? tooMany(res, wait) : next();
  };
  const needSession = (req, res, next) => {
    req.account = accountOf(req);
    return req.account ? next() : res.status(401).json({ error: 'Log in first' });
  };
  const needPremium = (req, res, next) => (isPremium(req.account) ? next() : res.status(402).json({ error: 'Premium is not active' }));
  const needBilling = (_req, res, next) => (billing ? next() : res.status(503).json({ error: 'Payments are not set up on this server' }));

  const router = express.Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.on('finish', () => log(`${req.method} ${req.baseUrl}${req.path} ${res.statusCode}`));
    if (!req.secure && !isLoopback(req.ip)) return res.status(400).json({ error: 'Accounts need HTTPS' });
    next();
  });

  // --- Razorpay webhook: signed, so no cookie, no JSON parser, no CSRF check ---

  /** One-time orders placed before subscriptions. */
  function applyOrder(event) {
    const payment = event.payload?.payment?.entity ?? {};
    const related = event.payload?.refund?.entity ?? event.payload?.dispute?.entity ?? {};
    const paymentId = payment.id ?? related.payment_id;
    const orderId = payment.order_id ?? event.payload?.order?.entity?.id;
    const row = (orderId && sql.paymentByOrder.get(orderId)) || (paymentId && sql.paymentById.get(paymentId));
    if (!row) return null;

    const revoked = row.status === 'refunded' || row.status === 'disputed';
    if (event.event === 'order.paid' || event.event === 'payment.captured') {
      if (revoked) return 'already revoked';
      if (payment.amount !== row.amount_paise || payment.currency !== row.currency) return 'amount mismatch';
      sql.setPayment.run('paid', paymentId, now(), row.id);
    } else if (event.event === 'refund.processed') {
      sql.setPayment.run('refunded', paymentId, null, row.id);
    } else if (event.event === 'payment.dispute.created') {
      if (!revoked) sql.setPayment.run('disputed', paymentId, null, row.id);
    } else return 'ignored';
    refreshPremium(row.account_id);
    return 'applied';
  }

  const applyEvent = db.transaction((eventId, event) => {
    if (!sql.addEvent.run(eventId, event.event, now()).changes) return 'repeat';
    const order = applyOrder(event);
    const accountId = subscriptions.apply(event);
    if (accountId) refreshPremium(accountId);
    return order ?? (accountId ? 'applied' : 'not ours');
  });

  router.post('/billing/webhook', needBilling, express.raw({ type: () => true, limit: '1mb' }), (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!safeEqual(hmac(billing.webhookSecret, body), req.get('x-razorpay-signature') || '')) {
      return res.status(401).json({ error: 'Bad signature' });
    }
    let event;
    try {
      event = JSON.parse(body.toString());
    } catch {
      return res.status(400).json({ error: 'Not JSON' });
    }
    if (typeof event?.event !== 'string') return res.status(400).json({ error: 'Not an event' });
    const eventId = (req.get('x-razorpay-event-id') || sha256(body)).slice(0, 100);
    const outcome = applyEvent(eventId, event);
    log(`webhook ${JSON.stringify(eventId)} ${JSON.stringify(event.event.slice(0, 60))} ${outcome}`);
    res.json({ ok: true });
  });

  // --- Cookie routes accept JSON only: another site cannot send that without a CORS preflight, which fails ---

  router.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (!/^application\/json\s*(;|$)/i.test(req.get('content-type') || '')) return res.status(415).json({ error: 'Send JSON' });
    next();
  });
  router.use(checkDevice);
  const smallJson = express.json({ limit: '10kb' });

  // --- Accounts ---

  router.get('/account', async (req, res) => {
    const price = await subscriptions.pricePaise();
    const account = accountOf(req);
    res.json({
      enabled: true,
      account: account && { ...describe(account), ...plan(account) },
      ownFiles: ownFilesAllowed(account),
      payments: !!billing,
      pricePaise: price,
    });
  });

  router.post('/auth/create-passkey', authLimit, smallJson, (_req, res) => {
    const passkey = newPasskey();
    const id = newAccountId();
    sql.addAccount.run(id, hmac(pepper, normalisePasskey(passkey)), 'customer', now());
    startSession(res, id);
    res.status(201).json({ passkey, ...describe(sql.accountById.get(id)) });
  });

  /** The account this passkey opens; otherwise answers the request and returns null. */
  function byPasskey(req, res) {
    const token = normalisePasskey(req.body?.passkey);
    const hash = token && hmac(pepper, token);
    const wait = hash && limitAuthKey(hash);
    if (wait) return void tooMany(res, wait);
    const row = hash && sql.accountByHash.get(hash);
    if (!row || !safeEqual(row.token_hash, hash)) return void res.status(401).json({ error: 'That passkey was not recognised' });
    return row;
  }

  router.post('/auth/login', authLimit, smallJson, (req, res) => {
    const row = byPasskey(req, res);
    if (!row) return;
    const old = accountOf(req);
    if (old?.sessionId) sql.deleteSession.run(old.sessionId);
    startSession(res, row.id);
    res.json(describe(refreshPremium(row.id)));
  });

  // --- The Android app's tokens ---

  router.post('/auth/device', authLimit, smallJson, (req, res) => {
    const row = byPasskey(req, res);
    if (!row) return;
    const label = (typeof req.body.label === 'string' && req.body.label.trim().slice(0, 60)) || 'Android device';
    const token = newSecret();
    db.transaction(() => {
      // The oldest make way, so reinstalling cannot pile up tokens for ever.
      const old = sql.devicesOf.all(row.id).sort((a, b) => a.last_used_at - b.last_used_at);
      for (const d of old.slice(0, Math.max(0, old.length - MAX_DEVICES + 1))) sql.deleteDevice.run(d.id, row.id);
      sql.addDevice.run(row.id, hmac(pepper, token), label, now(), now());
    })();
    res.status(201).json({ token, ...describe(refreshPremium(row.id)) });
  });

  router.get('/auth/devices', needSession, (req, res) => {
    res.json(
      sql.devicesOf.all(req.account.id).map((d) => ({
        id: d.id,
        label: d.label,
        createdAt: d.created_at,
        lastUsedAt: d.last_used_at,
        current: d.id === req.account.deviceId,
      })),
    );
  });

  router.delete('/auth/devices/:id', needSession, (req, res) => {
    const id = req.params.id === 'current' ? req.account.deviceId : Number(req.params.id);
    if (!Number.isInteger(id) || !sql.deleteDevice.run(id, req.account.id).changes) return res.status(404).json({ error: 'No such device' });
    res.json({ ok: true });
  });

  router.get('/entitlement', needSession, (req, res) => {
    if (!signClaims) return res.status(503).json({ error: 'The server has no ENTITLEMENT_PRIVATE_KEY' });
    const a = req.account;
    res.json(
      signClaims({
        accountId: a.id,
        role: a.role,
        premiumStatus: describe(a).premium_status,
        expiresAt: a.expiresAt,
        renews: a.renews,
        issuedAt: now(),
      }),
    );
  });

  router.post('/auth/logout', needSession, (req, res) => {
    if (req.account.deviceId) sql.deleteDevice.run(req.account.deviceId, req.account.id);
    else sql.deleteSession.run(req.account.sessionId);
    res.clearCookie(COOKIE, cookieOptions).json({ ok: true });
  });

  router.post('/auth/rotate', authLimit, needSession, (req, res) => {
    if (req.account.role === 'owner') {
      return res.status(409).json({ error: 'The owner passkey is changed on the server, in OWNER_TOKEN_HASH' });
    }
    const passkey = newPasskey();
    db.transaction(() => {
      sql.setTokenHash.run(hmac(pepper, normalisePasskey(passkey)), req.account.id);
      sql.deleteSessions.run(req.account.id, req.account.sessionId ?? -1);
      sql.deleteDevices.run(req.account.id, req.account.deviceId ?? -1);
    })();
    res.json({ passkey });
  });

  /** Runs a payment step, turning its expected failures into answers. */
  const billed = (job) => async (req, res) => {
    try {
      await job(req, res);
    } catch (e) {
      if (!(e instanceof BillingError)) throw e;
      res.status(e.status).json({ error: e.message });
    }
  };

  router.delete(
    '/account',
    needSession,
    billed(async (req, res) => {
      const { id, role } = req.account;
      // A deleted account must never be charged again, so this comes first.
      if (billing) await subscriptions.cancelAll(id);
      db.transaction(() => {
        sql.deleteCurriculum.run(id);
        sql.deleteSessions.run(id, -1);
        sql.deleteDevices.run(id, -1);
        // The operator's setting defines the owner account, so only its contents go.
        if (role !== 'owner') sql.deleteAccount.run(id);
      })();
      res.clearCookie(COOKIE, cookieOptions).json({
        ok: true,
        message: 'The account, its curriculum and its sessions are deleted. Payment records are kept for legal tax purposes.',
      });
    }),
  );

  // --- Billing ---

  router.post(
    '/billing/create-subscription',
    needBilling,
    needSession,
    billed(async (req, res) => {
      const wait = limitOrders(req.account.id);
      if (wait) return tooMany(res, wait);
      if (isPremium(req.account)) return res.status(409).json({ error: 'Premium is already active' });
      res.json({ subscription_id: await subscriptions.create(req.account.id), key_id: billing.keyId });
    }),
  );

  router.post(
    '/billing/verify',
    needBilling,
    needSession,
    smallJson,
    billed((req, res) => {
      const { razorpay_subscription_id: subscriptionId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body ?? {};
      if (![subscriptionId, paymentId, signature].every((v) => typeof v === 'string' && v)) {
        return res.status(400).json({ error: 'Incomplete payment details' });
      }
      subscriptions.verify(req.account.id, paymentId, subscriptionId, signature);
      const account = refreshPremium(req.account.id);
      res.json({ ...describe(account), ...plan(account) });
    }),
  );

  router.post(
    '/billing/cancel',
    needBilling,
    needSession,
    billed(async (req, res) => {
      await subscriptions.cancel(req.account.id);
      const account = refreshPremium(req.account.id);
      res.json({ ...describe(account), ...plan(account) });
    }),
  );

  // --- Curriculum ---

  const stored = (accountId) => {
    const row = sql.curriculum.get(accountId);
    return row
      ? { version: row.version, updatedAt: row.updated_at, data: JSON.parse(row.payload_json) }
      : { version: 0, updatedAt: null, data: null };
  };

  router.get('/curriculum', needSession, needPremium, (req, res) => res.json(stored(req.account.id)));

  // The limit leaves room for the wrapper; validateCurriculum checks the 512 KB exactly.
  router.put('/curriculum', needSession, needPremium, express.json({ limit: '520kb' }), (req, res) => {
    const { baseVersion, data } = req.body ?? {};
    if (!Number.isInteger(baseVersion) || baseVersion < 0) return res.status(400).json({ error: 'baseVersion is missing' });
    let payload;
    try {
      payload = validateCurriculum(data, { allowFiles: req.account.role === 'owner' });
    } catch (e) {
      if (!(e instanceof InvalidCurriculum)) throw e;
      return res.status(e.status).json({ error: e.message });
    }
    // better-sqlite3 is synchronous, so nothing runs between this read and the write.
    const current = stored(req.account.id);
    if (current.version !== baseVersion) return res.status(409).json({ error: 'The cloud copy has changed', ...current });
    const updatedAt = now();
    sql.saveCurriculum.run(req.account.id, payload, baseVersion + 1, updatedAt);
    res.json({ version: baseVersion + 1, updatedAt });
  });

  /** For /api/media and /media: the owner's files are not for customers. */
  const ownFilesOnly = (req, res, next) => {
    const token = req.get(DEVICE_HEADER);
    if (token !== undefined && !sql.device.get(hmac(pepper, token))) return res.status(401).json({ error: 'This device has been signed out' });
    const account = accountOf(req);
    if (ownFilesAllowed(account)) return next();
    res.status(account ? 403 : 401).json({ error: 'Only the owner can use these files' });
  };

  return { router, ownFilesOnly };
}
