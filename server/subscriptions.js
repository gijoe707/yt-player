// Monthly premium through Razorpay Subscriptions (master-prompt 10.2).
import { hmac, safeEqual } from './crypto.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** How long a checkout signature alone keeps premium on while the webhook has not arrived. */
export const UNCONFIRMED_MS = 72 * HOUR;
/** Razorpay has no open-ended subscription: ten years of months. */
const TOTAL_COUNT = 120;
const OVER = ['cancelled', 'completed', 'expired'];
const STATES = ['created', 'authenticated', 'activated', 'charged', 'pending', 'halted', 'cancelled', 'completed', 'paused', 'resumed', 'updated'];

export class BillingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createSubscriptions({ db, billing, graceDays = 3, fetch, log, now }) {
  const sql = {
    add: db.prepare("INSERT INTO subscriptions (account_id, razorpay_subscription_id, status) VALUES (?, ?, 'created')"),
    of: db.prepare('SELECT * FROM subscriptions WHERE account_id = ? ORDER BY id'),
    byRazorpayId: db.prepare('SELECT * FROM subscriptions WHERE razorpay_subscription_id = ?'),
    setStatus: db.prepare('UPDATE subscriptions SET status = ?, last_event_at = ? WHERE id = ?'),
    setCancelled: db.prepare('UPDATE subscriptions SET cancel_at_cycle_end = 1 WHERE id = ?'),
    setVerified: db.prepare('UPDATE subscriptions SET verified_at = COALESCE(verified_at, ?), verified_payment_id = COALESCE(verified_payment_id, ?) WHERE id = ?'),
    addCharge: db.prepare(`INSERT OR IGNORE INTO charges (razorpay_payment_id, account_id, razorpay_subscription_id, amount_paise, currency, period_end, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`),
    // The latest billed period decides: if that one was refunded, the subscription gives nothing.
    latestCharge: db.prepare(`SELECT c.*, r.razorpay_payment_id IS NOT NULL AS revoked FROM charges c
      LEFT JOIN revoked_payments r USING (razorpay_payment_id)
      WHERE c.razorpay_subscription_id = ? ORDER BY c.period_end DESC, c.paid_at DESC LIMIT 1`),
    isRevoked: db.prepare('SELECT 1 FROM revoked_payments WHERE razorpay_payment_id = ?'),
    revoke: db.prepare('INSERT OR IGNORE INTO revoked_payments (razorpay_payment_id, reason) VALUES (?, ?)'),
    chargeById: db.prepare('SELECT * FROM charges WHERE razorpay_payment_id = ?'),
  };

  async function razorpay(method, path, body) {
    let res;
    try {
      res = await fetch(`https://api.razorpay.com/v1${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${Buffer.from(`${billing.keyId}:${billing.keySecret}`).toString('base64')}`,
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      log(`razorpay ${method} failed: ${e.name}`);
      throw new BillingError(502, 'Could not reach the payment service');
    }
    if (!res.ok) {
      log(`razorpay ${method} answered ${res.status}`);
      throw new BillingError(502, 'Could not reach the payment service');
    }
    return res.json();
  }

  let price = null;
  let askAgainAt = 0;
  /** The plan holds the price; asked once and remembered. */
  async function pricePaise() {
    if (!billing) return null;
    // A failing Razorpay must not slow down every look at the account.
    if (price === null && now() >= askAgainAt) {
      askAgainAt = now() + 60_000;
      const plan = await razorpay('GET', `/plans/${billing.planId}`).catch(() => null);
      if (Number.isInteger(plan?.item?.amount)) price = plan.item.amount;
    }
    return price;
  }

  const renewing = (s) => !s.cancel_at_cycle_end && !OVER.includes(s.status);

  /** What one subscription is worth now: { until, renews, revoked }. until is 0 when it gives nothing. */
  function worth(s) {
    const charge = sql.latestCharge.get(s.razorpay_subscription_id);
    if (charge) {
      if (charge.revoked) return { until: 0, renews: renewing(s), revoked: true };
      return { until: charge.period_end + (renewing(s) ? graceDays * DAY : 0), renews: renewing(s), revoked: false };
    }
    if (!s.verified_at) return { until: 0, renews: false, revoked: false };
    if (sql.isRevoked.get(s.verified_payment_id)) return { until: 0, renews: renewing(s), revoked: true };
    return { until: s.verified_at + UNCONFIRMED_MS, renews: renewing(s), revoked: false };
  }

  /** The best of an account's subscriptions. */
  function state(accountId) {
    const all = sql.of.all(accountId).map((s) => ({ ...s, ...worth(s) }));
    const best = all.filter((s) => s.until > now()).sort((a, b) => b.until - a.until)[0];
    return {
      active: !!best,
      expiresAt: best ? best.until : null,
      // Anything paid for that will still charge, active or not, so that it can be cancelled.
      renews: all.some((s) => s.renews && (s.verified_at || sql.latestCharge.get(s.razorpay_subscription_id))),
      revoked: all.some((s) => s.revoked),
    };
  }

  /** Stops one subscription at Razorpay. Throws if it might still charge. */
  async function stop(s, atCycleEnd) {
    try {
      await razorpay('POST', `/subscriptions/${s.razorpay_subscription_id}/cancel`, { cancel_at_cycle_end: atCycleEnd });
    } catch (e) {
      // Razorpay refuses to cancel what is already over, which is fine.
      const remote = await razorpay('GET', `/subscriptions/${s.razorpay_subscription_id}`).catch(() => null);
      if (!OVER.includes(remote?.status)) throw e;
    }
    if (atCycleEnd) sql.setCancelled.run(s.id);
    else sql.setStatus.run('cancelled', now(), s.id);
  }

  const busy = new Set();
  /** One payment operation at a time per account, so a double press cannot start two subscriptions. */
  async function alone(accountId, job) {
    if (busy.has(accountId)) throw new BillingError(409, 'A payment request is already in progress');
    busy.add(accountId);
    try {
      return await job();
    } finally {
      busy.delete(accountId);
    }
  }

  const create = (accountId) =>
    alone(accountId, async () => {
      if (state(accountId).active) throw new BillingError(409, 'Premium is already active');
      for (const s of sql.of.all(accountId).filter(renewing)) {
        // Razorpay is asked, because the webhook may be late: a paid subscription must not be replaced.
        const { status } = await razorpay('GET', `/subscriptions/${s.razorpay_subscription_id}`);
        // An unpaid checkout can be used again.
        if (status === 'created') return s.razorpay_subscription_id;
        if (OVER.includes(status)) {
          sql.setStatus.run(status, now(), s.id);
          continue;
        }
        if ((status === 'active' || status === 'authenticated') && !worth(s).revoked) {
          throw new BillingError(409, 'A payment is still being confirmed. Try again later, or cancel the subscription first.');
        }
        // A failing or refunded subscription is replaced.
        await stop(s, false);
      }
      const made = await razorpay('POST', '/subscriptions', { plan_id: billing.planId, total_count: TOTAL_COUNT, customer_notify: 1 });
      if (!made?.id) throw new BillingError(502, 'Could not reach the payment service');
      sql.add.run(accountId, made.id);
      return made.id;
    });

  /** Checks the signature checkout returns. */
  function verify(accountId, paymentId, subscriptionId, signature) {
    const s = sql.byRazorpayId.get(subscriptionId);
    if (!s || s.account_id !== accountId || !safeEqual(hmac(billing.keySecret, `${paymentId}|${s.razorpay_subscription_id}`), signature)) {
      throw new BillingError(400, 'The payment could not be verified');
    }
    sql.setVerified.run(now(), paymentId, s.id);
  }

  /** Stops renewal. Time already paid for is kept. */
  const cancel = (accountId) =>
    alone(accountId, async () => {
      const live = sql.of.all(accountId).filter(renewing);
      if (!live.length) throw new BillingError(409, 'There is no subscription to cancel');
      for (const s of live) {
        const charge = sql.latestCharge.get(s.razorpay_subscription_id);
        await stop(s, !!charge && charge.period_end > now() && s.status === 'active');
      }
    });

  /** Before an account is deleted: nothing may charge it again. */
  const cancelAll = (accountId) =>
    alone(accountId, async () => {
      for (const s of sql.of.all(accountId).filter(renewing)) await stop(s, false);
    });

  /** Applies a webhook event. Returns the account it changed, or null if it is not about a subscription of ours. */
  function apply(event) {
    const payment = event.payload?.payment?.entity;
    const entity = event.payload?.subscription?.entity;
    const name = event.event;

    if (name === 'refund.processed' || name === 'payment.dispute.created') {
      const id = (event.payload?.refund?.entity ?? event.payload?.dispute?.entity)?.payment_id ?? payment?.id;
      if (!id) return null;
      // Remembered even if the charge has not arrived yet.
      sql.revoke.run(id, name === 'refund.processed' ? 'refunded' : 'disputed');
      return sql.chargeById.get(id)?.account_id ?? null;
    }

    const kind = name.startsWith('subscription.') ? name.slice('subscription.'.length) : '';
    const s = entity?.id && sql.byRazorpayId.get(entity.id);
    if (!s || !STATES.includes(kind)) return null;

    if ((kind === 'charged' || kind === 'activated') && payment?.id && Number.isFinite(entity.current_end)) {
      sql.addCharge.run(payment.id, s.account_id, entity.id, payment.amount ?? 0, payment.currency ?? 'INR', entity.current_end * 1000, now());
    }
    // Events can arrive late or out of order: an older one must not undo a newer state, and an end is final.
    const at = Number.isFinite(event.created_at) ? event.created_at * 1000 : now();
    if (!OVER.includes(s.status) && at >= (s.last_event_at ?? 0)) sql.setStatus.run(entity.status ?? kind, at, s.id);
    return s.account_id;
  }

  return { pricePaise, state, create, verify, cancel, cancelAll, apply };
}
