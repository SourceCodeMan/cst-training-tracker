'use strict';
// Paper score sheet photo -> rows, with a fake Claude client (no network, no key).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../../src/db');
const { createApp } = require('../../src/app');
const { ensureAdmin } = require('../../src/bootstrap');
const { makeSheetReader, SCHEMA, MODEL } = require('../../src/sheetScan');
const { loginAdmin, signup } = require('../helpers');
const { parseResultsCsv } = require('../../src/practiscore');

let sent = null;
let reply = { evening_date: '2026-12-08', layout: 'one_shooter_per_line', notes: 'Bottom line smudged',
  rows: [
    { name: 'Jane Doe', church: 'Grace', course: 'A2', raw_time: 41.3, procedurals: 0, points_down: 1, unsure: [], note: null },
    { name: 'Jane Doe', church: 'Grace', course: 'h3', raw_time: 62.1, procedurals: 1, points_down: 0, unsure: ['raw_time'], note: 'could be 52.1' },
    { name: 'Bob Unknown', church: null, course: 'Mystery drill', raw_time: 30, procedurals: null, points_down: null, unsure: [], note: null },
  ] };
const fakeClient = { beta: { messages: { create: async (req) => { sent = req; return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }] }; } } } };

let s, admin;
before(async () => {
  const db = openDb(':memory:'); ensureAdmin(db, 'admin@example.com', 'admin-password-1');
  const app = createApp({ db, sheetReader: makeSheetReader({ client: fakeClient }) });
  const server = await new Promise((res) => { const x = app.listen(0, '127.0.0.1', () => res(x)); });
  s = { db, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
  admin = await loginAdmin(s.base);
  await admin.post('/api/admin/people', { name: 'Jane Doe' });
});
after(() => s.close());

const PNG = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');

test('a sheet photo comes back as rows to check, plus a CSV the results import reads', async () => {
  const r = await admin.post('/api/admin/import/scan', { image: 'data:image/png;base64,' + PNG, media_type: 'image/png' });
  assert.equal(r.status, 200);
  // What went to Claude: the photo, the courses and the roster, asking for the structured format.
  assert.equal(sent.model, MODEL);
  assert.equal(sent.messages[0].content[0].type, 'image');
  assert.equal(sent.messages[0].content[0].source.data, PNG, 'data: prefix stripped');
  assert.match(sent.messages[0].content[1].text, /A2, A3/);
  assert.match(sent.messages[0].content[1].text, /Jane Doe/);
  assert.deepEqual(sent.output_config.format, { type: 'json_schema', schema: SCHEMA });

  assert.equal(r.json.evening_date, '2026-12-08');
  assert.equal(r.json.rows.length, 3);
  assert.equal(r.json.rows[1].course, 'H3', 'course names normalised');
  assert.deepEqual(r.json.rows[1].unsure, ['raw_time']);
  assert.equal(r.json.rows[0].on_roster, true);
  assert.equal(r.json.rows[2].on_roster, false);
  assert.ok(r.json.rows[2].unsure.includes('course'), 'unknown course flagged');

  const items = s.db.prepare("SELECT * FROM items WHERE kind='time'").all();
  const back = parseResultsCsv(r.json.csv, items);
  assert.deepEqual(back.slice(0, 2).map((x) => [x.name, x.item_key, x.raw, x.procedurals, x.points_down, x.date]),
    [['Jane Doe', 'a2', 41.3, 0, 1, '2026-12-08'], ['Jane Doe', 'h3', 62.1, 1, 0, '2026-12-08']]);
  assert.match(r.json.csv.split('\r\n')[2], /unsure raw time; could be 52\.1/);
  assert.match(r.json.csv.split('\r\n')[3], /not on roster/);
  // Nothing was saved.
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM results').get().n, 0);
});

test('only admins can scan; a missing photo or unknown type is refused', async () => {
  const shooter = await signup(s.base, 'Sam', 'sam@example.com');
  assert.equal((await shooter.post('/api/admin/import/scan', { image: PNG })).status, 403);
  assert.equal((await admin.post('/api/admin/import/scan', {})).status, 400);
  assert.equal((await admin.post('/api/admin/import/scan', { image: PNG, media_type: 'application/pdf' })).status, 400);
});

test('a declined photo gives a plain message', async () => {
  const declining = { beta: { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } } };
  const db = openDb(':memory:'); ensureAdmin(db, 'admin@example.com', 'admin-password-1');
  const app = createApp({ db, sheetReader: makeSheetReader({ client: declining }) });
  const server = await new Promise((res) => { const x = app.listen(0, '127.0.0.1', () => res(x)); });
  const a = await loginAdmin(`http://127.0.0.1:${server.address().port}`);
  const r = await a.post('/api/admin/import/scan', { image: PNG, media_type: 'image/png' });
  assert.equal(r.status, 502); assert.match(r.json.error, /could not be read/);
  await new Promise((x) => server.close(x));
});

test('with no API key the feature is off and says what it needs', async () => {
  const db = openDb(':memory:'); ensureAdmin(db, 'admin@example.com', 'admin-password-1');
  const app = createApp({ db, sheetReader: makeSheetReader({ apiKey: '' }) });
  const server = await new Promise((res) => { const x = app.listen(0, '127.0.0.1', () => res(x)); });
  const a = await loginAdmin(`http://127.0.0.1:${server.address().port}`);
  const r = await a.post('/api/admin/import/scan', { image: PNG, media_type: 'image/png' });
  assert.equal(r.status, 400); assert.match(r.json.error, /ANTHROPIC_API_KEY/);
  await new Promise((x) => server.close(x));
});
