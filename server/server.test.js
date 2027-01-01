import { frameAspect, jpegAspect } from './youtube.js';
import { createHmac, generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { hmac, newPasskey, normalisePasskey } from './crypto.js';
import { openDb } from './db.js';
import { createLimiter, ipKey } from './rateLimit.js';

const pepper = 'p'.repeat(32);
const billing = { keyId: 'rzp_test_x', keySecret: 'key-secret', webhookSecret: 'hook-secret', planId: 'plan_x' };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const entitlementKey = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
const open = [];

afterEach(() => {
  for (const close of open.splice(0)) close();
});

async function setup(options = {}) {
  const mediaDir = mkdtempSync(path.join(tmpdir(), 'lr-'));
  writeFileSync(path.join(mediaDir, 'a.mp4'), '0123456789');
  const db = options.db === undefined ? openDb(':memory:') : options.db;
  const logs = [];
  const calls = [];
  /** status: what Razorpay says about each subscription; 'created' until a test says otherwise. */
  const razorpay = { down: false, made: 0, status: {} };
  const clock = { now: 1_800_000_000_000 };
  const app = createApp({
    mediaDir,
    distDir: path.join(mediaDir, 'none'),
    pepper,
    billing,
    entitlementKey,
    log: (l) => logs.push(l),
    now: () => clock.now,
    fetch: async (url, init) => {
      const path = url.replace('https://api.razorpay.com/v1', '');
      calls.push({ method: init.method, path, body: init.body && JSON.parse(init.body) });
      if (razorpay.down) return new Response('', { status: 500 });
      if (path.startsWith('/plans/')) return Response.json({ item: { amount: 9900 } });
      if (path === '/subscriptions') return Response.json({ id: `sub_${++razorpay.made}` });
      return Response.json({ status: razorpay.status[path.split('/')[2]] ?? 'created' });
    },
    ...options,
    db,
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  open.push(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  let ip = 0;

  /** One browser: keeps its cookie, and has its own address so that rate limits stay out of the way. */
  const browser = (address = `10.0.0.${++ip}`) => {
    const jar = { cookie: '' };
    const send = async (method, url, body, headers = {}) => {
      const res = await fetch(base + url, {
        method,
        headers: {
          'X-Forwarded-For': address,
          'X-Forwarded-Proto': 'https',
          ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
          ...(jar.cookie ? { Cookie: jar.cookie } : {}),
          ...headers,
        },
        body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body ?? {}),
      });
      const set = res.headers.get('set-cookie');
      if (set) jar.cookie = set.split(';')[0];
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, body: json, text, headers: res.headers };
    };
    return {
      jar,
      get: (u, h) => send('GET', u, undefined, h),
      post: (u, b, h) => send('POST', u, b, h),
      put: (u, b, h) => send('PUT', u, b, h),
      del: (u, h) => send('DELETE', u, undefined, h),
    };
  };

  const hook = (event, { id = `evt_${Math.random()}`, signature } = {}) => {
    const body = JSON.stringify(event);
    return browser().post('/api/billing/webhook', body, {
      'X-Razorpay-Event-Id': id,
      'X-Razorpay-Signature': signature ?? createHmac('sha256', billing.webhookSecret).update(body).digest('hex'),
    });
  };

  const customer = async ({ paid = false } = {}) => {
    const b = browser();
    const { body } = await b.post('/api/auth/create-passkey');
    Object.assign(b, { passkey: body.passkey, id: body.id });
    if (paid) {
      const { body: made } = await b.post('/api/billing/create-subscription');
      b.sub = made.subscription_id;
      await hook(charged(b.sub, clock.now + 30 * DAY));
    }
    return b;
  };
  /** An account from before subscriptions, with an order awaiting or having a one-time payment. */
  const oneTime = async (orderId = 'order_1') => {
    const b = await customer();
    db.prepare("INSERT INTO payments (account_id, razorpay_order_id, amount_paise, currency, status) VALUES (?, ?, 49900, 'INR', 'created')").run(b.id, orderId);
    return b;
  };
  return { db, logs, calls, razorpay, clock, browser, hook, customer, oneTime, base };
}

const payment = (order_id, extra) => ({ entity: { id: `pay_${order_id}`, order_id, amount: 49900, currency: 'INR', ...extra } });
const captured = (orderId, extra) => ({ event: 'payment.captured', payload: { payment: payment(orderId, extra) } });
const charged = (sub, until, { id = `pay_${sub}_${until}`, kind = 'charged', status = 'active', at } = {}) => ({
  event: `subscription.${kind}`,
  created_at: at,
  payload: {
    subscription: { entity: { id: sub, status, current_end: Math.floor(until / 1000) } },
    payment: { entity: { id, amount: 9900, currency: 'INR' } },
  },
});
const video = (id, extra) => ({ type: 'video', id, title: id, youtubeId: 'dQw4w9WgXcQ', completed: false, ...extra });
const data = (...nodes) => ({ version: 1, nodes });
const status = async (b) => (await b.get('/api/account')).body.account?.premium_status;

describe('passkeys and sessions', () => {
  it('makes 256-bit passkeys and accepts them typed loosely', () => {
    const p = newPasskey();
    expect(p).toMatch(/^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/);
    expect(normalisePasskey(` ${p.toLowerCase().replaceAll('-', ' ')} `)).toBe(p.replaceAll('-', ''));
    expect(normalisePasskey('short')).toBeNull();
    expect(normalisePasskey({})).toBeNull();
  });

  it('logs in on a second browser and stores only hashes', async () => {
    const { customer, browser, db } = await setup();
    const a = await customer();
    const b = browser();
    const login = await b.post('/api/auth/login', { passkey: a.passkey });
    expect(login.status).toBe(200);
    expect(login.body).toEqual({ id: a.id, role: 'customer', premium_status: 'none' });
    const cookie = login.headers.get('set-cookie');
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=2592000']) expect(cookie).toContain(part);

    const dump = JSON.stringify([db.prepare('SELECT * FROM accounts').all(), db.prepare('SELECT * FROM sessions').all()]);
    expect(dump).not.toContain(normalisePasskey(a.passkey));
    expect(dump).not.toContain(b.jar.cookie.split('=')[1]);
  });

  it('refuses wrong passkeys, ends sessions on logout and after 30 days', async () => {
    const { customer, browser, clock } = await setup();
    expect((await browser().post('/api/auth/login', { passkey: newPasskey() })).status).toBe(401);
    const a = await customer();
    const old = a.jar.cookie;
    expect((await a.post('/api/auth/logout')).status).toBe(200);
    a.jar.cookie = old;
    expect((await a.get('/api/curriculum')).status).toBe(401);
    const b = await customer();
    expect((await b.get('/api/curriculum')).status).toBe(402);
    clock.now += 31 * 24 * HOUR;
    expect((await b.get('/api/curriculum')).status).toBe(401);
  });

  it('rotation ends the old passkey and the other sessions', async () => {
    const { customer, browser } = await setup();
    const a = await customer();
    const other = browser();
    await other.post('/api/auth/login', { passkey: a.passkey });
    const { body } = await a.post('/api/auth/rotate');
    expect((await other.get('/api/curriculum')).status).toBe(401);
    expect((await a.get('/api/curriculum')).status).toBe(402);
    expect((await other.post('/api/auth/login', { passkey: a.passkey })).status).toBe(401);
    expect((await other.post('/api/auth/login', { passkey: body.passkey })).status).toBe(200);
  });

  it('deletes the account but keeps payment records', async () => {
    const { customer, db } = await setup();
    const a = await customer({ paid: true });
    await a.put('/api/curriculum', { baseVersion: 0, data: data(video('a')) });
    const res = await a.del('/api/account');
    expect(res.body.message).toMatch(/Payment records are kept/);
    const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    expect([count('accounts'), count('sessions'), count('curricula'), count('charges')]).toEqual([0, 0, 0, 1]);
    expect((await a.post('/api/auth/login', { passkey: a.passkey })).status).toBe(401);
  });
});

describe('monthly premium', () => {
  const proof = (sub, payment = 'pay_1') => ({
    razorpay_subscription_id: sub,
    razorpay_payment_id: payment,
    razorpay_signature: hmac(billing.keySecret, `${payment}|${sub}`),
  });
  const account = async (b) => (await b.get('/api/account')).body.account;

  it('creates one subscription to the plan and reuses it until paid', async () => {
    const { customer, calls } = await setup();
    const a = await customer();
    expect((await a.post('/api/billing/create-subscription', { amount: 1 })).body).toEqual({ subscription_id: 'sub_1', key_id: 'rzp_test_x' });
    expect((await a.post('/api/billing/create-subscription')).body.subscription_id).toBe('sub_1');
    expect(calls.filter((c) => c.path === '/subscriptions')).toEqual([
      { method: 'POST', path: '/subscriptions', body: { plan_id: 'plan_x', total_count: 120, customer_notify: 1 } },
    ]);
    expect((await a.get('/api/account')).body.pricePaise).toBe(9900);
    expect((await a.get('/api/curriculum')).status).toBe(402);
  });

  it('lasts to the end of the paid month plus the retry days, and each charge extends it', async () => {
    const { customer, clock, hook } = await setup();
    const a = await customer({ paid: true });
    const first = clock.now + 30 * DAY;
    expect(await account(a)).toMatchObject({ premium_status: 'active', renews: true, expiresAt: Math.floor(first / 1000) * 1000 + 3 * DAY });
    await hook(charged(a.sub, first + 30 * DAY));
    clock.now = first + 10 * DAY;
    await a.post('/api/auth/login', { passkey: a.passkey });
    expect(await status(a)).toBe('active');
    clock.now = first + 34 * DAY;
    await a.post('/api/auth/login', { passkey: a.passkey });
    expect(await status(a)).toBe('none');
  });

  it('an older charge arriving late does not shorten it, and a replay changes nothing', async () => {
    const { customer, clock, hook, db } = await setup();
    const a = await customer({ paid: true });
    const before = (await account(a)).expiresAt;
    await hook(charged(a.sub, clock.now - 30 * DAY), { id: 'evt_old' });
    await hook(charged(a.sub, clock.now - 30 * DAY), { id: 'evt_old' });
    expect((await account(a)).expiresAt).toBe(before);
    expect(db.prepare('SELECT COUNT(*) AS n FROM charges').get().n).toBe(2);
  });

  it('takes a checkout signature for 72 hours, then needs the webhook', async () => {
    const { customer, clock, hook } = await setup();
    const a = await customer();
    const stranger = await customer();
    await a.post('/api/billing/create-subscription');
    expect((await a.post('/api/billing/verify', { ...proof('sub_1'), razorpay_signature: '0'.repeat(64) })).status).toBe(400);
    expect((await stranger.post('/api/billing/verify', proof('sub_1'))).status).toBe(400);
    expect((await a.post('/api/billing/verify', proof('sub_1'))).body.premium_status).toBe('active');
    clock.now += 73 * HOUR;
    expect(await status(a)).toBe('none');
    await hook(charged('sub_1', clock.now + 20 * DAY, { id: 'pay_1' }));
    expect(await status(a)).toBe('active');
  });

  it.each([
    ['refund.processed', 'refund'],
    ['payment.dispute.created', 'dispute'],
  ])('%s revokes at once, even before the charge arrives; the next month restores', async (event, key) => {
    const { customer, clock, hook } = await setup();
    const a = await customer();
    await a.post('/api/billing/create-subscription');
    await hook({ event, payload: { [key]: { entity: { payment_id: 'pay_1' } } } });
    await hook(charged('sub_1', clock.now + 30 * DAY, { id: 'pay_1' }));
    expect(await status(a)).toBe('revoked');
    expect((await a.get('/api/curriculum')).status).toBe(402);
    await hook(charged('sub_1', clock.now + 60 * DAY, { id: 'pay_2' }));
    expect(await status(a)).toBe('active');
  });

  it('cancelling keeps the paid time, without the retry days', async () => {
    const { customer, clock, calls } = await setup();
    const a = await customer({ paid: true });
    const res = await a.post('/api/billing/cancel');
    expect(res.body).toMatchObject({ premium_status: 'active', renews: false, expiresAt: Math.floor((clock.now + 30 * DAY) / 1000) * 1000 });
    expect(calls.at(-1)).toMatchObject({ path: '/subscriptions/sub_1/cancel', body: { cancel_at_cycle_end: true } });
    expect((await a.post('/api/billing/cancel')).status).toBe(409);
    expect((await a.post('/api/billing/create-subscription')).status).toBe(409);
    clock.now += 30 * DAY;
    await a.post('/api/auth/login', { passkey: a.passkey });
    expect(await status(a)).toBe('none');
    expect((await a.post('/api/billing/create-subscription')).body.subscription_id).toBe('sub_2');
  });

  it('a failed renewal ends it after the retry days; a new subscription replaces the halted one', async () => {
    const { customer, clock, hook, calls, razorpay } = await setup();
    const a = await customer({ paid: true });
    razorpay.status[a.sub] = 'halted';
    clock.now += 34 * DAY;
    await hook(charged(a.sub, clock.now + 30 * DAY, { kind: 'halted', status: 'halted' }));
    await a.post('/api/auth/login', { passkey: a.passkey });
    expect(await status(a)).toBe('none');
    expect((await a.post('/api/billing/create-subscription')).body.subscription_id).toBe('sub_2');
    expect(calls.some((c) => c.path === '/subscriptions/sub_1/cancel' && c.body.cancel_at_cycle_end === false)).toBe(true);
  });

  it('never replaces a subscription Razorpay says is paid, and lets it be cancelled', async () => {
    const { customer, clock, razorpay, calls } = await setup();
    const a = await customer();
    await a.post('/api/billing/create-subscription');
    await a.post('/api/billing/verify', proof('sub_1'));
    razorpay.status.sub_1 = 'active';
    clock.now += 73 * HOUR; // the webhook never came
    expect(await account(a)).toMatchObject({ premium_status: 'none', renews: true });
    expect((await a.post('/api/billing/create-subscription')).status).toBe(409);
    expect(calls.some((c) => c.path.endsWith('/cancel'))).toBe(false);
    expect((await a.post('/api/billing/cancel')).body.renews).toBe(false);
  });

  it('replaces a refunded subscription, and forgets one that ended at Razorpay', async () => {
    const { customer, hook, razorpay, calls } = await setup();
    const a = await customer({ paid: true });
    razorpay.status[a.sub] = 'active';
    const payment = calls.length && a.sub;
    const charge = (await account(a)).expiresAt - 3 * DAY;
    await hook({ event: 'refund.processed', payload: { refund: { entity: { payment_id: `pay_${payment}_${charge}` } } } });
    expect(await account(a)).toMatchObject({ premium_status: 'revoked', renews: true });
    expect((await a.post('/api/billing/create-subscription')).body.subscription_id).toBe('sub_2');
    razorpay.status.sub_2 = 'expired';
    expect((await a.post('/api/billing/create-subscription')).body.subscription_id).toBe('sub_3');
  });

  it('asks for the price at most once a minute while Razorpay is down', async () => {
    const { browser, razorpay, calls, clock } = await setup();
    razorpay.down = true;
    const b = browser();
    expect((await b.get('/api/account')).body).toMatchObject({ payments: true, pricePaise: null });
    await b.get('/api/account');
    expect(calls).toHaveLength(1);
    razorpay.down = false;
    clock.now += 61_000;
    expect((await b.get('/api/account')).body.pricePaise).toBe(9900);
  });

  it('deleting the account cancels first, and does nothing if that fails', async () => {
    const { customer, razorpay, calls, db } = await setup();
    const a = await customer({ paid: true });
    razorpay.down = true;
    expect((await a.del('/api/account')).status).toBe(502);
    expect(await status(a)).toBe('active');
    razorpay.down = false;
    expect((await a.del('/api/account')).status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ path: '/subscriptions/sub_1/cancel', body: { cancel_at_cycle_end: false } });
    expect(db.prepare('SELECT COUNT(*) AS n FROM charges').get().n).toBe(1);
  });

  it('rejects forged webhooks and ignores unknown subscriptions', async () => {
    const { customer, hook, db, clock } = await setup();
    const a = await customer();
    await a.post('/api/billing/create-subscription');
    expect((await hook(charged('sub_1', clock.now + DAY), { signature: 'f'.repeat(64) })).status).toBe(401);
    expect(db.prepare('SELECT COUNT(*) AS n FROM webhook_events').get().n).toBe(0);
    expect((await hook(charged('sub_other', clock.now + DAY))).status).toBe(200);
    expect(await status(a)).toBe('none');
  });
});

describe('one-time payments made before subscriptions', () => {
  it('stay active for good, and a refund still revokes', async () => {
    const { oneTime, hook, clock } = await setup();
    const a = await oneTime();
    await hook(captured('order_1', { amount: 100 }));
    expect(await status(a)).toBe('none');
    await hook(captured('order_1'));
    clock.now += 20 * DAY;
    expect((await a.get('/api/account')).body.account).toMatchObject({ premium_status: 'active', expiresAt: null });
    await hook({ event: 'refund.processed', payload: { refund: { entity: { payment_id: 'pay_order_1' } } } });
    expect(await status(a)).toBe('revoked');
  });
});

describe('app devices', () => {
  const signIn = async (world, passkey) => {
    const app = world.browser();
    const { body } = await app.post('/api/auth/device', { passkey, label: 'Phone' });
    return { app, headers: { 'X-Device-Token': body.token }, token: body.token };
  };

  it('signs in with the web passkey, stores only a hash and can sync', async () => {
    const world = await setup();
    const web = await world.customer({ paid: true });
    const { app, headers, token } = await signIn(world, web.passkey);
    expect((await app.put('/api/curriculum', { baseVersion: 0, data: data(video('a')) }, headers)).status).toBe(200);
    expect((await web.get('/api/curriculum')).body.version).toBe(1);
    expect(JSON.stringify(world.db.prepare('SELECT * FROM device_tokens').all())).not.toContain(token);
    expect(world.logs.join('\n')).not.toContain(token);
    const list = (await web.get('/api/auth/devices')).body;
    expect(list).toMatchObject([{ label: 'Phone', current: false }]);
    await web.del(`/api/auth/devices/${list[0].id}`);
    expect((await app.get('/api/curriculum', headers)).status).toBe(401);
    expect((await app.get('/api/account', headers)).status).toBe(401);
    expect((await app.get('/media/a.mp4', headers)).status).toBe(401);
  });

  it('rotation, logout and deletion end tokens', async () => {
    const world = await setup();
    const web = await world.customer();
    const one = await signIn(world, web.passkey);
    const two = await signIn(world, web.passkey);
    expect((await one.app.post('/api/auth/logout', {}, one.headers)).status).toBe(200);
    expect((await one.app.get('/api/auth/devices', one.headers)).status).toBe(401);
    await web.post('/api/auth/rotate');
    expect((await two.app.get('/api/auth/devices', two.headers)).status).toBe(401);
    expect(world.db.prepare('SELECT COUNT(*) AS n FROM device_tokens').get().n).toBe(0);
  });

  it('gets a signed status that cannot be edited', async () => {
    const world = await setup();
    const web = await world.customer({ paid: true });
    const { app, headers } = await signIn(world, web.passkey);
    const { payload, signature } = (await app.get('/api/entitlement', headers)).body;
    const bytes = Buffer.from(payload, 'base64');
    expect(verify('sha256', bytes, publicKey, Buffer.from(signature, 'base64'))).toBe(true);
    expect(JSON.parse(bytes)).toMatchObject({ accountId: web.id, premiumStatus: 'active', renews: true, issuedAt: world.clock.now });
    expect((await world.browser().get('/api/entitlement')).status).toBe(401);
  });
});

describe('curriculum', () => {
  it('saves, loads and refuses an outdated save', async () => {
    const { customer, browser } = await setup();
    const a = await customer({ paid: true });
    const b = browser();
    await b.post('/api/auth/login', { passkey: a.passkey });
    expect((await a.get('/api/curriculum')).body).toEqual({ version: 0, updatedAt: null, data: null });
    expect((await a.put('/api/curriculum', { baseVersion: 0, data: data(video('a')) })).body.version).toBe(1);
    const late = await b.put('/api/curriculum', { baseVersion: 0, data: data(video('b')) });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ version: 1, data: data(video('a')) });
    expect((await b.get('/api/curriculum')).body.data).toEqual(data(video('a')));
  });

  const nest = (depth) => (depth === 1 ? video('deep') : { type: 'folder', id: `f${depth}`, title: 'f', children: [nest(depth - 1)] });
  it.each([
    ['own file', data({ ...video('a'), youtubeId: undefined, src: '/media/a.mp4' }), 422],
    ['direct URL', data({ ...video('a'), youtubeId: undefined, src: 'https://example.com/a.mp4' }), 422],
    ['file beside a YouTube ID', data(video('a', { src: '/media/a.mp4' })), 422],
    ['bad YouTube ID', data(video('a', { youtubeId: 'nope' })), 400],
    ['unknown field', data(video('a', { extra: 1 })), 400],
    ['settings with the PIN', { ...data(), settings: { pin: '1234' } }, 400],
    ['long title', data(video('a', { title: 'x'.repeat(201) })), 400],
    ['long notes', data(video('a', { description: 'x'.repeat(2001) })), 400],
    ['too deep', data(nest(9)), 400],
    ['too many', data(...Array.from({ length: 2001 }, (_, i) => video(`v${i}`))), 400],
    ['repeated id', data(video('a'), video('a')), 400],
    ['over 512 KB', data(...Array.from({ length: 300 }, (_, i) => video(`v${i}`, { description: 'x'.repeat(1900) }))), 413],
    ['just over 512 KB', { ...data(), pad: 'x'.repeat(512 * 1024) }, 413],
    ['not a curriculum', 'hello', 400],
  ])('rejects %s', async (_name, payload, expected) => {
    const { customer } = await setup();
    const a = await customer({ paid: true });
    expect((await a.put('/api/curriculum', { baseVersion: 0, data: payload })).status).toBe(expected);
    expect((await a.get('/api/curriculum')).body.version).toBe(0);
  });

  it('accepts 8 levels and 2,000 items', async () => {
    const { customer } = await setup();
    const a = await customer({ paid: true });
    expect((await a.put('/api/curriculum', { baseVersion: 0, data: data(nest(8)) })).status).toBe(200);
    const many = data(...Array.from({ length: 2000 }, (_, i) => video(`v${i}`)));
    expect((await a.put('/api/curriculum', { baseVersion: 1, data: many })).status).toBe(200);
  });
});

describe('owner', () => {
  const passkey = newPasskey();
  const ownerTokenHash = hmac(pepper, normalisePasskey(passkey));

  it('syncs without paying, may use files, and customers may not', async () => {
    const { browser, customer } = await setup({ ownerTokenHash });
    const owner = browser();
    expect((await owner.post('/api/auth/login', { passkey })).body).toMatchObject({ role: 'owner', premium_status: 'active' });
    const withFile = data({ type: 'video', id: 'a', title: 'a', src: '/media/a.mp4', completed: false });
    expect((await owner.put('/api/curriculum', { baseVersion: 0, data: withFile })).status).toBe(200);
    expect((await owner.get('/api/media')).body).toHaveLength(1);
    expect((await owner.get('/media/a.mp4', { Range: 'bytes=0-3' })).status).toBe(206);
    expect((await owner.post('/api/auth/rotate')).status).toBe(409);

    const c = await customer({ paid: true });
    expect((await c.get('/api/media')).status).toBe(403);
    expect((await c.get('/media/a.mp4')).status).toBe(403);
    expect((await browser().get('/media/a.mp4')).status).toBe(401);
  });

  it('changing or removing the hash locks the old passkey out but keeps the data', async () => {
    const db = openDb(':memory:');
    const first = await setup({ db, ownerTokenHash });
    const owner = first.browser();
    await owner.post('/api/auth/login', { passkey });
    await owner.put('/api/curriculum', { baseVersion: 0, data: data(video('a')) });

    const off = (await setup({ db })).browser();
    off.jar.cookie = owner.jar.cookie;
    expect((await off.get('/api/curriculum')).status).toBe(401);
    expect((await off.post('/api/auth/login', { passkey })).status).toBe(401);

    const next = newPasskey();
    const again = (await setup({ db, ownerTokenHash: hmac(pepper, normalisePasskey(next)) })).browser();
    await again.post('/api/auth/login', { passkey: next });
    expect((await again.get('/api/curriculum')).body.version).toBe(1);
  });
});

describe('free mode', () => {
  it('without a database has no accounts and open files', async () => {
    const { browser } = await setup({ db: null });
    const b = browser();
    expect((await b.get('/api/account')).body.enabled).toBe(false);
    expect((await b.post('/api/auth/create-passkey')).status).toBe(404);
    expect((await b.get('/api/media')).body).toHaveLength(1);
  });
  it('files stay open to visitors when there is no owner', async () => {
    const { browser } = await setup();
    expect((await browser().get('/media/a.mp4')).status).toBe(200);
  });
});

describe('security', () => {
  it('limits attempts per address', async () => {
    const { browser, clock } = await setup();
    const b = browser();
    for (let i = 0; i < 10; i++) expect((await b.post('/api/auth/login', { passkey: newPasskey() })).status).toBe(401);
    const blocked = await b.post('/api/auth/create-passkey');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await browser().post('/api/auth/login', { passkey: newPasskey() })).status).toBe(401);
    clock.now += HOUR / 4;
    expect((await b.post('/api/auth/create-passkey')).status).toBe(201);
  });

  it('limits attempts per passkey across addresses, and orders per account', async () => {
    const { browser, customer } = await setup();
    const passkey = newPasskey();
    for (let i = 0; i < 10; i++) expect((await browser().post('/api/auth/login', { passkey })).status).toBe(401);
    expect((await browser().post('/api/auth/login', { passkey })).status).toBe(429);
    const a = await customer();
    for (let i = 0; i < 20; i++) expect((await a.post('/api/billing/create-subscription')).status).toBe(200);
    expect((await a.post('/api/billing/create-subscription')).status).toBe(429);
  });

  it('counts an IPv6 /64 as one address', () => {
    expect(ipKey('2001:db8:1:2:3:4:5:6')).toBe(ipKey('2001:db8:1:2::9'));
    expect(ipKey('::ffff:1.2.3.4')).toBe('1.2.3.4');
    const limit = createLimiter(1, 1000, () => 0);
    expect([limit('a'), limit('a'), limit('b')]).toEqual([0, 1, 0]);
  });

  it('refuses form posts, plain HTTP and broken JSON', async () => {
    const { customer, browser } = await setup();
    const a = await customer();
    expect((await a.post('/api/auth/logout', 'x=1', { 'Content-Type': 'application/x-www-form-urlencoded' })).status).toBe(415);
    expect((await a.post('/api/auth/logout', '{}', { 'Content-Type': 'text/plain' })).status).toBe(415);
    expect((await a.get('/api/curriculum')).status).toBe(402);
    expect((await browser().post('/api/auth/create-passkey', {}, { 'X-Forwarded-Proto': 'http' })).status).toBe(400);
    expect((await browser().post('/api/auth/login', '{"passkey":')).status).toBe(400);
  });

  it('sets the security headers', async () => {
    const { browser } = await setup();
    const { headers } = await browser().get('/api/account');
    expect(headers.get('strict-transport-security')).toBeTruthy();
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('APP_PASSWORD covers everything except the signed webhook', async () => {
    const { browser, hook } = await setup({ appPassword: 'pw' });
    expect((await browser().get('/api/account')).status).toBe(401);
    expect((await hook(captured('order_x'))).status).toBe(200);
    expect((await hook(captured('order_x'), { signature: 'bad' })).status).toBe(401);
  });

  it('logs no passkeys, cookies or signatures', async () => {
    const { customer, hook, logs, browser } = await setup();
    const a = await customer({ paid: true });
    const signature = hmac(billing.keySecret, `pay_1|${a.sub}`);
    await a.post('/api/billing/verify', { razorpay_subscription_id: a.sub, razorpay_payment_id: 'pay_1', razorpay_signature: signature });
    await hook(captured('order_1'), { signature: 'deadbeef'.repeat(8) });
    await browser().post('/api/auth/login', `{"passkey":"${a.passkey}"`);
    await a.post('/api/auth/login', { passkey: a.passkey });
    const text = logs.join('\n');
    expect(text).toContain('POST /api/auth/login 200');
    for (const secret of [a.passkey, a.passkey.slice(0, 9), a.jar.cookie.split('=')[1], signature, 'deadbeef', 'key-secret', 'hook-secret', pepper]) {
      expect(text).not.toContain(secret);
    }
  });

  it('refuses a half-finished setup', () => {
    expect(() => readConfig({ SERVER_PEPPER: 'short' })).toThrow(/32/);
    expect(() => readConfig({ SERVER_PEPPER: pepper, RAZORPAY_KEY_ID: 'x' })).toThrow(/RAZORPAY_KEY_SECRET/);
    expect(() => readConfig({ OWNER_TOKEN_HASH: 'a'.repeat(64) })).toThrow(/SERVER_PEPPER/);
    expect(readConfig({}).billing).toBeNull();
  });
});

describe('TRUST_PROXY', () => {
  const trusts = (env, address) => {
    const { trustProxy, mediaDir } = readConfig(env);
    return createApp({ mediaDir: path.join(tmpdir(), 'lr-proxy'), distDir: mediaDir, trustProxy }).get('trust proxy fn')(address, 0);
  };

  it('believes only this machine by default, and Docker networks when told to', () => {
    expect(trusts({}, '127.0.0.1')).toBe(true);
    expect(trusts({}, '172.18.0.2')).toBe(false);
    expect(trusts({ TRUST_PROXY: 'loopback, uniquelocal' }, '172.18.0.2')).toBe(true);
    expect(trusts({ TRUST_PROXY: 'loopback, uniquelocal' }, '203.0.113.9')).toBe(false);
  });
});

describe('video shape', () => {
  // A JPEG cut down to its start marker, one other segment and the frame header.
  const jpeg = (width, height) =>
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 2, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 0, 0]);

  it('reads width over height from the first frame', async () => {
    expect(jpegAspect(jpeg(268, 480))).toBeCloseTo(268 / 480);
    expect(await frameAspect('abcdefghijk', async () => new Response(jpeg(320, 240)))).toBeCloseTo(4 / 3);
  });

  it('says nothing when there is no frame', async () => {
    expect(await frameAspect('abcdefghijk', async () => new Response('', { status: 404 }))).toBeNull();
    expect(jpegAspect(Buffer.from('not a picture at all'))).toBeNull();
  });
});
