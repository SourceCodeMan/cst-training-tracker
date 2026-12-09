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
  assert.match(org.instructor_code, /^I[A-Z0-9]{6}$/);
});

test('a leader cannot take over a church that already exists, and must name one', async () => {
  const c = client(s.base);
  const dup = await c.post('/api/auth/signup', { name: 'X', email: 'x1@example.com', password: 'password-123', role: 'leader', org_name: 'cornerstone safety team' });
  assert.equal(dup.status, 400); assert.match(dup.json.error, /already set up/);
  const none = await c.post('/api/auth/signup', { name: 'X', email: 'x2@example.com', password: 'password-123', role: 'leader', org_name: '' });
  assert.equal(none.status, 400);
  assert.equal(s.db.prepare("SELECT COUNT(*) c FROM users WHERE email IN ('x1@example.com','x2@example.com')").get().c, 0, 'no half-made accounts');
});

test('an instructor needs a real instructor code; the members join code does not work', async () => {
  const org = s.db.prepare("SELECT * FROM orgs WHERE name='Cornerstone Safety Team'").get();
  const c = client(s.base);
  const bad = await c.post('/api/auth/signup', { name: 'I', email: 'i1@example.com', password: 'password-123', role: 'instructor', instructor_code: org.join_code });
  assert.equal(bad.status, 400);
  const ins = await signup(s.base, 'Ivan Instructor', 'ivan@example.com', { role: 'instructor', instructor_code: org.instructor_code.toLowerCase() });
  const u = await me(ins);
  assert.equal(u.roles.scorer, true);
  assert.equal(u.roles.admin, false);
  assert.equal(u.roles.participant, false);
  assert.equal((await ins.get('/api/admin/items')).status, 200, 'can open Range Entry data');
  assert.equal((await ins.get('/api/admin/users')).status, 403, 'but not the rest of Admin');
});

test('a plain sign-up is still a shooter; role fields are ignored unless the role is chosen', async () => {
  const c = await signup(s.base, 'Sam Shooter', 'sam@example.com', { org_name: 'Sneaky Church', instructor_code: 'IXXXXXX' });
  const u = await me(c);
  assert.equal(u.roles.scorer, false); assert.equal(u.roles.orgAdminOf.length, 0);
  assert.equal(s.db.prepare("SELECT 1 FROM orgs WHERE name='Sneaky Church'").get(), undefined);
});

test('a signed-in shooter can later start a church or become an instructor from the account menu', async () => {
  const c = await signup(s.base, 'Later Larry', 'larry@example.com');
  const r = await c.post('/api/auth/start-org', { name: 'Larry Team' });
  assert.equal(r.status, 201);
  const u = await me(c);
  assert.equal(u.roles.orgAdminOf[0].name, 'Larry Team');
  assert.equal(u.person.org.name, 'Larry Team', 'joins it if they had no church');
  const code = s.db.prepare("SELECT instructor_code FROM orgs WHERE name='Larry Team'").get().instructor_code;
  const other = await signup(s.base, 'Olive', 'olive@example.com');
  assert.equal((await other.post('/api/auth/instructor', { code: 'NOPE' })).status, 400);
  assert.equal((await other.post('/api/auth/instructor', { code })).status, 200);
  assert.equal((await me(other)).roles.scorer, true);
});

test('only the church leader sees and renews the instructor code', async () => {
  const lead = await signup(s.base, 'Rita', 'rita@example.com', { role: 'leader', org_name: 'Rita Range' });
  const orgId = (await me(lead)).roles.orgAdminOf[0].id;
  const before = (await lead.get('/api/orgs/' + orgId)).json.org.instructor_code;
  const outsider = await signup(s.base, 'Out', 'out@example.com');
  assert.equal((await outsider.post(`/api/orgs/${orgId}/rotate-instructor-code`)).status, 403);
  const r = await lead.post(`/api/orgs/${orgId}/rotate-instructor-code`);
  assert.equal(r.status, 200); assert.notEqual(r.json.instructor_code, before);
  const c = client(s.base);
  assert.equal((await c.post('/api/auth/signup', { name: 'Late', email: 'late@example.com', password: 'password-123', role: 'instructor', instructor_code: before })).status, 400, 'old code stops working');
});

test('churches made other ways (admin, roster import) get an instructor code too', async () => {
  const id = (await admin.post('/api/admin/orgs', { name: 'Admin Made' })).json.id;
  assert.ok(s.db.prepare('SELECT instructor_code FROM orgs WHERE id=?').get(id).instructor_code);
  s.db.prepare("INSERT INTO orgs (name,join_code) VALUES ('Raw Insert','RAW001')").run();
  assert.match(s.db.prepare("SELECT instructor_code FROM orgs WHERE name='Raw Insert'").get().instructor_code, /^I[0-9A-F]{6}$/);
});
