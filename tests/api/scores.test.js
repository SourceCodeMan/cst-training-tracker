'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, signup, loginAdmin } = require('../helpers');

let s, admin, pat, patId;
before(async () => {
  s = await startServer();
  admin = await loginAdmin(s.base);
  pat = await signup(s.base, 'Pat Shooter', 'pat@example.com');
  patId = (await pat.get('/api/auth/me')).json.user.person.id;
});
after(async () => { await s.close(); });

const cell = async (key) => (await pat.get(`/api/people/${patId}`)).json.cells[key];

test('range entry computes the final score: raw + 3s per procedural + points down', async () => {
  const r = await admin.post('/api/admin/results', { person_id: patId, item_key: 'a2', raw_time: 40.5, procedurals: 2, points_down: 3, gun: 'Glock 48', sights: 'Dot' });
  assert.equal(r.status, 201);
  assert.equal(r.json.result.value, 49.5); // 40.5 + 6 + 3
  assert.equal(r.json.result.gun, 'Glock 48');
});

test('participant sees their score; best of several attempts is shown', async () => {
  await admin.post('/api/admin/results', { person_id: patId, item_key: 'a2', raw_time: 38 });
  await admin.post('/api/admin/results', { person_id: patId, item_key: 'a2', raw_time: 60 });
  const c = await cell('a2');
  assert.equal(c.best.value, 38);
  assert.equal(c.attempts, 3);
  const detail = (await pat.get(`/api/people/${patId}`)).json;
  assert.equal(detail.history.a2.length, 3);
});

test('saving the same client_id twice does not duplicate (offline queue retry)', async () => {
  const body = { person_id: patId, item_key: 'a3', raw_time: 55, client_id: 'abc-123' };
  const a = await admin.post('/api/admin/results', body);
  const b = await admin.post('/api/admin/results', body);
  assert.equal(a.status, 201);
  assert.equal(b.status, 200);
  assert.equal(b.json.duplicate, true);
  assert.equal((await cell('a3')).attempts, 1);
});

test('input validation', async () => {
  const bad = (b) => admin.post('/api/admin/results', { person_id: patId, ...b });
  assert.equal((await bad({ item_key: 'a2', raw_time: -3 })).status, 400);
  assert.equal((await bad({ item_key: 'a2', raw_time: 99999 })).status, 400);
  assert.equal((await bad({ item_key: 'a2', raw_time: 30, procedurals: 1.5 })).status, 400);
  assert.equal((await bad({ item_key: 'a2' })).status, 400);
  assert.equal((await bad({ item_key: 'nope', raw_time: 30 })).status, 404);
  assert.equal((await bad({ item_key: 'ro_target', value: 101 })).status, 400);
  assert.equal((await admin.post('/api/admin/results', { person_id: 99999, item_key: 'a2', raw_time: 30 })).status, 404);
});

test('pair scores: best is highest on-target then A-zone; thresholds colour the cell', async () => {
  await admin.post('/api/admin/results', { person_id: patId, item_key: 'ro_target', value: 24, value2: 22 });
  assert.equal((await cell('ro_target')).status, null);
  await admin.post('/api/admin/results', { person_id: patId, item_key: 'ro_target', value: 25, value2: 19 });
  assert.equal((await cell('ro_target')).status, 'pass');
  await admin.post('/api/admin/results', { person_id: patId, item_key: 'ro_target', value: 25, value2: 25 });
  const c = await cell('ro_target');
  assert.equal(c.status, 'perfect');
  assert.deepEqual([c.best.value, c.best.value2], [25, 25]);
});

test('a participant sets their own goal and sees whether it is met', async () => {
  assert.equal((await pat.put(`/api/people/${patId}/goals/a2`, { value: 35 })).status, 200);
  let c = await cell('a2');
  assert.equal(c.goal.value, 35);
  assert.equal(c.goalMet, false); // best is 38
  await pat.put(`/api/people/${patId}/goals/a2`, { value: 39 });
  assert.equal((await cell('a2')).goalMet, true);
  await pat.put(`/api/people/${patId}/goals/a2`, { value: null });
  assert.equal((await cell('a2')).goal, null);
  assert.equal((await pat.put(`/api/people/${patId}/goals/a2`, { value: -5 })).status, 400);
  assert.equal((await pat.put(`/api/people/${patId}/goals/ro_attend`, { value: 1 })).status, 400, 'check items have no goal');
  assert.equal((await pat.put(`/api/people/${patId}/goals/nope`, { value: 5 })).status, 404);
});

test('explicit qualified flag overrides thresholds; edit and delete recompute the board', async () => {
  const r = await admin.post('/api/admin/results', { person_id: patId, item_key: 'h3', raw_time: 70, qualified: true });
  assert.equal((await cell('h3')).status, 'pass');
  await admin.patch(`/api/admin/results/${r.json.result.id}`, { raw_time: 65, procedurals: 1 });
  assert.equal((await cell('h3')).best.value, 68);
  await admin.del(`/api/admin/results/${r.json.result.id}`);
  assert.equal((await cell('h3')).best, null);
});

test('board sorts by a course, best first, blanks last, and exports CSV', async () => {
  const other = await signup(s.base, 'Quick Draw', 'quick@example.com');
  const oid = (await other.get('/api/auth/me')).json.user.person.id;
  await signup(s.base, 'No Scores', 'none@example.com');
  await admin.post('/api/admin/results', { person_id: oid, item_key: 'a2', raw_time: 30 });
  const asc = (await admin.get('/api/board?sort=a2&dir=asc')).json.rows.map((r) => r.name);
  assert.deepEqual(asc.slice(0, 2), ['Quick Draw', 'Pat Shooter']);
  assert.equal(asc[asc.length - 1], 'No Scores');
  const desc = (await admin.get('/api/board?sort=a2&dir=desc')).json.rows.map((r) => r.name);
  assert.equal(desc[0], 'Pat Shooter');
  assert.equal(desc[desc.length - 1], 'No Scores', 'blanks stay last when descending');
  const csv = await admin.get('/api/board.csv');
  assert.match(csv.text, /^Name,Church,CWP exp,Range Orientation/);
  assert.match(csv.text, /Quick Draw,Independent,,.*30/);
});

test('church goal: summary counts people meeting it', async () => {
  const org = (await admin.post('/api/admin/orgs', { name: 'Goal Church' })).json.id;
  const code = (await admin.get('/api/orgs')).json.orgs.find((o) => o.id === org).join_code;
  const m1 = await signup(s.base, 'Fast One', 'f1@example.com', { code });
  const m2 = await signup(s.base, 'Slow One', 'f2@example.com', { code });
  const id1 = (await m1.get('/api/auth/me')).json.user.person.id, id2 = (await m2.get('/api/auth/me')).json.user.person.id;
  await admin.post('/api/admin/results', { person_id: id1, item_key: 'a2', raw_time: 40 });
  await admin.post('/api/admin/results', { person_id: id2, item_key: 'a2', raw_time: 60 });
  await admin.put(`/api/orgs/${org}/goals/a2`, { value: 50 });
  const b = (await admin.get(`/api/board?org=${org}`)).json;
  assert.equal(b.summary.a2.meetingGoal, 1);
  assert.equal(b.summary.a2.withResult, 2);
  assert.equal(b.summary.a2.avg, 50);
  const mine = (await m1.get(`/api/people/${id1}`)).json.cells.a2;
  assert.equal(mine.orgGoal.value, 50);
  assert.equal(mine.orgGoalMet, true);
});
