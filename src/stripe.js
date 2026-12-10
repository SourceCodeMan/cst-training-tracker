'use strict';
// Stripe billing, TEST MODE ONLY until the owner decides prices.
//
// Off unless STRIPE_SECRET_KEY is set. A live key (sk_live_...) is refused unless STRIPE_ALLOW_LIVE=1,
// so nobody can be charged by accident. Talks to Stripe's REST API with fetch (no SDK), so tests can
// hand in a fake fetch and never touch the network.
//
// Settings (environment variables):
//   STRIPE_SECRET_KEY        sk_test_...  (Developers > API keys, with "Test mode" on)
//   STRIPE_WEBHOOK_SECRET    whsec_...    (Developers > Webhooks > your endpoint > Signing secret)
//   STRIPE_PRICE_STARTER     price_...    recurring price for Starter (up to 25 people)
//   STRIPE_PRICE_TEAM        price_...    recurring price for Team (up to 100)
//   STRIPE_PRICE_PROGRAM     price_...    recurring price for Program (unlimited)
//   STRIPE_ALLOW_LIVE=1      only when going live for real
//
// Flow: a church leader picks a plan -> Stripe Checkout (hosted page) -> Stripe calls our webhook ->
// billing_accounts gets plan/status/customer -> canAddPeople() enforces it. "Manage billing" opens
// Stripe's hosted customer portal (change card, cancel).
const crypto = require('node:crypto');

// Our plan keys (billing.PLANS) for each public tier.
const TIERS = { starter: 'free', team: 'church', program: 'unlimited' };

function configFromEnv(env = process.env) {
  return {
    secretKey: env.STRIPE_SECRET_KEY || '',
    webhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
    prices: { starter: env.STRIPE_PRICE_STARTER || '', team: env.STRIPE_PRICE_TEAM || '', program: env.STRIPE_PRICE_PROGRAM || '' },
    allowLive: env.STRIPE_ALLOW_LIVE === '1',
  };
}

function makeStripe(cfg = configFromEnv(), fetchImpl = globalThis.fetch) {
  const key = cfg.secretKey || '';
  const live = key.startsWith('sk_live_') || key.startsWith('rk_live_');
  const prices = cfg.prices || {};
  const tiers = Object.keys(TIERS).filter((t) => /^price_\S+$/.test(prices[t] || ''));
  const test = key.startsWith('sk_test_') || key.startsWith('rk_test_');
  const problem = !key ? 'Stripe is not set up (no STRIPE_SECRET_KEY).'
    : !live && !test ? 'Stripe requires a server-side test or live API key.'
    : live && !cfg.allowLive ? 'A live Stripe key was given but live mode is not allowed. Use a test key.'
    : !/^whsec_\S+$/.test(cfg.webhookSecret || '') ? 'Stripe requires a webhook signing secret.'
    : !tiers.length ? 'Stripe requires at least one recurring price ID.'
    : new Set(tiers.map((t) => prices[t])).size !== tiers.length ? 'Stripe plan price IDs must be distinct.'
    : null;
  const enabled = !problem;
  const tierForPrice = (priceId) => tiers.find((t) => prices[t] === priceId) || null;

  /** POST/GET to Stripe with form encoding (what Stripe's API takes). */
  async function call(method, path, params) {
    if (!enabled) throw new Error(problem);
    const body = params ? new URLSearchParams(flatten(params)).toString() : undefined;
    const res = await fetchImpl('https://api.stripe.com/v1' + path, {
      method, body,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/x-www-form-urlencoded', 'Stripe-Version': '2024-06-20' },
    });
    const data = await res.json();
    if (!res.ok) { const e = new Error((data.error && data.error.message) || 'Stripe request failed'); e.stripe = data.error; throw e; }
    return data;
  }

  return {
    enabled, live, problem, tiers: enabled ? tiers : [],
    tierForPrice, planForTier: (t) => TIERS[t] || null,
    /** Hosted Checkout for a church's subscription. Returns { id, url }. */
    checkout({ orgId, tier, customerId, email, successUrl, cancelUrl }) {
      const price = tiers.includes(tier) && prices[tier]; if (!price) throw new Error('No Stripe price set for ' + tier);
      return call('POST', '/checkout/sessions', {
        mode: 'subscription', success_url: successUrl, cancel_url: cancelUrl,
        client_reference_id: `org:${orgId}`, line_items: [{ price, quantity: 1 }],
        ...(customerId ? { customer: customerId } : { customer_email: email || undefined }),
        metadata: { org_id: String(orgId), tier }, subscription_data: { metadata: { org_id: String(orgId), tier } },
      });
    },
    /** Stripe's hosted billing portal (card, invoices, cancel). Returns { url }. */
    portal({ customerId, returnUrl }) { return call('POST', '/billing_portal/sessions', { customer: customerId, return_url: returnUrl }); },
    /** Check a webhook's Stripe-Signature header. Returns the parsed event or throws. */
    verify(rawBody, header, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) {
      if (!cfg.webhookSecret) throw new Error('No STRIPE_WEBHOOK_SECRET set');
      return verifySignature(rawBody, header, cfg.webhookSecret, toleranceSec, nowSec);
    },
  };
}

function verifySignature(rawBody, header, secret, toleranceSec, nowSec) {
  const parts = Object.fromEntries(String(header || '').split(',').map((kv) => kv.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
  const sigs = String(header || '').split(',').filter((kv) => kv.trim().startsWith('v1=')).map((kv) => kv.trim().slice(3));
  const t = Number(parts.t);
  if (!t || !sigs.length) throw new Error('Bad signature header');
  if (Math.abs(nowSec - t) > toleranceSec) throw new Error('Signature too old');
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const ok = sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  if (!ok) throw new Error('Signature does not match');
  return JSON.parse(rawBody);
}

/** Make a valid header, for tests and the local test-mode simulator. */
function signPayload(rawBody, secret, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')}`;
}

/** {a:{b:1}, c:[{d:2}]} -> [['a[b]','1'],['c[0][d]','2']] (Stripe's form style). */
function flatten(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') flatten(v, key, out); else out.push([key, String(v)]);
  }
  return out;
}

/** Map a Stripe subscription status to ours. */
const mapStatus = (s) => ({ active: 'active', trialing: 'trialing', past_due: 'past_due', unpaid: 'past_due', incomplete: 'past_due', incomplete_expired: 'canceled', canceled: 'canceled', paused: 'past_due' }[s] || 'past_due');

module.exports = { makeStripe, configFromEnv, signPayload, verifySignature, flatten, mapStatus, TIERS };
