'use strict';
// Stripe billing routes (test mode until prices are set). See src/stripe.js for the settings.
const express = require('express');
const { requireUser, isOrgAdmin } = require('../auth');
const { bad, forbidden, notFound, toId, str, audit } = require('../http');
const billing = require('../billing');
const { mapStatus } = require('../stripe');
const { tx } = require('../db');

/** POST /api/stripe/webhook: mounted before express.json, because the signature covers the raw bytes. */
function webhook(ctx) {
  const { db, stripe } = ctx;
  return [express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    if (!stripe.enabled) return res.status(404).json({ error: 'Billing is not switched on' });
    let event;
    try { event = stripe.verify(req.body.toString('utf8'), req.headers['stripe-signature']); } catch (e) { return res.status(400).json({ error: 'Bad signature: ' + e.message }); }
    const applied = tx(db, () => {
      const result = db.prepare('INSERT INTO stripe_events (id,type) VALUES (?,?) ON CONFLICT(id) DO NOTHING').run(event.id, event.type);
      if (!result.changes) return false;
      applyEvent(db, stripe, event);
      return true;
    });
    res.json(applied ? { received: true } : { received: true, duplicate: true });
  }];
}

function orgFor(db, obj) {
  const fromRef = /^org:(\d+)$/.exec(obj.client_reference_id || '');
  const id = Number((obj.metadata && obj.metadata.org_id) || (fromRef && fromRef[1]) || 0);
  if (id) return id;
  const byCustomer = obj.customer && db.prepare("SELECT owner_id FROM billing_accounts WHERE owner_type='org' AND provider_customer_id=?").get(obj.customer);
  return byCustomer ? byCustomer.owner_id : null;
}

function applyEvent(db, stripe, event) {
  const o = event.data && event.data.object; if (!o) return;
  const orgId = orgFor(db, o); if (!orgId || !db.prepare('SELECT 1 FROM orgs WHERE id=?').get(orgId)) return;
  billing.getAccount(db, 'org', orgId);
  const set = (fields) => {
    const keys = Object.keys(fields);
    db.prepare(`UPDATE billing_accounts SET ${keys.map((k) => k + '=?').join(',')} WHERE owner_type='org' AND owner_id=?`).run(...keys.map((k) => fields[k]), orgId);
  };
  if (event.type === 'checkout.session.completed') {
    const tier = (o.metadata && o.metadata.tier) || null;
    set({ provider: 'stripe', provider_customer_id: o.customer || null, status: 'active', ...(tier && stripe.planForTier(tier) ? { plan: stripe.planForTier(tier), seat_limit: null } : {}) });
  } else if (/^customer\.subscription\.(created|updated|deleted)$/.test(event.type)) {
    const priceId = o.items && o.items.data && o.items.data[0] && o.items.data[0].price && o.items.data[0].price.id;
    const tier = stripe.tierForPrice(priceId) || (o.metadata && o.metadata.tier);
    const end = o.current_period_end || (o.items && o.items.data && o.items.data[0] && o.items.data[0].current_period_end);
    set({ provider: 'stripe', provider_customer_id: o.customer || null,
      status: event.type.endsWith('deleted') ? 'canceled' : mapStatus(o.status),
      ...(tier && stripe.planForTier(tier) ? { plan: stripe.planForTier(tier), seat_limit: null } : {}),
      ...(end ? { current_period_end: new Date(end * 1000).toISOString().slice(0, 19).replace('T', ' ') } : {}) });
  } else if (event.type === 'invoice.payment_failed') {
    set({ status: 'past_due' });
  } else if (event.type === 'invoice.paid') {
    set({ status: 'active' });
  }
}

/** Church leaders: start Checkout, open the billing portal. */
function routes(ctx) {
  const { db, stripe } = ctx;
  const r = express.Router();
  const base = (req) => `${req.protocol}://${req.get('host')}`;
  const mustLead = (req, id) => { if (!isOrgAdmin(req.user, id)) throw forbidden('You are not an admin of this organization'); };

  r.get('/billing/config', (_req, res) => res.json({ enabled: stripe.enabled, test_mode: stripe.enabled && !stripe.live, tiers: stripe.tiers }));

  r.post('/orgs/:id/billing/checkout', requireUser, async (req, res, next) => {
    try {
      const id = toId(req.params.id); mustLead(req, id);
      if (!stripe.enabled) throw bad('Billing is not switched on yet. Everything is free for now.');
      const org = db.prepare('SELECT * FROM orgs WHERE id=?').get(id); if (!org) throw notFound('Organization not found');
      const tier = str(req.body.tier, 20); if (!stripe.tiers.includes(tier)) throw bad('Pick a plan');
      const acct = billing.getAccount(db, 'org', id);
      const s = await stripe.checkout({ orgId: id, tier, customerId: acct.provider_customer_id, email: req.user.email,
        successUrl: `${base(req)}/#/church/${id}/settings`, cancelUrl: `${base(req)}/#/church/${id}/settings` });
      audit(db, req.user, 'billing.checkout', `${id} ${tier}`);
      res.json({ url: s.url });
    } catch (e) { next(e); }
  });

  r.post('/orgs/:id/billing/portal', requireUser, async (req, res, next) => {
    try {
      const id = toId(req.params.id); mustLead(req, id);
      if (!stripe.enabled) throw bad('Billing is not switched on yet');
      const acct = billing.getAccount(db, 'org', id);
      if (!acct.provider_customer_id) throw bad('This organization has no billing account yet. Choose a plan first.');
      const s = await stripe.portal({ customerId: acct.provider_customer_id, returnUrl: `${base(req)}/#/church/${id}/settings` });
      res.json({ url: s.url });
    } catch (e) { next(e); }
  });
  return r;
}

module.exports = { webhook, routes, applyEvent };
