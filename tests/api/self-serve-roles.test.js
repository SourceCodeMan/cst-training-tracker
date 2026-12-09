'use strict';
// Tom (Dec 2026): church leaders and instructors must be able to start on their own, without the
// program admin. Create account offers Shooter / Church or team leader / Instructor.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, signup, client, loginAdmin } = require('../helpers');

let s, admin;
before(async () => { s = await startServer(); admin = await loginAdmin(s.base); });
after(() => s.close());
const me = async (c) => (await c.get('/api/auth/me')).json.user;

test('a leader signs up, which creates their church with them as its leader and on its roster', async () => {
  const lead = await signup(s.base, 'Lena Leader', 'lena@example.com', { role: 'leader', org_name: 'Cornerstone Safety Team' });
  const u = await me(lead);
  assert.deepEqual(u.roles.orgAdminOf.map((o) => o.name), ['Cornerstone Safety Team']);
  assert.equal(u.person.org.name, 'Cornerstone Safety Team');
  assert.equal(u.roles.admin, false);
  const org = (await lead.get('/api/orgs/' + u.roles.orgAdminOf[0].id)).json.org;
  assert.match(org.join_code, /^[A-Z0-9]{6}$/);
  assert.deepEqual(u.sessions, [], 'in no session until an instructor adds the church');
});

test('a leader cannot take over a church that already exists, and must name one', async () => {
  const c = client(s.base);
  const dup = await c.post('/api/auth/signup', { accept_terms: true, name: 'X', email: 'x1@example.com', password: 'password-123', role: 'leader', org_name: 'cornerstone safety team' });
  assert.equal(dup.status, 400); assert.match(dup.json.error, /already set up/);
  const none = await c.post('/api/auth/signup', { accept_terms: true, name: 'X', email: 'x2@example.com', password: 'password-123', role: 'leader', org_name: '' });
  assert.equal(none.status, 400);
  assert.equal(s.db.prepare("SELECT COUNT(*) c FROM users WHERE email IN ('x1@example.com','x2@example.com')").get().c, 0, 'no half-made accounts');
});

test('an instructor signs up with their business name and can run sessions, but sees nothing until they make one', async () => {
  const ins = await signup(s.base, 'Ivan Instructor', 'ivan@example.com', { role: 'instructor', business_name: 'Ivan Range Safety' });
  const u = await me(ins);
  assert.equal(u.roles.instructor, true);
  assert.equal(u.business_name, 'Ivan Range Safety');
  assert.equal(u.roles.admin, false);
  assert.equal(u.roles.participant, false);
  assert.equal((await ins.get('/api/admin/users')).status, 403, 'not the rest of Admin');
  assert.equal((await ins.get('/api/churches')).json.orgs.length, 0, 'no churches until they add some');
  assert.equal((await ins.post('/api/sessions', { name: 'Spring 2027' })).status, 201);
  assert.equal((await me(ins)).roles.scorer, true, 'running a session opens Range Entry');
});

test('a plain sign-up is still a shooter; role fields are ignored unless the role is chosen', async () => {
  const c = await signup(s.base, 'Sam Shooter', 'sam@example.com', { org_name: 'Sneaky Church', business_name: 'Sneaky Biz' });
  const u = await me(c);
  assert.equal(u.roles.scorer, false); assert.equal(u.roles.instructor, false); assert.equal(u.roles.orgAdminOf.length, 0);
  assert.equal(s.db.prepare("SELECT 1 FROM orgs WHERE name='Sneaky Church'").get(), undefined);
});

test('a signed-in shooter can later start a church or become an instructor from the account menu', async () => {
  const c = await signup(s.base, 'Later Larry', 'larry@example.com');
  const r = await c.post('/api/auth/start-org', { name: 'Larry Team' });
  assert.equal(r.status, 201);
  const u = await me(c);
  assert.equal(u.roles.orgAdminOf[0].name, 'Larry Team');
  assert.equal(u.person.org.name, 'Larry Team', 'joins it if they had no church');
  const other = await signup(s.base, 'Olive', 'olive@example.com');
  assert.equal((await other.post('/api/auth/instructor', { business_name: 'Olive Training' })).status, 200);
  assert.equal((await me(other)).roles.instructor, true);
});
