'use strict';
// Billing seam. Nothing is charged in v1, but every "add a person" path goes through
// canAddPeople() so a paid plan / seat cap can be enforced in ONE place later.
// Pricing model is deliberately undecided (per church vs per participant); the schema
// supports both (billing_accounts.owner_type = 'org' | 'user'). See docs/BILLING.md.

const PLANS = {
  trial: { label: 'Free trial', seatLimit: null },
  free: { label: 'Free', seatLimit: 25 },
  church: { label: 'Church', seatLimit: 100 },
  unlimited: { label: 'Unlimited', seatLimit: null },
};

function getAccount(db, ownerType, ownerId) {
  let a = db.prepare('SELECT * FROM billing_accounts WHERE owner_type=? AND owner_id=?').get(ownerType, ownerId);
  if (!a) {
    db.prepare('INSERT INTO billing_accounts (owner_type,owner_id) VALUES (?,?)').run(ownerType, ownerId);
    a = db.prepare('SELECT * FROM billing_accounts WHERE owner_type=? AND owner_id=?').get(ownerType, ownerId);
  }
  return a;
}

function seatUsage(db, orgId) {
  return db.prepare('SELECT COUNT(*) c FROM people WHERE org_id=? AND active=1').get(orgId).c;
}

/** Can this church take `n` more people? Never blocks while status is trialing/active with no cap. */
function canAddPeople(db, orgId, n = 1) {
  if (orgId == null) return { ok: true };
  const acct = getAccount(db, 'org', orgId);
  if (['canceled', 'past_due'].includes(acct.status)) {
    return { ok: false, reason: 'This organization’s subscription is not active. Contact the program admin.' };
  }
  const limit = acct.seat_limit ?? PLANS[acct.plan]?.seatLimit ?? null;
  if (limit != null && seatUsage(db, orgId) + n > limit) {
    return { ok: false, reason: `This organization has reached its plan limit of ${limit} people.` };
  }
  return { ok: true };
}

module.exports = { PLANS, getAccount, seatUsage, canAddPeople };
