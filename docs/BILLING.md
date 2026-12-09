# Billing: decisions still open, and how the code is ready for them

Nothing is charged today. Churches start on a `trial` account with no limit. The Admin > Billing screen already lets you set a plan, status (`trialing`, `active`, `past_due`, `canceled`) and a seat limit per church, and the app enforces them (402 with a friendly message; sign-ups past the limit still get an account, just without joining the church).

## Options
| Model | Pros | Cons | Fit with the code |
|---|---|---|---|
| Per church (flat tiers by roster size) | Simple invoices; the church pays, participants pay nothing | Someone has to chase churches | `billing_accounts(owner_type='org')`, `seat_limit` is the tier cap. Works today |
| Per participant (seat) | Scales with usage | Participants or churches need a card each | Count = `billing.seatUsage()`; same table |
| Per person (individuals pay) | No church admin needed | Friction for a ministry tool | `billing_accounts(owner_type='user')` is in the schema; no enforcement yet |

Recommendation to discuss: **per church with tiers** (e.g. up to 25 / 100 / unlimited), with the program admin able to comp a church. It matches how these programs are run (the church sponsors the team) and needs the least new UI.

## To switch on later
1. Pick a provider (Stripe is the usual). Store `provider_customer_id`, `current_period_end` on `billing_accounts`.
2. Add a webhook endpoint that maps provider events to `status` (`active` / `past_due` / `canceled`). `canAddPeople()` already blocks adds when `past_due` or `canceled`.
3. Add a "Manage billing" button on the church Settings tab (provider's hosted portal).
4. Decide the read-only policy for lapsed churches (today: existing data stays visible; only adding people is blocked).
