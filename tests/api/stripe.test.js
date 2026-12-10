'use strict';
// Stripe billing with a fake Stripe: no network, no real keys, nothing charged.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../../src/db');
const { createApp } = require('../../src/app');
const { ensureAdmin } = require('../../src/bootstrap');
const { makeStripe, signPayload, flatten } = require('../../src/stripe');
const { client, loginAdmin, signup } = require('../helpers');

const SECRET = 'whsec_test_fake';
const calls = [];
const fakeFetch = async (url, init) => {
  calls.push({ url, body: new URLSearchParams(init.body || ''), auth: init.headers.Authorization });
  if (url.endsWith('/checkout/sessions')) return { ok: true, json: async () => ({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }) };
  if (url.endsWith('/billing_portal/sessions')) return { ok: true, json: async () => ({ url: 'https://billing.stripe.com/p/session/test_1' }) };
  return { ok: false, json: async () => ({ error: { message: 'unexpected' } }) };
};
const stripe = makeStripe({ secretKey: 'sk_test_fake', webhookSecret: SECRET, prices: { starter: 'price_s', team: 'price_t', program: 'price_p' } }, fakeFetch);

let s, admin, leader, orgId;
before(async () => {
  const db = openDb(':memory:'); ensureAdmin(db, 'admin@example.com', 'admin-password-1');
  const app = createApp({ db, stripe });
  const server = await new Promise((res) => { const x = app.listen(0, '127.0.0.1', () => res(x)); });
  s = { db, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
  admin = await loginAdmin(s.base);
  orgId = (await admin.post('/api/admin/orgs', { name: 'Grace' })).json.id;
  leader = await signup(s.base, 'Lee Leader', 'lee@example.com');
  await admin.post(`/api/admin/users/${(await admin.get('/api/admin/users')).json.users.find((u) => u.email === 'lee@example.com').id}/org-admin`, { org_id: orgId });
});
after(() => s.close());

const hook = (event, sig) => {
  const raw = JSON.stringify(event);
  return fetch(s.base + '/api/stripe/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig ?? signPayload(raw, SECRET) }, body: raw });
};
const acct = () => s.db.prepare("SELECT * FROM billing_accounts WHERE owner_type='org' AND owner_id=?").get(orgId);

test('a live key is refused unless live mode is explicitly allowed', () => {
  assert.equal(makeStripe({ secretKey: 'sk_live_x', prices: {} }).enabled, false);
  assert.equal(makeStripe({ secretKey: 'sk_live_x', webhookSecret: SECRET, prices: { team: 'price_t' }, allowLive: true }).enabled, true);
  assert.equal(makeStripe({ secretKey: '', prices: {} }).enabled, false);
});

test('form encoding matches what Stripe expects', () => {
  assert.deepEqual(flatten({ a: 1, line_items: [{ price: 'p', quantity: 1 }], metadata: { org_id: '3' }, skip: undefined }),
    [['a', '1'], ['line_items[0][price]', 'p'], ['line_items[0][quantity]', '1'], ['metadata[org_id]', '3']]);
});

test('config tells the page billing is on, in test mode', async () => {
  const c = (await leader.get('/api/billing/config')).json;
  assert.deepEqual(c, { enabled: true, test_mode: true, tiers: ['starter', 'team', 'program'] });
});

test('a church leader starts Checkout for their church; others cannot', async () => {
  const r = await leader.post(`/api/orgs/${orgId}/billing/checkout`, { tier: 'team' });
  assert.equal(r.status, 200);
  assert.match(r.json.url, /^https:\/\/checkout\.stripe\.com\//);
  const sent = calls.at(-1);
  assert.equal(sent.auth, 'Bearer sk_test_fake');
  assert.equal(sent.body.get('mode'), 'subscription');
  assert.equal(sent.body.get('line_items[0][price]'), 'price_t');
  assert.equal(sent.body.get('client_reference_id'), `org:${orgId}`);
  assert.equal(sent.body.get('customer_email'), 'lee@example.com');
  assert.equal((await leader.post(`/api/orgs/${orgId}/billing/checkout`, { tier: 'gold' })).status, 400);
  const stranger = await signup(s.base, 'Stranger', 'x@example.com');
  assert.equal((await stranger.post(`/api/orgs/${orgId}/billing/checkout`, { tier: 'team' })).status, 403);
  assert.equal((await client(s.base).post(`/api/orgs/${orgId}/billing/checkout`, { tier: 'team' })).status, 401);
});

test('webhook: a bad or missing signature is rejected and changes nothing', async () => {
  const ev = { id: 'evt_bad', type: 'checkout.session.completed', data: { object: { client_reference_id: `org:${orgId}`, customer: 'cus_evil', metadata: { tier: 'program' } } } };
  assert.equal((await hook(ev, 't=1,v1=deadbeef')).status, 400);
  assert.equal((await hook(ev, '')).status, 400);
  assert.notEqual(acct()?.provider_customer_id, 'cus_evil');
});

test('webhook: completed checkout activates the plan; the same event twice is applied once', async () => {
  const ev = { id: 'evt_1', type: 'checkout.session.completed', data: { object: { client_reference_id: `org:${orgId}`, customer: 'cus_123', metadata: { org_id: String(orgId), tier: 'team' } } } };
  assert.equal((await hook(ev)).status, 200);
  assert.equal((await (await hook(ev)).json()).duplicate, true);
  const a = acct();
  assert.equal(a.provider, 'stripe'); assert.equal(a.provider_customer_id, 'cus_123'); assert.equal(a.plan, 'church'); assert.equal(a.status, 'active');
  const view = (await leader.get(`/api/orgs/${orgId}`)).json.org.billing;
  assert.equal(view.has_billing_account, true); assert.equal(view.seat_limit, 100);
});

test('webhook: subscription changes and cancellation follow through to the seat gate', async () => {
  await hook({ id: 'evt_2', type: 'customer.subscription.updated', data: { object: { customer: 'cus_123', status: 'active', current_period_end: 1893456000, items: { data: [{ price: { id: 'price_p' } }] } } } });
  assert.equal(acct().plan, 'unlimited'); assert.ok(acct().current_period_end.startsWith('2030'));
  await hook({ id: 'evt_3', type: 'invoice.payment_failed', data: { object: { customer: 'cus_123' } } });
  assert.equal(acct().status, 'past_due');
  assert.equal((await admin.post('/api/admin/people', { name: 'Blocked', org_id: orgId })).status, 402, 'lapsed church cannot add people');
  await hook({ id: 'evt_4', type: 'invoice.paid', data: { object: { customer: 'cus_123' } } });
  assert.equal(acct().status, 'active');
  await hook({ id: 'evt_5', type: 'customer.subscription.deleted', data: { object: { customer: 'cus_123', status: 'canceled', items: { data: [{ price: { id: 'price_p' } }] } } } });
  assert.equal(acct().status, 'canceled');
});

test('manage billing opens the Stripe portal for the church\'s customer', async () => {
  const r = await leader.post(`/api/orgs/${orgId}/billing/portal`);
  assert.equal(r.status, 200);
  assert.match(r.json.url, /^https:\/\/billing\.stripe\.com\//);
  assert.equal(calls.at(-1).body.get('customer'), 'cus_123');
});

test('with no Stripe key, billing stays off and says so', async () => {
  const db = openDb(':memory:'); ensureAdmin(db, 'admin@example.com', 'admin-password-1');
  const app = createApp({ db, stripe: makeStripe({ secretKey: '', prices: {} }) });
  const server = await new Promise((res) => { const x = app.listen(0, '127.0.0.1', () => res(x)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const a = await loginAdmin(base);
  const oid = (await a.post('/api/admin/orgs', { name: 'Off' })).json.id;
  assert.deepEqual((await a.get('/api/billing/config')).json, { enabled: false, test_mode: false, tiers: [] });
  assert.equal((await a.post(`/api/orgs/${oid}/billing/checkout`, { tier: 'team' })).status, 400);
  assert.equal((await fetch(base + '/api/stripe/webhook', { method: 'POST', body: '{}' })).status, 404);
  await new Promise((r) => server.close(r));
});

test('incomplete or ambiguous Stripe settings leave checkout disabled', () => {
  const ready = { secretKey: 'rk_test_fake', webhookSecret: SECRET, prices: { team: 'price_t' } };
  assert.deepEqual(makeStripe(ready, fakeFetch).tiers, ['team']);
  for (const patch of [{ webhookSecret: '' }, { prices: {} },
    { prices: { team: 'not-a-price' } }, { prices: { starter: 'price_t', team: 'price_t' } },
    { secretKey: 'pk_test_not_server_side' }]) {
    const payment = makeStripe({ ...ready, ...patch }, fakeFetch);
    assert.equal(payment.enabled, false);
    assert.deepEqual(payment.tiers, []);
  }
});

test('a temporary billing update failure can be retried and applies only once', async () => {
  const retryOrgId = (await admin.post('/api/admin/orgs', { name: 'Retry Fixture' })).json.id;
  const event = { id: 'evt_retry_fixture', type: 'checkout.session.completed', data: { object: {
    client_reference_id: 'org:' + retryOrgId, customer: 'cus_retry_fixture', metadata: { tier: 'team' },
  } } };
  s.db.exec("CREATE TEMP TRIGGER billing_retry_fixture BEFORE UPDATE ON billing_accounts WHEN NEW.provider_customer_id='cus_retry_fixture' BEGIN SELECT RAISE(ABORT, 'Synthetic write failure'); END");
  try {
    assert.equal((await hook(event)).status, 500);
    assert.equal(s.db.prepare('SELECT id FROM stripe_events WHERE id=?').get(event.id), undefined);
  } finally {
    s.db.exec('DROP TRIGGER billing_retry_fixture');
  }
  const response = await hook(event);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true });
  const applied = s.db.prepare("SELECT status,plan FROM billing_accounts WHERE owner_type='org' AND owner_id=?").get(retryOrgId);
  assert.equal(applied.status, 'active');
  assert.equal(applied.plan, 'church');
  assert.equal((await (await hook(event)).json()).duplicate, true);
});
