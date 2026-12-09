'use strict';
// The role/permission matrix. If you change who can see or edit what, this file must change too.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, signup, loginAdmin, scoreRun } = require('../helpers');

let s, admin, A, B, alice, bob, carol, orgA, orgB, aliceId, bobId, aAdmin;
before(async () => {
  s = await startServer();
  admin = await loginAdmin(s.base);
  orgA = (await admin.post('/api/admin/orgs', { name: 'Church A' })).json.id;
  orgB = (await admin.post('/api/admin/orgs', { name: 'Church B' })).json.id;
  const codes = Object.fromEntries((await admin.get('/api/orgs')).json.orgs.map((o) => [o.id, o.join_code]));
  alice = await signup(s.base, 'Alice', 'alice@example.com', { code: codes[orgA] });
  bob = await signup(s.base, 'Bob', 'bob@example.com', { code: codes[orgB] });
  carol = await signup(s.base, 'Carol', 'carol@example.com'); // independent
  aAdmin = await signup(s.base, 'Church A Admin', 'aadmin@example.com');
  const users = (await admin.get('/api/admin/users')).json.users;
  const uid = users.find((u) => u.email === 'aadmin@example.com').id;
  await admin.post(`/api/admin/users/${uid}/org-admin`, { org_id: orgA });
  aliceId = (await alice.get('/api/auth/me')).json.user.person.id;
  bobId = (await bob.get('/api/auth/me')).json.user.person.id;
  await scoreRun(s, admin, { person_id: aliceId, item_key: 'a2', raw_time: 40 });
  await scoreRun(s, admin, { person_id: bobId, item_key: 'a2', raw_time: 50 });
});
after(async () => { await s.close(); });

test('anonymous users get 401 on everything private', async () => {
  const c = client(s.base);
  for (const p of ['/api/items', `/api/people/${aliceId}`, '/api/orgs', '/api/board', '/api/admin/users', '/api/admin/people']) {
    assert.equal((await c.get(p)).status, 401, p);
  }
});

test('participants see only themselves', async () => {
  assert.equal((await alice.get(`/api/people/${aliceId}`)).status, 200);
  assert.equal((await alice.get(`/api/people/${bobId}`)).status, 403);
  assert.equal((await alice.put(`/api/people/${bobId}/goals/a2`, { value: 30 })).status, 403);
  assert.equal((await alice.patch(`/api/people/${bobId}`, { name: 'Hacked' })).status, 403);
});

test('participants cannot reach admin or church-admin endpoints', async () => {
  for (const [m, p, b] of [['get', '/api/admin/users'], ['get', '/api/admin/people'], ['post', '/api/admin/results', { person_id: aliceId, item_key: 'a2', raw_time: 1 }], ['put', '/api/admin/settings', { board_visibility: 'public' }], ['get', `/api/orgs/${orgA}`], ['put', `/api/orgs/${orgA}/goals/a2`, { value: 40 }]]) {
    assert.equal((await alice[m](p, b)).status, 403, p);
  }
});

test('full board is private by default; church admin sees only their church', async () => {
  assert.equal((await alice.get('/api/board')).status, 403);
  assert.equal((await aAdmin.get('/api/board')).status, 403);
  const own = await aAdmin.get(`/api/board?org=${orgA}`);
  assert.equal(own.status, 200);
  assert.deepEqual(own.json.rows.map((r) => r.name), ['Alice']);
  assert.equal((await aAdmin.get(`/api/board?org=${orgB}`)).status, 403);
  assert.equal((await aAdmin.get(`/api/orgs/${orgB}`)).status, 403);
  assert.equal((await aAdmin.put(`/api/orgs/${orgB}/goals/a2`, { value: 40 })).status, 403);
  const all = await admin.get('/api/board');
  assert.deepEqual(all.json.rows.map((r) => r.name).sort(), ['Alice', 'Bob', 'Carol', 'Church A Admin']);
});

test('board visibility setting opens the board to participants, then to the public', async () => {
  await admin.put('/api/admin/settings', { board_visibility: 'members' });
  const r = await alice.get('/api/board');
  assert.equal(r.status, 200);
  assert.equal(r.json.rows.length, 4);
  assert.equal(client(s.base).get && (await client(s.base).get('/api/board')).status, 401);
  await admin.put('/api/admin/settings', { board_visibility: 'public' });
  assert.equal((await client(s.base).get('/api/board')).status, 200);
  await admin.put('/api/admin/settings', { board_visibility: 'private' });
});

test('permit expiry is hidden from other participants and church admins of other churches', async () => {
  await admin.patch(`/api/people/${bobId}`, { cwp_exp: '7/15/2029' });
  await admin.put('/api/admin/settings', { board_visibility: 'members' });
  const asAlice = (await alice.get('/api/board')).json.rows.find((r) => r.name === 'Bob');
  assert.equal(asAlice.cwp_exp, undefined);
  const asBob = (await bob.get('/api/board')).json.rows.find((r) => r.name === 'Bob');
  assert.equal(asBob.cwp_exp, '2029-07-15');
  const asAdmin = (await admin.get('/api/board')).json.rows.find((r) => r.name === 'Bob');
  assert.equal(asAdmin.cwp_exp, '2029-07-15');
  await admin.put('/api/admin/settings', { board_visibility: 'private' });
});

test('church admin can manage their own roster and goals, and the roster is scoped', async () => {
  const add = await aAdmin.post(`/api/orgs/${orgA}/people`, { name: 'New Member', email: 'new@example.com' });
  assert.equal(add.status, 201);
  assert.ok(add.json.claim_code);
  const detail = (await aAdmin.get(`/api/orgs/${orgA}`)).json;
  assert.ok(detail.roster.some((p) => p.name === 'New Member'));
  assert.equal((await aAdmin.put(`/api/orgs/${orgA}/goals/a2`, { value: 45 })).status, 200);
  // can set goal for own church's person, not another's
  assert.equal((await aAdmin.put(`/api/people/${aliceId}/goals/a2`, { value: 42 })).status, 200);
  assert.equal((await aAdmin.put(`/api/people/${bobId}/goals/a2`, { value: 42 })).status, 403);
  assert.equal((await aAdmin.get(`/api/people/${bobId}`)).status, 403);
  // removing from roster keeps the person and their scores
  const nm = detail.roster.find((p) => p.name === 'New Member');
  assert.equal((await aAdmin.del(`/api/orgs/${orgA}/people/${nm.id}`)).status, 200);
  assert.equal((await aAdmin.del(`/api/orgs/${orgA}/people/${bobId}`)).status, 404);
});

test('one person can hold every role at once', async () => {
  const dual = await signup(s.base, 'Dual Role', 'dual@example.com');
  const uid = (await admin.get('/api/admin/users')).json.users.find((u) => u.email === 'dual@example.com').id;
  await admin.post(`/api/admin/users/${uid}/org-admin`, { org_id: orgA });
  await admin.post(`/api/admin/users/${uid}/org-admin`, { org_id: orgB });
  await admin.patch(`/api/admin/users/${uid}`, { is_admin: true });
  const me = (await dual.get('/api/auth/me')).json.user;
  assert.equal(me.roles.admin, true);
  assert.equal(me.roles.participant, true);
  assert.deepEqual(me.roles.orgAdminOf.map((o) => o.name), ['Church A', 'Church B']);
  assert.equal((await dual.get('/api/admin/users')).status, 200);
  await admin.patch(`/api/admin/users/${uid}`, { is_admin: false });
});

test('cannot demote the last admin; users can add themselves as a participant', async () => {
  const me = (await admin.get('/api/auth/me')).json.user;
  assert.equal((await admin.patch(`/api/admin/users/${me.id}`, { is_admin: false })).status, 400);
  assert.equal(me.roles.participant, false);
  const r = await admin.post('/api/auth/participant', {});
  assert.equal(r.status, 201);
  assert.equal(r.json.user.roles.participant, true);
  assert.equal((await admin.post('/api/auth/participant', {})).status, 200, 'idempotent');
});

test('an admin cannot remove their own admin role, even when another admin exists', async () => {
  const other = await signup(s.base, 'Second Admin', 'second-admin@example.com');
  const otherId = (await admin.get('/api/admin/users')).json.users.find((u) => u.email === 'second-admin@example.com').id;
  await admin.patch(`/api/admin/users/${otherId}`, { is_admin: true });
  const me = (await admin.get('/api/auth/me')).json.user;
  const self = await admin.patch(`/api/admin/users/${me.id}`, { is_admin: false });
  assert.equal(self.status, 400);
  assert.match(self.json.error, /own program admin role/);
  assert.equal((await other.patch(`/api/admin/users/${otherId}`, { is_admin: false })).status, 400, 'the other admin cannot either');
  assert.equal((await admin.patch(`/api/admin/users/${otherId}`, { is_admin: false })).status, 200, 'but one admin can demote another');
});
