# Billing

Public prices are not finalized. Checkout stays off without a server-side Stripe key, webhook signing secret, and at least one configured recurring price ID. Leave those unset on a deployed instance until the prices and rollout are approved. Local automated billing tests do not connect to Stripe.

## How it works
- An organization leader opens **My Organization > Organization settings > Plan** and picks Starter (up to 25), Team (up to 100) or Program (unlimited).
- That opens Stripe Checkout (Stripe's own page; we never see card numbers).
- Stripe calls `POST /api/stripe/webhook`. The app checks the signature, then sets the organization's plan and status (`active`, `past_due`, `canceled`) in `billing_accounts`. Each event is applied once even if Stripe repeats it.
- **Manage billing** opens Stripe's customer portal (change card, invoices, cancel).
- `canAddPeople()` enforces it: an organization that is `past_due` or `canceled`, or at its plan's limit, can't add people. Existing data stays visible.
- The program admin can still set any organization's plan by hand under **Admin > Billing** (e.g. to comp an organization).

## What to set up in Stripe (test mode first)
1. In the Stripe Dashboard, switch on **Test mode**.
2. **Products**: create three products with a recurring price each (Starter, Team, Program). Copy each price ID (`price_...`).
3. **Developers > API keys**: copy the secret key (`sk_test_...`).
4. **Developers > Webhooks > Add endpoint**: `https://YOUR-SITE/api/stripe/webhook`, events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Copy the signing secret (`whsec_...`).
5. **Settings > Billing > Customer portal**: turn it on.
6. Set these on the server and restart:

```
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_STARTER=price_...
STRIPE_PRICE_TEAM=price_...
STRIPE_PRICE_PROGRAM=price_...
```

Test with Stripe's test card 4242 4242 4242 4242. To try webhooks on your own computer, use the Stripe CLI: `stripe listen --forward-to localhost:3000/api/stripe/webhook`.

A live key (`sk_live_...`) is refused unless `STRIPE_ALLOW_LIVE=1` is also set, so nobody gets charged by accident.

## Still to decide
- The real prices and tier sizes (the public Pricing page shows $0 until `PRICES_FINAL` is set in `public/js/views/marketing.js`).
- Whether a lapsed organization becomes read-only (today only adding people is blocked).
