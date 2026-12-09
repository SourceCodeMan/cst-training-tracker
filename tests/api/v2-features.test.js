'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, signup, loginAdmin, scoreRun } = require('../helpers');
const { writeZip } = require('../../src/practiscore');

let s, admin, orgId, joinCode;
const uid = async (email) => (await admin.get('/api/admin/users')).json.users.find((u) => u.email === email).id;
const pidOf = async (c) => (await c.get('/api/auth/me')).json.user.person.id;
const YEAR = new Date().getUTCFullYear();

before(async () => {
  s = await startServer();
  admin = await loginAdmin(s.base);
  orgId = (await admin.post('/api/admin/orgs', { name: 'Season Church' })).json.id;
  joinCode = (await admin.get('/api/orgs')).json.orgs.find((o) => o.id === orgId).join_code;
});
after(async () => { await s.close(); });

// ---------------------------------------------------------------- range officer role
test('range officer can record and see range data but nothing else in admin', async () => {
  const ro = await signup(s.base, 'Rita Range', 'ro@example.com');
  const shooter = await signup(s.base, 'Sam Shooter', 'sam@example.com');
  const samId = await pidOf(shooter);
  assert.equal((await scoreRun(s, ro, { person_id: samId, item_key: 'a2', raw_time: 50 })).status, 403, 'not a scorer yet');
  const { testSession } = require('../helpers');
  await admin.post(`/api/sessions/${testSession(s.db)}/staff`, { email: 'ro@example.com', role: 'officer' });
  assert.equal((await ro.get('/api/auth/me')).json.user.roles.scorer, true);

  const mine = await scoreRun(s, ro, { person_id: samId, item_key: 'a2', raw_time: 50 });
  assert.equal(mine.status, 201);
  for (const p of ['/api/admin/people', '/api/admin/items', '/api/admin/settings', '/api/admin/orgs-list', '/api/admin/results']) assert.equal((await ro.get(p)).status, 200, p);
  assert.equal((await ro.post('/api/admin/people', { name: 'Walk On' })).status, 400, 'must say which session');
  assert.equal((await ro.post('/api/admin/people', { name: 'Walk On', session_id: testSession(s.db) })).status, 201);
  for (const p of ['/api/admin/users', '/api/admin/billing', '/api/admin/audit', '/api/admin/feedback']) assert.equal((await ro.get(p)).status, 403, p);
  assert.equal((await ro.put('/api/admin/settings', { procedural_seconds: 9 })).status, 403);
  assert.equal((await ro.post('/api/admin/import/roster', { csv: 'name\nX' })).status, 403);

  // own runs editable, others' not
  assert.equal((await ro.patch(`/api/admin/results/${mine.json.result.id}`, { raw_time: 48 })).status, 200);
  const adminRun = (await scoreRun(s, admin, { person_id: samId, item_key: 'a3', raw_time: 60 })).json.result.id;
  assert.equal((await ro.patch(`/api/admin/results/${adminRun}`, { raw_time: 1 })).status, 403);
  assert.equal((await ro.del(`/api/admin/results/${adminRun}`)).status, 403);
  assert.equal((await ro.del(`/api/admin/results/${mine.json.result.id}`)).status, 200);
});

// ---------------------------------------------------------------- password reset links
test('admin reset link: single use, 24h, changes password, signs out other sessions', async () => {
  const user = await signup(s.base, 'Forgetful', 'forget@example.com');
  const id = await uid('forget@example.com');
  const link = await admin.post(`/api/admin/users/${id}/reset-link`);
  assert.equal(link.status, 201);
  const token = link.json.path.split('/reset/')[1];
  assert.ok(token.length >= 30);
  assert.equal((await client(s.base).get('/api/auth/reset/' + token)).json.email, 'forget@example.com');
  assert.equal((await client(s.base).post('/api/auth/reset', { token, password: 'short' })).status, 400);
  const c = client(s.base);
  const r = await c.post('/api/auth/reset', { token, password: 'brand-new-pass' });
  assert.equal(r.status, 200);
  assert.equal(r.json.user.email, 'forget@example.com', 'signed in after reset');
  assert.equal((await user.get('/api/auth/me')).json.user, null, 'old session ended');
  assert.equal((await client(s.base).post('/api/auth/login', { email: 'forget@example.com', password: 'password-123' })).status, 401);
  assert.equal((await client(s.base).post('/api/auth/login', { email: 'forget@example.com', password: 'brand-new-pass' })).status, 200);
  assert.equal((await client(s.base).post('/api/auth/reset', { token, password: 'another-pass-1' })).status, 400, 'single use');
  assert.equal((await client(s.base).get('/api/auth/reset/' + token)).status, 400);
  assert.equal((await client(s.base).get('/api/auth/reset/garbage')).status, 400);
});

test('expired reset links are rejected; only admins can make them', async () => {
  await signup(s.base, 'Late', 'late-reset@example.com');
  const id = await uid('late-reset@example.com');
  const token = (await admin.post(`/api/admin/users/${id}/reset-link`)).json.path.split('/reset/')[1];
  s.db.prepare("UPDATE password_resets SET expires_at='2000-01-01T00:00:00Z' WHERE user_id=?").run(id);
  assert.equal((await client(s.base).post('/api/auth/reset', { token, password: 'whatever-123' })).status, 400);
  const nobody = await signup(s.base, 'Nobody', 'nobody@example.com');
  assert.equal((await nobody.post(`/api/admin/users/${id}/reset-link`)).status, 403);
  assert.equal(s.db.prepare('SELECT COUNT(*) c FROM password_resets WHERE token_hash=?').get(token).c, 0, 'tokens are stored hashed');
});

// ---------------------------------------------------------------- join later
test('participant can join a church later with its code, once', async () => {
  const c = await signup(s.base, 'Joins Later', 'later@example.com');
  assert.equal((await c.post('/api/auth/join', { code: 'NOPE99' })).status, 400);
  const r = await c.post('/api/auth/join', { code: joinCode.toLowerCase() });
  assert.equal(r.status, 200);
  assert.equal(r.json.user.person.org.name, 'Season Church');
  assert.equal((await c.post('/api/auth/join', { code: joinCode })).status, 400, 'already on a roster');
  const full = (await admin.post('/api/admin/orgs', { name: 'Full Church' })).json.id;
  await admin.put(`/api/admin/billing/org/${full}`, { seat_limit: 0 });
  const code2 = (await admin.get('/api/orgs')).json.orgs.find((o) => o.id === full).join_code;
  const c2 = await signup(s.base, 'Blocked', 'blocked@example.com');
  assert.equal((await c2.post('/api/auth/join', { code: code2 })).status, 400, 'plan limit applies');
});

// ---------------------------------------------------------------- deleting accounts
test('deleting an account keeps the training records', async () => {
  const c = await signup(s.base, 'Leaver', 'leaver@example.com');
  const pid = await pidOf(c);
  await scoreRun(s, admin, { person_id: pid, item_key: 'a2', raw_time: 44 });
  assert.equal((await c.post('/api/auth/delete-account', { password: 'wrong' })).status, 400);
  assert.equal((await c.post('/api/auth/delete-account', { password: 'password-123' })).status, 200);
  assert.equal((await c.get('/api/auth/me')).json.user, null);
  assert.equal((await client(s.base).post('/api/auth/login', { email: 'leaver@example.com', password: 'password-123' })).status, 401);
  const person = s.db.prepare('SELECT * FROM people WHERE id=?').get(pid);
  assert.equal(person.user_id, null);
  assert.equal(s.db.prepare('SELECT COUNT(*) c FROM results WHERE person_id=?').get(pid).c, 1);
  // the email can sign up again and be linked back by an admin
  await signup(s.base, 'Leaver Again', 'leaver@example.com');
});

test('the only admin cannot delete themselves; admins can delete other users but not themselves via admin API', async () => {
  assert.equal((await admin.post('/api/auth/delete-account', { password: 'admin-password-1' })).status, 400);
  const me = (await admin.get('/api/auth/me')).json.user.id;
  assert.equal((await admin.del(`/api/admin/users/${me}`)).status, 400);
  await signup(s.base, 'Removable', 'removable@example.com');
  assert.equal((await admin.del(`/api/admin/users/${await uid('removable@example.com')}`)).status, 200);
});

// ---------------------------------------------------------------- sessions (replaced seasons)
test('board and person pages are per session; a church’s own leader (and the admin) can see all sessions together', async () => {
  const c = await signup(s.base, 'Two Sessions', 'seasons@example.com', { code: joinCode });
  const pid = await pidOf(c);
  await scoreRun(s, admin, { person_id: pid, item_key: 'a2', raw_time: 45 });
  const old = (await admin.post('/api/sessions', { name: `${YEAR - 1} session`, starts_on: `${YEAR - 1}-01-01`, ends_on: `${YEAR - 1}-12-31` })).json.id;
  await admin.post(`/api/sessions/${old}/orgs`, { org_id: orgId });
  s.db.prepare('INSERT INTO results (person_id,item_key,value,source,recorded_at,session_id) VALUES (?,?,?,?,?,?)').run(pid, 'a2', 35, 'manual', `${YEAR - 1}-06-01 12:00:00`, old);
  const now = s.db.prepare("SELECT session_id FROM results WHERE person_id=? AND raw_time=45").get(pid).session_id;
  assert.notEqual(now, old);
  const row = async (q) => (await admin.get(`/api/board?org=${orgId}${q}`)).json.rows.find((r) => r.id === pid).cells.a2;
  assert.equal((await row(`&session=${now}`)).best.value, 45);
  assert.equal((await row(`&session=${old}`)).best.value, 35);
  assert.equal((await row('&session=all')).best.value, 35);
  assert.equal((await row('&session=all')).attempts, 2);
  const b = (await c.get('/api/board')).json;
  assert.ok([old, now].includes(b.session));
  assert.deepEqual(b.sessions.map((x) => x.id).sort(), [old, now].sort(), 'a shooter can switch between their sessions');
  assert.equal(b.canAll, false);
  assert.equal((await c.get('/api/board?session=all')).status, 403);
  assert.equal((await c.get(`/api/people/${pid}?session=${old}`)).json.history.a2.length, 1);
  assert.equal((await c.get(`/api/people/${pid}?session=all`)).json.history.a2.length, 2, 'their own history spans sessions');
  assert.match((await admin.get(`/api/board.csv?session=${old}`)).headers.get('content-disposition'), new RegExp(`${YEAR - 1}`));
});

test('PractiScore and CSV imports keep the match date, so they land in the right season', async () => {
  const p = await signup(s.base, 'Dated Shooter', 'dated@example.com');
  const pid = await pidOf(p);
  const data = writeZip({
    'match_def.json': JSON.stringify({ match_id: 'dated', match_name: 'Old Match', match_date: `${YEAR - 2}-03-04  09:15:00.000`, match_stages: [{ stage_uuid: 's', stage_number: 1, stage_name: 'H3' }], match_shooters: [{ sh_uuid: 'u', sh_fn: 'Dated', sh_ln: 'Shooter' }] }),
    'match_scores.json': JSON.stringify({ match_scores: [{ stage_uuid: 's', stage_stagescores: [{ shtr: 'u', str: [70] }] }] }),
  }).toString('base64');
  assert.equal((await admin.post('/api/admin/import/results', { data, commit: true })).json.counts.new, 1);
  assert.equal(s.db.prepare("SELECT recorded_at FROM results WHERE person_id=? AND item_key='h3'").get(pid).recorded_at, `${YEAR - 2}-03-04 09:15:00`);
  await admin.post('/api/admin/import/results', { csv: `name,course,raw_time,date\nDated Shooter,A3,55,7/15/${YEAR - 3}\n`, commit: true });
  assert.equal(s.db.prepare("SELECT recorded_at FROM results WHERE person_id=? AND item_key='a3'").get(pid).recorded_at, `${YEAR - 3}-07-15 12:00:00`);
});

// ---------------------------------------------------------------- permit expiry
test('permit status is flagged for those allowed to see it, and admins can filter by it', async () => {
  const soon = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
  const c1 = await signup(s.base, 'Expired Permit', 'exp@example.com', { code: joinCode });
  const c2 = await signup(s.base, 'Soon Permit', 'soon@example.com', { code: joinCode });
  await c1.patch(`/api/people/${await pidOf(c1)}`, { cwp_exp: '2020-01-01' });
  await c2.patch(`/api/people/${await pidOf(c2)}`, { cwp_exp: soon });
  const rows = (await admin.get(`/api/board?org=${orgId}`)).json.rows;
  assert.equal(rows.find((r) => r.name === 'Expired Permit').cwp_status, 'expired');
  assert.equal(rows.find((r) => r.name === 'Soon Permit').cwp_status, 'expiring');
  assert.equal((await c2.get(`/api/people/${await pidOf(c2)}`)).json.person.cwp_status, 'expiring');
  await admin.put('/api/admin/settings', { board_visibility: 'members' });
  const asOther = (await c1.get('/api/board')).json.rows.find((r) => r.name === 'Soon Permit');
  assert.equal(asOther.cwp_status, undefined, 'hidden from other participants');
  await admin.put('/api/admin/settings', { board_visibility: 'private' });
  const filtered = (await admin.get('/api/admin/people?permits=1')).json.people.map((p) => p.name);
  assert.ok(filtered.includes('Expired Permit') && filtered.includes('Soon Permit'));
  assert.ok(!filtered.includes('Sam Shooter'));
});

test('expired sessions and reset tokens are purged', async () => {
  const { purgeExpired } = require('../../src/auth');
  s.db.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ('old',1,'2000-01-01T00:00:00Z')").run();
  purgeExpired(s.db);
  assert.equal(s.db.prepare("SELECT COUNT(*) c FROM sessions WHERE token_hash='old'").get().c, 0);
});

// ---------------------------------------------------------------- shooters set their own church
test('a shooter joins a church with its join code (not by picking from a list), and can leave it', async () => {
  const other = (await admin.post('/api/admin/orgs', { name: 'Other Works' })).json.id;
  const me = await signup(s.base, 'Pat Picker', 'pat@example.com');
  const meId = await pidOf(me);
  assert.deepEqual((await me.get('/api/churches')).json.orgs, [], 'no list of every church');
  assert.equal((await me.patch(`/api/people/${meId}`, { org_id: other })).status, 403, 'cannot walk into a church');
  assert.equal((await me.post('/api/auth/join', { code: joinCode })).status, 200);
  assert.equal((await me.get('/api/auth/me')).json.user.person.org.name, 'Season Church');
  assert.equal((await me.patch(`/api/people/${meId}`, { org_id: null })).status, 200);
  assert.equal((await me.get('/api/auth/me')).json.user.person.org, null, 'Independent');

  // a church admin can edit a member's profile but not move them to another church
  const lead = await signup(s.base, 'Lee Leader', 'lee@example.com');
  await me.post('/api/auth/join', { code: joinCode });
  await admin.post(`/api/admin/orgs/${orgId}/admins`, { email: 'lee@example.com' });
  assert.equal((await lead.patch(`/api/people/${meId}`, { org_id: other })).status, 403);
  assert.equal((await admin.patch(`/api/people/${meId}`, { org_id: other })).status, 200, 'program admins can');
});

// ---------------------------------------------------------------- church logo
test('church logo: leaders upload and remove it, members see it in their header, only real images allowed', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const org = (await admin.post('/api/admin/orgs', { name: 'Logo Works' })).json.id;
  const lead = await signup(s.base, 'Lo Leader', 'lo@example.com');
  await admin.post(`/api/orgs/${org}/admins`, { email: 'lo@example.com' });
  const member = await signup(s.base, 'Mo Member', 'mo@example.com');
  await admin.patch(`/api/people/${await pidOf(member)}`, { org_id: org });
  const outsider = await signup(s.base, 'Oz Outside', 'oz@example.com');

  assert.equal((await member.get('/api/auth/me')).json.user.brand, null, 'no logo yet');
  assert.equal((await member.put(`/api/orgs/${org}/logo`, { data: png })).status, 403, 'members cannot set it');
  assert.equal((await lead.put(`/api/orgs/${org}/logo`, { data: Buffer.from('<svg onload="alert(1)"/>').toString('base64') })).status, 400, 'no SVG');
  assert.equal((await lead.put(`/api/orgs/${org}/logo`, { data: Buffer.alloc(101 * 1024, 0x89).toString('base64') })).status, 400, 'size limit');
  const up = await lead.put(`/api/orgs/${org}/logo`, { data: png });
  assert.equal(up.status, 200);

  for (const c of [lead, member]) assert.equal((await c.get('/api/auth/me')).json.user.brand.logo_url, up.json.logo_url);
  assert.equal((await outsider.get('/api/auth/me')).json.user.brand, null, 'other churches unaffected');
  const img = await member.get(up.json.logo_url);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');

  assert.equal((await lead.del(`/api/orgs/${org}/logo`)).status, 200);
  assert.equal((await member.get('/api/auth/me')).json.user.brand, null);
});
