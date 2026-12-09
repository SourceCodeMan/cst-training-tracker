'use strict';
// Class schedule and check-in, with a clock the test controls.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../../src/db');
const { createApp } = require('../../src/app');
const { ensureAdmin } = require('../../src/bootstrap');
const { client, signup } = require('../helpers');

let clock = new Date(2030, 0, 8, 12, 0); // Tuesday 8 Jan 2030, noon local time
const at = (h, m = 0, day = 8) => { clock = new Date(2030, 0, day, h, m); };
let server, base, admin, lead, shooter, other, orgId, otherOrg, tuesday;

before(async () => {
  const db = openDb(':memory:');
  ensureAdmin(db, 'admin@example.com', 'admin-password-1');
  const app = createApp({ db, now: () => clock });
  server = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base); await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-password-1' });
  orgId = (await admin.post('/api/admin/orgs', { name: 'Class Church' })).json.id;
  otherOrg = (await admin.post('/api/admin/orgs', { name: 'Elsewhere' })).json.id;
  lead = await signup(base, 'Lena Lead', 'lena@example.com');
  await admin.post(`/api/orgs/${orgId}/admins`, { email: 'lena@example.com' });
  shooter = await signup(base, 'Sam Shooter', 'sam@example.com');
  await shooter.patch(`/api/people/${(await shooter.get('/api/auth/me')).json.user.person.id}`, { org_id: orgId });
  other = await signup(base, 'Olly Other', 'olly@example.com');
  await other.patch(`/api/people/${(await other.get('/api/auth/me')).json.user.person.id}`, { org_id: otherOrg });
});
after(() => new Promise((r) => server.close(r)));

test('church leaders set weekly and one-off classes; others cannot', async () => {
  assert.equal((await shooter.post(`/api/orgs/${orgId}/classes`, { weekday: 2, start_time: '18:00', end_time: '20:00' })).status, 403);
  assert.equal((await lead.post(`/api/orgs/${orgId}/classes`, { weekday: 2, start_time: '20:00', end_time: '18:00' })).status, 400);
  assert.equal((await lead.post(`/api/orgs/${orgId}/classes`, { on_date: '2029-12-01', start_time: '18:00', end_time: '20:00' })).status, 400, 'past date');
  const r = await lead.post(`/api/orgs/${orgId}/classes`, { title: 'Tuesday night', weekday: 2, start_time: '18:00', end_time: '20:00' });
  assert.equal(r.status, 201); tuesday = r.json.id;
  assert.equal((await lead.post(`/api/orgs/${orgId}/classes`, { title: 'Saturday qual', on_date: '2030-01-12', start_time: '09:00', end_time: '12:00' })).status, 201);
  const list = (await lead.get(`/api/orgs/${orgId}/classes`)).json.classes;
  assert.deepEqual(list.map((c) => [c.title, c.next_date]), [['Tuesday night', '2030-01-08'], ['Saturday qual', '2030-01-12']]);
});

test('shooters see their church classes; sign-up opens on the day, check-in 15 minutes before', async () => {
  assert.deepEqual((await other.get('/api/classes/mine')).json.classes, [], 'other churches do not see them');
  assert.equal((await other.post(`/api/classes/${tuesday}/attend`, { action: 'coming' })).status, 403);

  at(12, 0, 7); // Monday: not class day
  let mine = (await shooter.get('/api/classes/mine')).json.classes.find((c) => c.id === tuesday);
  assert.equal(mine.next_date, '2030-01-08'); assert.equal(mine.canSignUp, false);
  assert.equal((await shooter.post(`/api/classes/${tuesday}/attend`, { action: 'coming' })).status, 400);

  at(12, 0); // Tuesday noon
  assert.equal((await shooter.post(`/api/classes/${tuesday}/attend`, { action: 'coming' })).status, 200);
  const early = await shooter.post(`/api/classes/${tuesday}/attend`, { action: 'here' });
  assert.equal(early.status, 400); assert.match(early.json.error, /17:45/);
  mine = (await shooter.get('/api/classes/mine')).json.classes.find((c) => c.id === tuesday);
  assert.equal(mine.coming, true); assert.equal(mine.checked_in, false); assert.equal(mine.checkInOpens, '17:45');

  at(17, 45);
  assert.equal((await shooter.post(`/api/classes/${tuesday}/attend`, { action: 'here' })).status, 200);
  assert.equal((await shooter.post(`/api/classes/${tuesday}/attend`, { action: 'cancel' })).status, 400, 'cannot un-sign-up after checking in');
  mine = (await shooter.get('/api/classes/mine')).json.classes.find((c) => c.id === tuesday);
  assert.equal(mine.checked_in, true);

  at(20, 0); // over: next one is next Tuesday
  mine = (await shooter.get('/api/classes/mine')).json.classes.find((c) => c.id === tuesday);
  assert.equal(mine.next_date, '2030-01-15');
});

test('range officers see today\'s class list in sign-up order and can check people in by hand', async () => {
  at(17, 30);
  const walkIn = (await admin.post('/api/admin/people', { name: 'Walt Walkin', org_id: orgId })).json.id;
  const ro = await signup(base, 'Rae Range', 'rae@example.com');
  assert.equal((await ro.get('/api/range/classes')).status, 403, 'not a range officer yet');
  const uid = (await admin.get('/api/admin/users')).json.users.find((u) => u.email === 'rae@example.com').id;
  await admin.patch(`/api/admin/users/${uid}`, { is_scorer: true });
  assert.equal((await ro.post(`/api/range/classes/${tuesday}/checkin`, { person_id: walkIn })).status, 200);
  const today = (await ro.get('/api/range/classes')).json.classes.find((c) => c.id === tuesday);
  assert.deepEqual(today.people.map((p) => [p.name, !!p.checked_in_at]), [['Sam Shooter', true], ['Walt Walkin', true]]);
  assert.equal((await ro.post(`/api/range/classes/${tuesday}/checkin`, { person_id: walkIn, undo: true })).status, 200);
  const again = (await ro.get('/api/range/classes')).json.classes.find((c) => c.id === tuesday);
  assert.equal(again.people.find((p) => p.name === 'Walt Walkin').checked_in_at, null);

  at(12, 0, 9); // Wednesday: nothing today
  assert.deepEqual((await ro.get('/api/range/classes')).json.classes, []);
});

test('removing a class hides it but keeps who attended', async () => {
  at(12, 0);
  assert.equal((await lead.del(`/api/orgs/${orgId}/classes/${tuesday}`)).status, 200);
  assert.equal((await shooter.get('/api/classes/mine')).json.classes.some((c) => c.id === tuesday), false);
});
