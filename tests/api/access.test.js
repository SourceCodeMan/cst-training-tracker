'use strict';
// The role/permission matrix (Tom, Dec 2026). If you change who can see or edit what, this file must change too.
//
//   Session S1, run by instructor Ian: Church A (Alice, leader Lee) and Church B (Bob).
//   Session S2, run by instructor Ivy: Church C (Dave).
//   Carol signed up on her own and is in no session yet.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, signup, loginAdmin } = require('../helpers');

let s, admin, alice, bob, carol, dave, lee, ian, ivy, orgA, orgB, orgC, aliceId, bobId, daveId, s1, s2;
const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const names = (r) => r.json.rows.map((x) => x.name).sort();

before(async () => {
  s = await startServer();
  admin = await loginAdmin(s.base);
  orgA = (await admin.post('/api/admin/orgs', { name: 'Church A' })).json.id;
  orgB = (await admin.post('/api/admin/orgs', { name: 'Church B' })).json.id;
  orgC = (await admin.post('/api/admin/orgs', { name: 'Church C' })).json.id;
  const codes = Object.fromEntries((await admin.get('/api/orgs')).json.orgs.map((o) => [o.id, o.join_code]));
  alice = await signup(s.base, 'Alice', 'alice@example.com', { code: codes[orgA] });
  bob = await signup(s.base, 'Bob', 'bob@example.com', { code: codes[orgB] });
  dave = await signup(s.base, 'Dave', 'dave@example.com', { code: codes[orgC] });
  carol = await signup(s.base, 'Carol', 'carol@example.com');
  lee = await signup(s.base, 'Lee Leader', 'lee@example.com');
  const uid = async (email) => (await admin.get('/api/admin/users')).json.users.find((u) => u.email === email).id;
  await admin.post(`/api/admin/users/${await uid('lee@example.com')}/org-admin`, { org_id: orgA });
  ian = await signup(s.base, 'Ian Instructor', 'ian@example.com', { role: 'instructor', business_name: 'Ian Range Safety' });
  ivy = await signup(s.base, 'Ivy Instructor', 'ivy@example.com', { role: 'instructor' });
  s1 = (await ian.post('/api/sessions', { name: '2027 session' })).json.id;
  s2 = (await ivy.post('/api/sessions', { name: 'Ivy 2027' })).json.id;
  // The program admin adds them directly; an instructor would send an invitation (tests/api/invites.test.js).
  await admin.post(`/api/sessions/${s1}/orgs`, { org_id: orgA });
  await admin.post(`/api/sessions/${s1}/orgs`, { org_id: orgB });
  await admin.post(`/api/sessions/${s2}/orgs`, { org_id: orgC });
  const c1 = (await ian.post(`/api/sessions/${s1}/classes`, { title: 'Range night', on_date: ymd(), start_time: '00:00', end_time: '23:59' })).json.id;
  const c2 = (await ivy.post(`/api/sessions/${s2}/classes`, { title: 'Ivy night', on_date: ymd(), start_time: '00:00', end_time: '23:59' })).json.id;
  aliceId = (await alice.get('/api/auth/me')).json.user.person.id;
  bobId = (await bob.get('/api/auth/me')).json.user.person.id;
  daveId = (await dave.get('/api/auth/me')).json.user.person.id;
  for (const [c, pid, cls, t] of [[ian, aliceId, c1, 40], [ian, bobId, c1, 50], [ivy, daveId, c2, 45]]) {
    const r = await c.post('/api/admin/results', { person_id: pid, item_key: 'a2', raw_time: t, class_id: cls, walk_in: true });
    assert.equal(r.status, 201, r.text);
  }
  await admin.patch(`/api/people/${bobId}`, { cwp_exp: '7/15/2029' });
  await admin.patch(`/api/people/${aliceId}`, { cwp_exp: '7/15/2029' });
});
after(async () => { await s.close(); });

test('anonymous users get 401 on everything private', async () => {
  const c = client(s.base);
  for (const p of ['/api/items', `/api/people/${aliceId}`, '/api/orgs', '/api/board', '/api/admin/users', '/api/admin/people', `/api/sessions/${s1}`]) {
    assert.equal((await c.get(p)).status, 401, p);
  }
});

test('the program admin sees every session, church and person', async () => {
  assert.deepEqual(names(await admin.get(`/api/board?session=${s1}`)), ['Alice', 'Bob']);
  assert.deepEqual(names(await admin.get(`/api/board?session=${s2}`)), ['Dave']);
  assert.equal((await admin.get('/api/board?session=all')).status, 200);
  assert.equal((await admin.get(`/api/people/${daveId}`)).status, 200);
  assert.equal((await admin.get('/api/churches')).json.orgs.length, 3);
});

test('an instructor sees everything in their own sessions and nothing else', async () => {
  const b = await ian.get(`/api/board?session=${s1}`);
  assert.deepEqual(names(b), ['Alice', 'Bob']);
  assert.equal(b.json.rows.find((r) => r.name === 'Bob').cwp_exp, '2029-07-15', 'instructors see permits in their sessions');
  assert.equal((await ian.get(`/api/board?session=${s2}`)).status, 403);
  assert.equal((await ian.get('/api/board?session=all')).status, 403);
  assert.equal((await ian.get(`/api/people/${bobId}`)).status, 200);
  assert.equal((await ian.put(`/api/people/${bobId}/goals/a2`, { value: 45 })).status, 200, 'can edit people in their sessions');
  assert.equal((await ian.get(`/api/people/${daveId}`)).status, 403);
  assert.equal((await ian.get(`/api/sessions/${s2}`)).status, 403);
  assert.deepEqual((await ian.get('/api/admin/people')).json.people.map((p) => p.name).sort(), ['Alice', 'Bob'], 'Range Entry lists only their people');
  const out = await ian.post('/api/admin/results', { person_id: daveId, item_key: 'a2', raw_time: 30, walk_in: true });
  assert.ok([403, 409].includes(out.status), 'cannot score someone outside their sessions');
  assert.equal(s.db.prepare("SELECT COUNT(*) c FROM results WHERE person_id=? AND raw_time=30").get(daveId).c, 0);
  assert.equal((await ian.get('/api/admin/users')).status, 403, 'not the rest of Admin');
  assert.ok((await ian.get(`/api/sessions/${s1}`)).json.session.code, 'sees the session code');
});

test('a church leader sees their whole church, and other churches only in shared sessions', async () => {
  assert.deepEqual(names(await lee.get(`/api/board?org=${orgA}&session=all`)), ['Alice']);
  assert.deepEqual(names(await lee.get(`/api/board?session=${s1}`)), ['Alice', 'Bob'], 'everyone in the session');
  assert.deepEqual(names(await lee.get(`/api/board?session=${s1}&org=${orgA}`)), ['Alice'], 'just my church in the session');
  assert.equal((await lee.get(`/api/board?session=${s2}`)).status, 403);
  assert.equal((await lee.get(`/api/board?org=${orgC}`)).status, 403);
  assert.equal((await lee.get('/api/board?session=all')).status, 403, 'all sessions only for their own church');
  assert.equal((await lee.get(`/api/orgs/${orgB}`)).status, 403, 'cannot manage another church');
  assert.equal((await lee.put(`/api/people/${bobId}/goals/a2`, { value: 42 })).status, 403);
  assert.equal((await lee.put(`/api/people/${aliceId}/goals/a2`, { value: 42 })).status, 200);
  const bobRow = (await lee.get(`/api/board?session=${s1}`)).json.rows.find((r) => r.name === 'Bob');
  assert.equal(bobRow.cwp_exp, undefined, 'no permits for other churches');
  assert.deepEqual((await lee.get('/api/churches')).json.orgs.map((o) => o.name).sort(), ['Church A', 'Church B'], 'Church C is invisible');
});

test('a shooter sees the people in their sessions, and edits only themselves', async () => {
  assert.deepEqual(names(await alice.get('/api/board')), ['Alice', 'Bob'], 'defaults to their session');
  assert.equal((await alice.get(`/api/board?session=${s2}`)).status, 403);
  assert.equal((await alice.get(`/api/people/${bobId}`)).status, 200, 'a classmate');
  assert.equal((await alice.get(`/api/people/${bobId}`)).json.person.cwp_exp, undefined);
  assert.equal((await alice.get(`/api/people/${daveId}`)).status, 403);
  assert.equal((await alice.put(`/api/people/${bobId}/goals/a2`, { value: 30 })).status, 403);
  assert.equal((await alice.patch(`/api/people/${bobId}`, { name: 'Hacked' })).status, 403);
  const me = (await alice.get('/api/auth/me')).json.user;
  assert.deepEqual(me.sessions.map((x) => x.name), ['2027 session']);
  assert.equal(me.person.org.name, 'Church A');
});

test('someone in no session sees only themselves', async () => {
  const b = await carol.get('/api/board');
  assert.equal(b.status, 200); assert.deepEqual(b.json.rows, []);
  assert.equal((await carol.get(`/api/people/${aliceId}`)).status, 403);
  assert.deepEqual((await carol.get('/api/churches')).json.orgs, []);
});

test('participants cannot reach admin or church-admin endpoints', async () => {
  for (const [m, p, b] of [['get', '/api/admin/users'], ['get', '/api/admin/people'], ['post', '/api/admin/results', { person_id: aliceId, item_key: 'a2', raw_time: 1 }], ['put', '/api/admin/settings', { procedural_seconds: 9 }], ['get', `/api/orgs/${orgA}`], ['put', `/api/orgs/${orgA}/goals/a2`, { value: 40 }], ['post', `/api/sessions/${s1}/classes`, { weekday: 2, start_time: '18:00', end_time: '20:00' }], ['post', '/api/sessions', { name: 'Mine' }]]) {
    assert.equal((await alice[m](p, b)).status, 403, p);
  }
});

test('a delegate has the instructor’s powers in all of their sessions; a range officer only scores', async () => {
  const del = await signup(s.base, 'Dee Delegate', 'dee@example.com');
  const ro = await signup(s.base, 'Rob Officer', 'rob@example.com');
  assert.equal((await ian.post('/api/instructor/delegates', { email: 'dee@example.com' })).status, 201);
  assert.equal((await ian.post(`/api/sessions/${s1}/staff`, { email: 'rob@example.com', role: 'officer' })).status, 201);
  assert.deepEqual(names(await del.get(`/api/board?session=${s1}`)), ['Alice', 'Bob']);
  assert.equal((await del.post(`/api/sessions/${s1}/classes`, { weekday: 4, start_time: '18:00', end_time: '20:00' })).status, 201, 'delegate runs it');
  assert.equal((await del.get(`/api/board?session=${s2}`)).status, 403);
  assert.deepEqual((await ro.get('/api/admin/people')).json.people.map((p) => p.name).sort(), ['Alice', 'Bob']);
  assert.equal((await ro.post(`/api/sessions/${s1}/classes`, { weekday: 4, start_time: '18:00', end_time: '20:00' })).status, 403, 'officer does not run it');
  assert.equal((await ro.get(`/api/sessions/${s1}`)).json.session.code, undefined);
  assert.equal((await ian.del(`/api/instructor/delegates/${(await del.get('/api/auth/me')).json.user.id}`)).status, 200);
  assert.equal((await del.get(`/api/board?session=${s1}`)).status, 403, 'removed delegate loses access');
});

test('a church leader joins a session with the session code', async () => {
  const leader = await signup(s.base, 'Nina', 'nina@example.com', { role: 'leader', org_name: 'New Hope' });
  const nh = (await leader.get('/api/auth/me')).json.user.roles.orgAdminOf[0].id;
  assert.ok((await ian.get(`/api/sessions/${s1}/org-search?q=hope`)).json.orgs.some((o) => o.id === nh), 'instructors can find any church to invite');
  assert.equal((await alice.get(`/api/sessions/${s1}/org-search?q=hope`)).status, 403);
  const code = (await ian.get(`/api/sessions/${s1}`)).json.session.code;
  assert.equal((await leader.post('/api/sessions/enroll', { code: 'NOPE', org_id: nh })).status, 400);
  assert.equal((await alice.post('/api/sessions/enroll', { code, org_id: nh })).status, 403, 'only its leader can enroll a church');
  assert.equal((await leader.post('/api/sessions/enroll', { code, org_id: nh })).status, 201);
  assert.ok((await ian.get(`/api/sessions/${s1}`)).json.orgs.some((o) => o.name === 'New Hope'));
  assert.equal((await leader.del(`/api/sessions/${s1}/orgs/${nh}`)).status, 200, 'and can leave');
});

test('a church invites someone who already has an account by their email', async () => {
  const sam = await signup(s.base, 'Sam Solo', 'sam@example.com');
  const r = await lee.post(`/api/orgs/${orgA}/people`, { name: 'Sam', email: 'SAM@example.com' });
  assert.equal(r.status, 201); assert.equal(r.json.invited, true);
  const [inv] = (await sam.get('/api/roster-invites')).json.invites;
  assert.equal((await sam.post(`/api/roster-invites/${inv.id}/accept`)).status, 200);
  const me = (await sam.get('/api/auth/me')).json.user;
  assert.equal(me.person.org.name, 'Church A');
  assert.deepEqual(me.sessions.map((x) => x.name), ['2027 session'], 'their church’s session comes with it');
  assert.equal((await lee.post(`/api/orgs/${orgA}/people`, { name: 'Dave', email: 'dave@example.com' })).status, 400, 'someone on another church');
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

test('an account made before sessions existed still loads My Scores', async () => {
  // Older accounts have a person record but no session at all.
  const { hashPassword } = require('../../src/auth');
  const uid = Number(s.db.prepare("INSERT INTO users (email,name,password_hash) VALUES ('old@example.com','Old Timer',?)").run(hashPassword('old-password-1')).lastInsertRowid);
  const pid = Number(s.db.prepare('INSERT INTO people (name,user_id,claim_code) VALUES (?,?,?)').run('Old Timer', uid, 'OLDTIME1').lastInsertRowid);
  const c = client(s.base);
  const me = (await c.post('/api/auth/login', { email: 'old@example.com', password: 'old-password-1' })).json.user;
  assert.deepEqual(me.sessions, []);
  const p = await c.get('/api/people/' + pid);
  assert.equal(p.status, 200, p.text);
  assert.ok(Array.isArray(p.json.sessions));
  assert.equal((await c.get('/api/classes/mine')).status, 200);
});
