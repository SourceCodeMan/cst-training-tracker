'use strict';
// Tom's rules (Dec 2026):
//  - Nothing is lost: removing a person or church archives it; history is kept for 5 years.
//  - Only people in the active season (active roster, church not archived) can sign up for classes.
//  - A run can only be recorded for someone signed up for that evening's class (ahead of time or at the door).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, signup, loginAdmin, signUpToday } = require('../helpers');
const { purgeArchived } = require('../../src/retention');

let s, admin, orgId, classId;
const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pidOf = async (c) => (await c.get('/api/auth/me')).json.user.person.id;
const addPerson = async (name, org = orgId) => (await admin.post('/api/admin/people', { name, org_id: org })).json.id;

before(async () => {
  s = await startServer(); admin = await loginAdmin(s.base);
  orgId = (await admin.post('/api/admin/orgs', { name: 'Hope Chapel' })).json.id;
  const sess = (await admin.post('/api/sessions', { name: 'Hope session' })).json.id;
  await admin.post(`/api/sessions/${sess}/orgs`, { org_id: orgId });
  classId = (await admin.post(`/api/sessions/${sess}/classes`, { title: 'Evening class', on_date: ymd(), start_time: '00:00', end_time: '23:59' })).json.id;
});
after(() => s.close());

test('a run for someone not signed up is refused with the classes to sign them into', async () => {
  const pid = await addPerson('Walk In Wendy');
  const r = await admin.post('/api/admin/results', { person_id: pid, item_key: 'a2', raw_time: 40 });
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'needs_signup');
  assert.ok(r.json.classes.some((c) => c.id === classId));
  // At the door: sign up + check in + record, in one step.
  const ok = await admin.post('/api/admin/results', { person_id: pid, item_key: 'a2', raw_time: 40, class_id: classId, walk_in: true });
  assert.equal(ok.status, 201);
  assert.equal(s.db.prepare('SELECT class_id FROM results WHERE id=?').get(ok.json.result.id).class_id, classId);
  const att = s.db.prepare('SELECT checked_in_at FROM class_attendance WHERE class_id=? AND person_id=?').get(classId, pid);
  assert.ok(att && att.checked_in_at, 'walk-in is checked in');
  // Shooting again later the same evening needs nothing extra.
  assert.equal((await admin.post('/api/admin/results', { person_id: pid, item_key: 'a2', raw_time: 38 })).status, 201);
});

test('signed up ahead of time: recording a run checks them in', async () => {
  const pid = await addPerson('Early Ed');
  s.db.prepare('INSERT INTO class_attendance (class_id,on_date,person_id) VALUES (?,?,?)').run(classId, ymd(), pid);
  assert.equal((await admin.post('/api/admin/results', { person_id: pid, item_key: 'a2', raw_time: 45 })).status, 201);
  assert.ok(s.db.prepare('SELECT checked_in_at FROM class_attendance WHERE class_id=? AND person_id=?').get(classId, pid).checked_in_at);
});

test('with no class today nothing can be recorded', async () => {
  const s2 = await startServer(); const a2 = await loginAdmin(s2.base);
  const pid = (await a2.post('/api/admin/people', { name: 'Nobody' })).json.id;
  const r = await a2.post('/api/admin/results', { person_id: pid, item_key: 'a2', raw_time: 40 });
  assert.equal(r.status, 409); assert.equal(r.json.code, 'no_class');
  await s2.close();
});

test('only people in the active season can sign up or be checked in', async () => {
  const shooter = await signup(s.base, 'Seasonal Sue', 'sue@example.com');
  const pid = await pidOf(shooter);
  await admin.patch(`/api/admin/people/${pid}`, { org_id: orgId });
  await admin.patch(`/api/admin/people/${pid}`, { active: false });
  assert.ok(s.db.prepare('SELECT archived_at FROM people WHERE id=?').get(pid).archived_at, 'inactive = archived');
  assert.equal((await shooter.post(`/api/classes/${classId}/attend`, { action: 'coming' })).status, 403);
  assert.equal((await admin.post(`/api/range/classes/${classId}/checkin`, { person_id: pid })).status, 403);
  assert.equal((await admin.post('/api/admin/results', { person_id: pid, item_key: 'a2', raw_time: 40, class_id: classId, walk_in: true })).status, 403);
  await admin.patch(`/api/admin/people/${pid}`, { active: true });
  assert.equal(s.db.prepare('SELECT archived_at FROM people WHERE id=?').get(pid).archived_at, null);
  assert.equal((await shooter.post(`/api/classes/${classId}/attend`, { action: 'coming' })).status, 200);
});

test('deleting a person with history archives them; one with none is removed', async () => {
  const keep = await addPerson('History Hank');
  signUpToday(s, keep);
  await admin.post('/api/admin/results', { person_id: keep, item_key: 'a2', raw_time: 50 });
  const r = await admin.del(`/api/admin/people/${keep}`);
  assert.equal(r.json.archived, true);
  const row = s.db.prepare('SELECT active,archived_at FROM people WHERE id=?').get(keep);
  assert.equal(row.active, 0); assert.ok(row.archived_at);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM results WHERE person_id=?').get(keep).n, 1, 'scores kept');
  assert.ok(!(await admin.get('/api/admin/people')).json.people.some((p) => p.id === keep), 'off the roster');
  assert.ok((await admin.get('/api/admin/people?all=1')).json.people.some((p) => p.id === keep), 'still findable');

  const typo = await addPerson('Typo Tom');
  assert.equal((await admin.del(`/api/admin/people/${typo}`)).json.deleted, true);
  assert.equal(s.db.prepare('SELECT 1 FROM people WHERE id=?').get(typo), undefined);
});

test('a church that stops attending is archived, hidden, and can be restored', async () => {
  const oid = (await admin.post('/api/admin/orgs', { name: 'Gone Church' })).json.id;
  const pid = await addPerson('Gone Gary', oid);
  const r = await admin.del(`/api/admin/orgs/${oid}`);
  assert.equal(r.json.archived, true);
  assert.equal(s.db.prepare('SELECT org_id FROM people WHERE id=?').get(pid).org_id, oid, 'people keep their church');
  assert.ok(!(await admin.get('/api/churches')).json.orgs.some((o) => o.id === oid), 'not offered to shooters');
  assert.ok(!(await admin.get('/api/admin/orgs-list')).json.orgs.some((o) => o.id === oid));
  assert.ok((await admin.get('/api/admin/orgs-list?all=1')).json.orgs.some((o) => o.id === oid));
  assert.equal((await admin.post(`/api/admin/orgs/${oid}/restore`)).status, 200);
  assert.ok((await admin.get('/api/churches')).json.orgs.some((o) => o.id === oid));

  const empty = (await admin.post('/api/admin/orgs', { name: 'Empty Church' })).json.id;
  assert.equal((await admin.del(`/api/admin/orgs/${empty}`)).json.deleted, true);
});

test('archived records are removed for good after five years, not before', async () => {
  const pid = await addPerson('Old Olive');
  signUpToday(s, pid);
  await admin.post('/api/admin/results', { person_id: pid, item_key: 'a2', raw_time: 50 });
  await admin.del(`/api/admin/people/${pid}`);
  const almost = new Date(); almost.setFullYear(almost.getFullYear() + 5); almost.setDate(almost.getDate() - 2);
  purgeArchived(s.db, almost);
  assert.ok(s.db.prepare('SELECT 1 FROM people WHERE id=?').get(pid), 'kept just under five years');
  const later = new Date(); later.setFullYear(later.getFullYear() + 5); later.setDate(later.getDate() + 2);
  const out = purgeArchived(s.db, later);
  assert.ok(out.people >= 1);
  assert.equal(s.db.prepare('SELECT 1 FROM people WHERE id=?').get(pid), undefined);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM results WHERE person_id=?').get(pid).n, 0);
});
