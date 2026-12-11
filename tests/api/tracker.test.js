'use strict';
// Shot Tracker sessions: private to their owner, validated, photo kept.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, signup, client } = require('../helpers');

let srv, sam, olly;
const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('fake jpeg bytes').toString('base64');

before(async () => {
  srv = await startServer();
  sam = await signup(srv.base, 'Sam Shooter', 'sam@example.com');
  olly = await signup(srv.base, 'Olly Other', 'olly@example.com');
});
after(() => srv.close());

test('save, list, open, edit and delete a target session', async () => {
  const shots = [{ x: 0.5, y: 0.5, t: 3.21 }, { x: 0.52, y: 0.47, t: 5.9, manual: true }];
  const r = await sam.post('/api/tracker', { title: '25 yd group', distance: '25 yd', gun: 'G19 9mm', notes: 'windy', shots, photo: PHOTO, photo_w: 1280, photo_h: 720 });
  assert.equal(r.status, 201, r.text);
  const id = r.json.id;

  const list = (await sam.get('/api/tracker')).json.sessions;
  assert.equal(list.length, 1);
  assert.equal(list[0].shot_count, 2);
  assert.equal(list[0].has_photo, true);
  assert.equal(list[0].photo, undefined, 'the list leaves the photo out');

  const one = (await sam.get('/api/tracker/' + id)).json.session;
  assert.equal(one.photo, PHOTO);
  assert.deepEqual(one.shots, [{ x: 0.5, y: 0.5, t: 3.2, manual: false }, { x: 0.52, y: 0.47, t: 5.9, manual: true }]);
  assert.equal(one.photo_w, 1280);

  assert.equal((await sam.patch('/api/tracker/' + id, { shots: [shots[0]], notes: '' })).status, 200);
  const edited = (await sam.get('/api/tracker/' + id)).json.session;
  assert.equal(edited.shot_count, 1);
  assert.equal(edited.notes, null);
  assert.equal(edited.title, '25 yd group');

  assert.equal((await sam.del('/api/tracker/' + id)).status, 200);
  assert.equal((await sam.get('/api/tracker/' + id)).status, 404);
});

test('nobody else can see or change them', async () => {
  const id = (await sam.post('/api/tracker', { shots: [] })).json.id;
  assert.equal((await olly.get('/api/tracker')).json.sessions.length, 0);
  assert.equal((await olly.get('/api/tracker/' + id)).status, 404);
  assert.equal((await olly.patch('/api/tracker/' + id, { title: 'mine now' })).status, 404);
  assert.equal((await olly.del('/api/tracker/' + id)).status, 404);
  assert.equal((await client(srv.base).get('/api/tracker')).status, 401);
});

test('bad input is refused', async () => {
  assert.equal((await sam.post('/api/tracker', { shots: [{ x: 2, y: 0.5 }] })).status, 400);
  assert.equal((await sam.post('/api/tracker', { shots: 'lots' })).status, 400);
  assert.equal((await sam.post('/api/tracker', { shots: [], photo: 'data:image/png;base64,AAAA' })).status, 400);
  assert.equal((await sam.post('/api/tracker', { shots: [], photo: 'javascript:alert(1)' })).status, 400);
  // A real-size photo goes through the bigger body limit.
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(1_500_000);
  assert.equal((await sam.post('/api/tracker', { shots: [], photo: big })).status, 201);
});
