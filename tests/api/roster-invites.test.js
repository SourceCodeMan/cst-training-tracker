'use strict';
// A leader can't put someone who already has an account on their roster until that person accepts.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, signup, loginAdmin } = require('../helpers');

let s, admin, lead, rival, solo, orgId, rivalId, soloId;
const me = async () => (await solo.get('/api/auth/me')).json.user;
const mine = async () => (await solo.get('/api/roster-invites')).json.invites;
const add = (c, org, email = 'solo@example.com') => c.post(`/api/orgs/${org}/people`, { name: 'Whoever', email });
before(async () => {
  s = await startServer();
  admin = await loginAdmin(s.base);
  lead = await signup(s.base, 'Lea Leader', 'lea@example.com', { role: 'leader', org_name: 'First Org' });
  rival = await signup(s.base, 'Ray Rival', 'ray@example.com', { role: 'leader', org_name: 'Second Org' });
  orgId = (await lead.get('/api/orgs')).json.orgs[0].id; rivalId = (await rival.get('/api/orgs')).json.orgs[0].id;
  solo = await signup(s.base, 'Sol Solo', 'solo@example.com'); soloId = (await me()).person.id;
});
after(() => s.close());

test('the leader sees nothing about the person until they accept, and only they can accept', async () => {
  const r = await add(lead, orgId);
  assert.equal(r.status, 201); assert.deepEqual(r.json, { invited: true }, 'no name or id comes back');
  await add(lead, orgId);
  const inv = await mine();
  assert.equal(inv.length, 1, 'inviting twice makes one invitation'); assert.equal(inv[0].org_name, 'First Org');
  assert.equal((await me()).person.org, null);
  assert.equal((await lead.get(`/api/people/${soloId}`)).status, 403);
  assert.equal((await lead.patch(`/api/people/${soloId}`, { cwp_exp: '2030-01-01' })).status, 403);
  const org = (await lead.get(`/api/orgs/${orgId}`)).json;
  assert.deepEqual(org.invites.map((i) => i.email), ['solo@example.com']); assert.equal(org.roster.length, 1);
  for (const c of [lead, rival, admin]) assert.equal((await c.post(`/api/roster-invites/${inv[0].id}/accept`)).status, 404);
  assert.equal((await rival.del(`/api/orgs/${rivalId}/invites/${inv[0].id}`)).status, 200);
  assert.equal((await rival.del(`/api/orgs/${orgId}/invites/${inv[0].id}`)).status, 403);
  assert.equal((await mine()).length, 1, 'another leader cannot cancel it');
});

test('decline, cancel, then accept; a second organization has to wait until they leave', async () => {
  assert.equal((await solo.post(`/api/roster-invites/${(await mine())[0].id}/decline`)).status, 200);
  assert.equal((await me()).person.org, null);
  await add(lead, orgId);
  const old = (await mine())[0].id;
  assert.equal((await lead.del(`/api/orgs/${orgId}/invites/${old}`)).status, 200);
  assert.equal((await solo.post(`/api/roster-invites/${old}/accept`)).status, 404);
  await add(lead, orgId); await add(rival, rivalId);
  const [a, b] = await mine();
  assert.equal((await solo.post(`/api/roster-invites/${a.id}/accept`)).status, 200);
  assert.equal((await me()).person.org.name, 'First Org');
  assert.equal((await lead.get(`/api/people/${soloId}`)).status, 200);
  assert.equal((await solo.post(`/api/roster-invites/${b.id}/accept`)).status, 400);
  const taken = await add(rival, rivalId);
  assert.equal(taken.status, 400); assert.ok(!taken.json.error.includes('Sol'), 'does not name them');
  assert.equal((await solo.patch(`/api/people/${soloId}`, { org_id: null })).status, 200);
  assert.equal((await solo.post(`/api/roster-invites/${b.id}/accept`)).status, 200);
  assert.equal((await me()).person.org.name, 'Second Org');
});

test('the join code settles a waiting invitation; the program admin adds directly', async () => {
  await solo.patch(`/api/people/${soloId}`, { org_id: null });
  await add(lead, orgId);
  assert.equal((await solo.post('/api/auth/join', { code: (await lead.get('/api/orgs')).json.orgs[0].join_code })).status, 200);
  assert.deepEqual(await mine(), []);
  await solo.patch(`/api/people/${soloId}`, { org_id: null });
  assert.equal((await add(admin, orgId)).json.linked, true);
  assert.equal((await me()).person.org.name, 'First Org');
});

test('new people are still added straight away; a record without an account cannot be claimed by email', async () => {
  assert.ok((await add(lead, orgId, 'brandnew@example.com')).json.claim_code);
  const id = (await admin.post('/api/admin/people', { name: 'No Account', email: 'noacct@example.com' })).json.id;
  assert.equal((await add(lead, orgId, 'noacct@example.com')).status, 400);
  assert.equal((await lead.get(`/api/people/${id}`)).status, 403);
});

test('an invitation to a full organization cannot be accepted', async () => {
  const full = await signup(s.base, 'Fay Full', 'fay@example.com', { role: 'leader', org_name: 'Full Org' });
  const id = (await full.get('/api/orgs')).json.orgs[0].id;
  await signup(s.base, 'Pat Pending', 'pat@example.com').then(async (pat) => {
    await add(full, id, 'pat@example.com');
    s.db.prepare("INSERT INTO billing_accounts (owner_type,owner_id,plan,status,seat_limit) VALUES ('org',?,'starter','active',1) ON CONFLICT (owner_type,owner_id) DO UPDATE SET seat_limit=1,status='active'").run(id);
    const [i] = (await pat.get('/api/roster-invites')).json.invites;
    assert.equal((await pat.post(`/api/roster-invites/${i.id}/accept`)).status, 400);
    assert.equal((await pat.get('/api/roster-invites')).json.invites.length, 1, 'still there to accept later');
  });
});
