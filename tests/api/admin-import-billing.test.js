'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, signup, loginAdmin } = require('../helpers');
const { writeZip } = require('../../src/practiscore');

let s, admin;
before(async () => { s = await startServer(); admin = await loginAdmin(s.base); });
after(async () => { await s.close(); });

const psc = (stages, shooters, scores) => writeZip({
  'match_def.json': JSON.stringify({ match_id: 'm-1', match_name: 'Dec Qual Day', match_stages: stages, match_shooters: shooters }),
  'match_scores.json': JSON.stringify({ match_id: 'm-1', match_scores: scores }),
}).toString('base64');

test('roster CSV: preview changes nothing, commit creates churches/people, re-import updates not duplicates', async () => {
  const csv = 'name,church,email,cwp_exp\nAnn One,Grace Hall,ann@example.com,7/15/2029\nBen Two,Grace Hall,,\nCy Three,Hope Chapel,cy@example.com,2031-03-01\n';
  const pre = (await admin.post('/api/admin/import/roster', { csv })).json;
  assert.equal(pre.counts.create, 3);
  assert.deepEqual(pre.counts.newChurches.sort(), ['Grace Hall', 'Hope Chapel']);
  assert.equal((await admin.get('/api/admin/people')).json.people.length, 0);
  const done = (await admin.post('/api/admin/import/roster', { csv, commit: true })).json;
  assert.equal(done.committed, true);
  const people = (await admin.get('/api/admin/people')).json.people;
  assert.equal(people.length, 3);
  assert.equal(people.find((p) => p.name === 'Ann One').cwp_exp, '2029-07-15');
  const again = (await admin.post('/api/admin/import/roster', { csv, commit: true })).json;
  assert.equal(again.counts.update, 3);
  assert.equal((await admin.get('/api/admin/people')).json.people.length, 3);
});

test('roster CSV: the downloadable template previews cleanly; unreadable dates are flagged', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const template = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'roster-template.csv'), 'utf8');
  const pre = (await admin.post('/api/admin/import/roster', { csv: template })).json;
  assert.equal(pre.counts.skip, 0);
  assert.deepEqual(pre.badDates, []);
  assert.equal(pre.rows.find((r) => r.name === 'Jane Doe').cwp_exp, '2029-07-15');
  const bad = (await admin.post('/api/admin/import/roster', { csv: 'name,church,cwp_exp\nDee Four,Grace Hall,15/07/2029\n' })).json;
  assert.deepEqual(bad.badDates, [{ line: 2, name: 'Dee Four', value: '15/07/2029' }]);
});

test('roster CSV rejects an empty file', async () => {
  assert.equal((await admin.post('/api/admin/import/roster', { csv: '' })).status, 400);
});

test('PractiScore .psc: stages auto-map, shooters match by name, DNFs skipped, re-import is idempotent', async () => {
  const stages = [{ stage_uuid: 's-a2', stage_number: 1, stage_name: 'A2 Action Course' }, { stage_uuid: 's-a21', stage_number: 2, stage_name: 'A2+1' }, { stage_uuid: 's-x', stage_number: 3, stage_name: 'Misc' }];
  const shooters = [{ sh_uuid: 'u1', sh_fn: 'Ann', sh_ln: 'One' }, { sh_uuid: 'u2', sh_fn: 'Ben', sh_ln: 'Two' }, { sh_uuid: 'u3', sh_fn: 'Zed', sh_ln: 'Stranger' }, { sh_uuid: 'u4', sh_fn: 'Gone', sh_ln: 'Deleted', sh_del: true }];
  const scores = [
    { stage_uuid: 's-a2', stage_stagescores: [{ shtr: 'u1', str: [30.1, 5.4], proc: 1 }, { shtr: 'u2', str: [], dnf: true }, { shtr: 'u3', str: [40], proc: 0 }] },
    { stage_uuid: 's-a21', stage_stagescores: [{ shtr: 'u1', str: [45.25], proc: 0 }] },
    { stage_uuid: 's-x', stage_stagescores: [{ shtr: 'u1', str: [9] }] },
  ];
  const data = psc(stages, shooters, scores);
  const pre = (await admin.post('/api/admin/import/results', { data })).json;
  assert.equal(pre.matchName, 'Dec Qual Day');
  assert.deepEqual(pre.stages.map((x) => x.item_key), ['a2', 'a2p1', null]);
  assert.equal(pre.counts.new, 2);
  assert.equal(pre.counts.unmatched, 1);
  const annRow = pre.rows.find((r) => r.name === 'Ann One' && r.item_key === 'a2');
  assert.equal(annRow.final, 38.5); // 30.1+5.4 = 35.5 raw, +3 procedural
  const done = (await admin.post('/api/admin/import/results', { data, commit: true })).json;
  assert.equal(done.committed, true);
  const board = (await admin.get('/api/board?sort=a2')).json.rows;
  assert.equal(board.find((r) => r.name === 'Ann One').cells.a2.best.value, 38.5);
  assert.equal(board.find((r) => r.name === 'Ann One').cells.a2p1.best.value, 45.25);
  const again = (await admin.post('/api/admin/import/results', { data, commit: true })).json;
  assert.equal(again.counts.new, 0);
  assert.equal(again.counts.duplicate, 2);
  assert.equal((await admin.get('/api/board')).json.rows.find((r) => r.name === 'Ann One').cells.a2.attempts, 1);
});

test('PractiScore mapping can be overridden and bad files give a clear error', async () => {
  const data = psc([{ stage_uuid: 's1', stage_number: 1, stage_name: 'Stage 1' }], [{ sh_uuid: 'u2', sh_fn: 'Ben', sh_ln: 'Two' }], [{ stage_uuid: 's1', stage_stagescores: [{ shtr: 'u2', str: [60] }] }]);
  const pre = (await admin.post('/api/admin/import/results', { data })).json;
  assert.equal(pre.counts.new, 0, 'unmapped stage imports nothing');
  const mapped = (await admin.post('/api/admin/import/results', { data, mapping: { s1: 'h3' }, commit: true })).json;
  assert.equal(mapped.counts.new, 1);
  const bad = await admin.post('/api/admin/import/results', { data: Buffer.from('not a zip at all, definitely').toString('base64') });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /valid|psc|zip/i);
});

test('results CSV import', async () => {
  const csv = 'name,course,raw_time,procedurals,points_down\nCy Three,A3,50.5,1,2\nCy Three,Mystery,10,0,0\nNobody Here,A3,60,0,0\n';
  const r = (await admin.post('/api/admin/import/results', { csv, commit: true })).json;
  assert.equal(r.counts.new, 1);
  assert.equal(r.counts.unmatched, 1);
  assert.equal(r.skipped.length, 1);
  assert.equal(r.rows.find((x) => x.name === 'Cy Three').final, 55.5);
  assert.equal((await admin.post('/api/admin/import/results', { csv, commit: true })).json.counts.new, 0, 'same CSV twice is a no-op');
});

test('imports are admin-only', async () => {
  const c = await signup(s.base, 'Sneaky', 'sneaky@example.com');
  assert.equal((await c.post('/api/admin/import/roster', { csv: 'name\nX' })).status, 403);
  assert.equal((await c.post('/api/admin/import/results', { csv: 'name,course,raw_time\nX,A2,5' })).status, 403);
});

test('merge moves scores and goals from a duplicate into the keeper', async () => {
  const keep = (await admin.post('/api/admin/people', { name: 'Keeper' })).json.id;
  const dupe = (await admin.post('/api/admin/people', { name: 'Keeper (dup)', email: 'dup@example.com' })).json.id;
  await admin.post('/api/admin/results', { person_id: dupe, item_key: 'a2', raw_time: 44 });
  assert.equal((await admin.post(`/api/admin/people/${dupe}/merge`, { into: keep })).status, 200);
  const board = (await admin.get('/api/board')).json.rows;
  assert.equal(board.find((r) => r.name === 'Keeper').cells.a2.best.value, 44);
  assert.ok(!board.some((r) => r.name === 'Keeper (dup)'));
  assert.equal((await admin.post(`/api/admin/people/${keep}/merge`, { into: keep })).status, 400);
});

test('billing seam: a seat limit blocks adding people (admin, church admin, signup), but not existing members', async () => {
  const org = (await admin.post('/api/admin/orgs', { name: 'Tiny Church' })).json.id;
  const code = (await admin.get('/api/orgs')).json.orgs.find((o) => o.id === org).join_code;
  await admin.put(`/api/admin/billing/org/${org}`, { seat_limit: 2 });
  assert.equal((await admin.post('/api/admin/people', { name: 'T1', org_id: org })).status, 201);
  const joiner = await signup(s.base, 'T2', 't2@example.com', { code });
  assert.equal((await admin.post('/api/admin/people', { name: 'T3', org_id: org })).status, 402);
  const late = await signup(s.base, 'Late', 'late@example.com', { code });
  assert.equal((await late.get('/api/auth/me')).json.user.person.org, null, 'account created, but not placed in the full church');
  const view = (await admin.get('/api/admin/billing')).json.orgs.find((o) => o.id === org);
  assert.equal(view.people, 2);
  assert.equal(view.effective_limit, 2);
  assert.ok(joiner);
  await admin.put(`/api/admin/billing/org/${org}`, { status: 'canceled', seat_limit: null });
  assert.equal((await admin.post('/api/admin/people', { name: 'T4', org_id: org })).status, 402, 'canceled subscription blocks adds');
  assert.equal((await admin.put(`/api/admin/billing/org/${org}`, { plan: 'bogus' })).status, 400);
});

test('settings validation, items editing and audit log', async () => {
  assert.equal((await admin.put('/api/admin/settings', { board_visibility: 'everyone' })).status, 400);
  assert.equal((await admin.put('/api/admin/settings', { procedural_seconds: 5 })).status, 200);
  const p = (await admin.post('/api/admin/people', { name: 'Sec Test' })).json.id;
  const r = await admin.post('/api/admin/results', { person_id: p, item_key: 'a2', raw_time: 30, procedurals: 1 });
  assert.equal(r.json.result.value, 35, 'uses the configured procedural penalty');
  await admin.put('/api/admin/settings', { procedural_seconds: 3 });
  assert.equal((await admin.patch('/api/admin/items/a2', { pass_value: 40 })).status, 200);
  assert.equal((await admin.get('/api/board')).json.rows.find((x) => x.name === 'Sec Test').cells.a2.status, 'pass');
  assert.equal((await admin.patch('/api/admin/items/a2', { pass_value: -1 })).status, 400);
  const log = (await admin.get('/api/admin/audit')).json.log;
  assert.ok(log.some((l) => l.action === 'settings.update'));
});

test('feedback can be sent by any signed-in user and read by admins', async () => {
  const c = await signup(s.base, 'Tester', 'tester@example.com');
  assert.equal((await c.post('/api/feedback', { message: 'Buttons are small', page: '#/range' })).status, 201);
  assert.equal((await c.post('/api/feedback', { message: '  ' })).status, 400);
  assert.ok((await admin.get('/api/admin/feedback')).json.feedback.some((f) => f.message === 'Buttons are small'));
  assert.equal((await c.get('/api/admin/feedback')).status, 403);
});
