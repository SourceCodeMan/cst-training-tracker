'use strict';
// An instructor invites organizations and individuals; nothing is shared until they accept.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, signup, loginAdmin } = require('../helpers');

let s, admin, inst, lead, mem, solo, sid, orgId, memId;
before(async () => {
  s = await startServer();
  admin = await loginAdmin(s.base);
  lead = await signup(s.base, 'Lea Leader', 'lea@example.com', { role: 'leader', org_name: 'Invited Org' });
  const org = (await lead.get('/api/orgs')).json.orgs[0]; orgId = org.id;
  mem = await signup(s.base, 'Mem Ber', 'mem@example.com', { code: org.join_code });
  memId = (await mem.get('/api/auth/me')).json.user.person.id;
  solo = await signup(s.base, 'Sol Solo', 'solo@example.com');
  inst = await signup(s.base, 'Ina Instructor', 'ina@example.com', { role: 'instructor', business_name: 'Ina Range' });
  sid = (await inst.post('/api/sessions', { name: '2027 session' })).json.id;
});
after(() => s.close());

test('an invited organization shares nothing until its leader accepts', async () => {
  const r = await inst.post(`/api/sessions/${sid}/orgs`, { org_id: orgId });
  assert.equal(r.status, 201); assert.equal(r.json.invited, true);
  assert.equal((await inst.get(`/api/people/${memId}`)).status, 403);
  assert.equal((await inst.patch(`/api/people/${memId}`, { cwp_exp: '2030-01-01' })).status, 403);
  assert.deepEqual((await inst.get('/api/admin/people')).json.people, []);
  const view = (await inst.get(`/api/sessions/${sid}`)).json;
  assert.deepEqual([view.orgs, view.invites.map((i) => i.name)], [[], ['Invited Org']]);
  assert.deepEqual((await inst.get(`/api/sessions/${sid}/org-search?q=invited`)).json.orgs, [], 'not offered twice');

  const inv = (await lead.get('/api/invites')).json.invites;
  assert.equal(inv.length, 1); assert.equal(inv[0].instructor, 'Ina Range'); assert.equal(inv[0].org_id, orgId);
  for (const [who, c] of [['a member', mem], ['the instructor', inst], ['a stranger', solo], ['the program admin', admin]]) {
    assert.deepEqual((await c.get('/api/invites')).json.invites, [], who);
    assert.equal((await c.post(`/api/invites/${inv[0].id}/accept`)).status, 404, `${who} cannot accept`);
  }
  assert.equal((await lead.post(`/api/invites/${inv[0].id}/accept`)).status, 200);
  assert.equal((await inst.get(`/api/people/${memId}`)).status, 200);
  assert.deepEqual((await lead.get('/api/invites')).json.invites, []);
});

test('declining or cancelling keeps them out, and they can be invited again', async () => {
  await inst.post(`/api/sessions/${sid}/people`, { email: 'solo@example.com' });
  await inst.post(`/api/sessions/${sid}/people`, { email: 'solo@example.com' });
  let inv = (await solo.get('/api/invites')).json.invites;
  assert.equal(inv.length, 1, 'inviting twice makes one invitation');
  assert.equal((await solo.post(`/api/invites/${inv[0].id}/decline`)).status, 200);
  assert.deepEqual((await solo.get('/api/auth/me')).json.user.sessions, []);
  await inst.post(`/api/sessions/${sid}/people`, { email: 'solo@example.com' });
  inv = (await solo.get('/api/invites')).json.invites;
  assert.equal((await solo.del(`/api/sessions/${sid}/invites/${inv[0].id}`)).status, 403);
  assert.equal((await inst.del(`/api/sessions/${sid}/invites/${inv[0].id}`)).status, 200);
  assert.equal((await solo.post(`/api/invites/${inv[0].id}/accept`)).status, 404);
});

test('the session code joins straight away and settles a waiting invitation', async () => {
  await inst.post(`/api/sessions/${sid}/people`, { email: 'solo@example.com' });
  const code = (await inst.get(`/api/sessions/${sid}`)).json.session.code;
  assert.equal((await solo.post('/api/sessions/enroll', { code })).status, 201);
  assert.deepEqual((await solo.get('/api/invites')).json.invites, []);
  assert.deepEqual((await inst.get(`/api/sessions/${sid}`)).json.people.map((p) => p.name), ['Sol Solo']);
});

test('the program admin adds directly; session staff cannot put people on an outside roster', async () => {
  const other = (await admin.post('/api/admin/orgs', { name: 'Outside Org' })).json.id;
  assert.equal((await inst.post('/api/admin/people', { name: 'Sneaky', org_id: other, session_id: sid })).status, 403);
  assert.equal((await inst.post('/api/admin/people', { name: 'Walk In', org_id: orgId, session_id: sid })).status, 201);
  assert.equal((await admin.post(`/api/sessions/${sid}/orgs`, { org_id: other })).json.invited, false);
  assert.ok((await inst.get(`/api/sessions/${sid}`)).json.orgs.some((o) => o.id === other));
});
