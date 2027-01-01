import express from 'express';
import { hmac, newAccountId, newPasskey, newSecret, normalisePasskey, safeEqual, sha256 } from './crypto.js';
import { createLimiter, ipKey } from './rateLimit.js';
import { InvalidCurriculum, validateCurriculum } from './validate.js';

const COOKIE = '__Host-learning-room';
const MINUTE = 60_000;
const SESSION_MS = 30 * 24 * 60 * MINUTE;
/** How long a checkout signature alone keeps premium on while the webhook has not arrived. */
const UNCONFIRMED_MS = 72 * 60 * MINUTE;

const isLoopback = (ip = '') => ip === '::1' || ip.replace('::ffff:', '').startsWith('127.');

/** Accounts, payments and curriculum sync (master-prompt section 9). */
export function createPremium({ db, pepper, ownerTokenHash, billing, fetch = globalThis.fetch, log = console.log, now = Date.now }) {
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
    addOrder: db.prepare("INSERT INTO payments (account_id, razorpay_order_id, amount_paise, currency, status) VALUES (?, ?, ?, ?, 'created')"),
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
    if (owner && owner.token_hash !== ownerTokenHash) sql.deleteSessions.run(owner.id, -1);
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

  /** Recomputed from payments, so it is right whatever order the events came in. */
  function refreshPremium(accountId) {
    const account = sql.accountById.get(accountId);
    if (!account) return null;
    const payments = sql.paymentsOf.all(accountId);
    const good = payments.some((p) => p.status === 'paid' || (p.status === 'verified' && p.verified_at > now() - UNCONFIRMED_MS));
    const status = good ? 'active' : payments.some((p) => p.status === 'refunded' || p.status === 'disputed') ? 'revoked' : 'none';
    if (status !== account.premium_status) sql.setPremium.run(status, accountId);
    return { ...account, premium_status: status };
  }

  /** The account behind the request's cookie, or null. */
  function accountOf(req) {
    const secret = readCookie(req);
    const session = secret && sql.session.get(hmac(pepper, secret), now());
    if (!session) return null;
    const account = refreshPremium(session.account_id);
    return account && { ...account, sessionId: session.id };
  }

  const isPremium = (a) => a.role === 'owner' || a.premium_status === 'active';
  const ownFilesAllowed = (account) => (account ? account.role === 'owner' : !ownerTokenHash);
  const describe = (a) => ({ id: a.id, role: a.role, premium_status: isPremium(a) ? 'active' : a.premium_status });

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

  const applyEvent = db.transaction((eventId, event) => {
    if (!sql.addEvent.run(eventId, event.event, now()).changes) return 'repeat';
    const payment = event.payload?.payment?.entity ?? {};
    const related = event.payload?.refund?.entity ?? event.payload?.dispute?.entity ?? {};
    const paymentId = payment.id ?? related.payment_id;
    const orderId = payment.order_id ?? event.payload?.order?.entity?.id;
    const row = (orderId && sql.paymentByOrder.get(orderId)) || (paymentId && sql.paymentById.get(paymentId));
    if (!row) return 'not ours';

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
  const smallJson = express.json({ limit: '10kb' });

  // --- Accounts ---

  router.get('/account', (req, res) => {
    const account = accountOf(req);
    res.json({
      enabled: true,
      account: account && describe(account),
      ownFiles: ownFilesAllowed(account),
      pricePaise: billing ? billing.pricePaise : null,
    });
  });

  router.post('/auth/create-passkey', authLimit, smallJson, (_req, res) => {
    const passkey = newPasskey();
    const id = newAccountId();
    sql.addAccount.run(id, hmac(pepper, normalisePasskey(passkey)), 'customer', now());
    startSession(res, id);
    res.status(201).json({ passkey, ...describe(sql.accountById.get(id)) });
  });

  router.post('/auth/login', authLimit, smallJson, (req, res) => {
    const token = normalisePasskey(req.body?.passkey);
    const hash = token && hmac(pepper, token);
    const wait = hash && limitAuthKey(hash);
    if (wait) return tooMany(res, wait);
    const row = hash && sql.accountByHash.get(hash);
    if (!row || !safeEqual(row.token_hash, hash)) return res.status(401).json({ error: 'That passkey was not recognised' });
    const old = accountOf(req);
    if (old) sql.deleteSession.run(old.sessionId);
    startSession(res, row.id);
    res.json(describe(refreshPremium(row.id)));
  });

  router.post('/auth/logout', needSession, (req, res) => {
    sql.deleteSession.run(req.account.sessionId);
    res.clearCookie(COOKIE, cookieOptions).json({ ok: true });
  });

  router.post('/auth/rotate', authLimit, needSession, (req, res) => {
    if (req.account.role === 'owner') {
      return res.status(409).json({ error: 'The owner passkey is changed on the server, in OWNER_TOKEN_HASH' });
    }
    const passkey = newPasskey();
    db.transaction(() => {
      sql.setTokenHash.run(hmac(pepper, normalisePasskey(passkey)), req.account.id);
      sql.deleteSessions.run(req.account.id, req.account.sessionId);
    })();
    res.json({ passkey });
  });

  router.delete('/account', needSession, (req, res) => {
    const { id, role } = req.account;
    db.transaction(() => {
      sql.deleteCurriculum.run(id);
      sql.deleteSessions.run(id, -1);
      // The operator's setting defines the owner account, so only its contents go.
      if (role !== 'owner') sql.deleteAccount.run(id);
    })();
    res.clearCookie(COOKIE, cookieOptions).json({
      ok: true,
      message: 'The account, its curriculum and its sessions are deleted. Payment records are kept for legal tax purposes.',
    });
  });

  // --- Billing ---

  router.post('/billing/create-order', needBilling, needSession, async (req, res) => {
    const wait = limitOrders(req.account.id);
    if (wait) return tooMany(res, wait);
    if (isPremium(req.account)) return res.status(409).json({ error: 'Premium is already active' });

    const amount = billing.pricePaise;
    let order;
    try {
      const r = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${Buffer.from(`${billing.keyId}:${billing.keySecret}`).toString('base64')}`,
        },
        body: JSON.stringify({ amount, currency: 'INR', receipt: `acct_${req.account.id}_${now()}` }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) log(`razorpay create-order answered ${r.status}`);
      else order = await r.json();
    } catch (e) {
      log(`razorpay create-order failed: ${e.name}`);
    }
    if (!order?.id) return res.status(502).json({ error: 'Could not reach the payment service' });
    sql.addOrder.run(req.account.id, order.id, amount, 'INR');
    res.json({ order_id: order.id, key_id: billing.keyId });
  });

  router.post('/billing/verify', needBilling, needSession, smallJson, (req, res) => {
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body ?? {};
    if (![orderId, paymentId, signature].every((v) => typeof v === 'string' && v)) return res.status(400).json({ error: 'Incomplete payment details' });
    const row = sql.paymentByOrder.get(orderId);
    if (!row || row.account_id !== req.account.id || !safeEqual(hmac(billing.keySecret, `${orderId}|${paymentId}`), signature)) {
      return res.status(400).json({ error: 'The payment could not be verified' });
    }
    if (row.status === 'created') sql.setPayment.run('verified', paymentId, now(), row.id);
    res.json(describe(refreshPremium(req.account.id)));
  });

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
    const account = accountOf(req);
    if (ownFilesAllowed(account)) return next();
    res.status(account ? 403 : 401).json({ error: 'Only the owner can use these files' });
  };

  return { router, ownFilesOnly };
}
