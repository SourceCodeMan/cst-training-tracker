'use strict';
// Tom (Dec 2026): accept other programs' exports in Results import, recognised automatically.
// The samples below are made up, laid out exactly like the real files (see src/importFormats.js).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, loginAdmin } = require('../helpers');
const { detectFormat, parsePractiScoreResults, parseTimerStrings } = require('../../src/importFormats');

// PractiScore results export: section letter + space + unquoted CSV. Shape copied from a real PractiScore 1.682 file.
const PS_RESULTS = [
  '$PRACTISCORE 1.682 RESULTS', '$INFO Region:USPSA', '$INFO Match name:Tuesday Night Steel', '$INFO Match date:3/4/2025', 'Z 3.0', 'A Tuesday Night Steel,x,3/4/2025',
  'D Comp,USPSA,FirstName,LastName,DQPistol,DQRifle,DQShotgun,Reentry,Class,Division,Match Points,Place Overall,Power Factor',
  'E 1,,Casey,Nguyen,No,No,No,No,U,Carry Optics,100,1,Minor', 'E 2,,Blake,Rivera,No,No,No,No,U,Carry Optics,90,2,Minor', 'E 3,,Pat,Nobody,No,No,No,No,U,Carry Optics,0,3,Minor',
  'F Number,Guntype,Minimum Rounds,Maximum Points,Classifier,Classifier_No,Stage_name,ScoringType,TimesRun',
  'G 1,Pistol,20,100,No,,A2 drill,Comstock,1', 'G 2,Pistol,30,150,No,,Head shots H3,Comstock,1', 'G 3,Pistol,0,0,No,,Chrono,Chrono,1',
  'H Gun,Stage,Comp,DQ,DNF,A,B,C,D,Miss,No Shoot,Procedural,Double Poppers,Double Popper Miss,Late Shot,Extra Shot,Extra Hit,No Penalty Miss,Additional Penalty,Total Penalty,T1,T2,T3,T4,T5,Time,Raw Points,Total Points,Hit Factor,Stage Points,Stage Place,Stage Power Factor',
  'I Pistol,1,1,No,No,18,0,2,0,0,0,1,0,0,0,0,0,0,0,10,41.20,0,0,0,0,41.20,96,86,2.08,100,1,',
  'I Pistol,2,1,No,No,25,0,4,1,0,0,0,0,0,0,0,0,0,0,0,62.75,0,0,0,0,62.75,140,140,2.23,150,1,',
  'I Pistol,1,2,No,Yes,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,',
  'I Pistol,1,3,No,No,10,0,0,0,0,0,0,0,0,0,0,0,0,0,0,50.00,0,0,0,0,50.00,50,50,1,50,3,',
].join('\r\n');

// Simple Shot Timer, as its export code writes it.
const SST_ONE = 'shot,cycle,time_s,split_s,manual\n# created_at=2026-11-02T18:30:00.000 mode=standard delay_used_ms=2500 penalty_ms=0\n1,0,1.420,0.000,0\n2,0,1.910,0.490,0\n3,0,2.380,0.470,0\n';
const SST_ALL = 'string_id,created_at,drill_mode,delay_mode,delay_used_ms,shot_index,cycle,time_s,split_s,manual,penalty_ms,label,notes\n'
  + '7,2026-11-02T18:30:00.000,standard,random,2500,1,0,1.420,0.000,0,0,,\n7,2026-11-02T18:30:00.000,standard,random,2500,2,0,1.910,0.490,0,0,,\n'
  + '8,2026-11-02T18:35:00.000,standard,random,2500,1,0,1.300,0.000,0,0,,\n8,2026-11-02T18:35:00.000,standard,random,2500,2,0,1.750,0.450,0,0,,\n';
// Some other timer app: names guessed.
const OTHER = 'Shot,Time,Split\n1,1.55,1.55\n2,2.01,0.46\n3,2.49,0.48\n';

let s, admin, casey, blake;
before(async () => {
  s = await startServer(); admin = await loginAdmin(s.base);
  casey = (await admin.post('/api/admin/people', { name: 'Casey Nguyen' })).json.id;
  blake = (await admin.post('/api/admin/people', { name: 'Blake Rivera' })).json.id;
});
after(() => s.close());

test('formats are recognised from the file itself', () => {
  assert.equal(detectFormat(PS_RESULTS), 'practiscore_results');
  assert.equal(detectFormat(SST_ONE), 'simple_shot_timer');
  assert.equal(detectFormat(SST_ALL), 'simple_shot_timer_all');
  assert.equal(detectFormat(OTHER), 'timer');
  assert.equal(detectFormat('name,course,raw_time\nCasey,A2,40\n'), 'csv');
});

test('PractiScore results: stages, raw times and procedurals; DNF/DQ and chrono skipped', () => {
  const r = parsePractiScoreResults(PS_RESULTS);
  assert.equal(r.matchName, 'Tuesday Night Steel'); assert.equal(r.matchDate, '2025-03-04 12:00:00');
  assert.deepEqual(r.stages.map((x) => x.name), ['A2 drill', 'Head shots H3']);
  assert.deepEqual(r.entries.map((e) => [e.name, e.raw, e.procedurals]), [['Casey Nguyen', 41.2, 1], ['Casey Nguyen', 62.75, 0], ['Pat Nobody', 50, 0]]);
});

test('timer strings: the time is the last shot; history files split into strings', () => {
  assert.deepEqual(parseTimerStrings(SST_ONE, 'simple_shot_timer').map((x) => [x.time, x.shots]), [[2.38, 3]]);
  assert.deepEqual(parseTimerStrings(SST_ALL, 'simple_shot_timer_all').map((x) => [x.time, x.shots, x.at]), [[1.91, 2, '2026-11-02T18:30:00.000'], [1.75, 2, '2026-11-02T18:35:00.000']]);
  assert.deepEqual(parseTimerStrings(OTHER, 'timer').map((x) => x.time), [2.49]);
  assert.throws(() => parseTimerStrings('Shot,Notes\n1,hi\n', 'timer'), /time column/);
});

test('importing a PractiScore results export matches people by name and is safe to repeat', async () => {
  const prev = await admin.post('/api/admin/import/results', { csv: PS_RESULTS });
  assert.equal(prev.status, 200, prev.text);
  assert.equal(prev.json.format, 'practiscore_results');
  assert.deepEqual(prev.json.counts, { new: 2, duplicate: 0, unmatched: 1 }, 'Pat is not on the roster; Blake did not finish');
  const done = await admin.post('/api/admin/import/results', { csv: PS_RESULTS, commit: true });
  assert.equal(done.json.counts.new, 2);
  const a2 = s.db.prepare("SELECT raw_time,procedurals,recorded_at FROM results WHERE person_id=? AND item_key='a2'").get(casey);
  assert.equal(a2.raw_time, 41.2); assert.equal(a2.procedurals, 1); assert.equal(a2.recorded_at, '2025-03-04 12:00:00');
  assert.equal((await admin.post('/api/admin/import/results', { csv: PS_RESULTS })).json.counts.duplicate, 2);
});

test('importing a timer file asks who shot it and which course, then adds one run per string', async () => {
  const ask = await admin.post('/api/admin/import/results', { csv: SST_ALL });
  assert.equal(ask.json.format, 'simple_shot_timer_all');
  assert.deepEqual(ask.json.timer, { strings: 2, needs: ['person', 'course'] });
  assert.equal((await admin.post('/api/admin/import/results', { csv: SST_ALL, commit: true })).status, 400);
  const ok = await admin.post('/api/admin/import/results', { csv: SST_ALL, person_id: blake, item_key: 'fast', commit: true });
  assert.equal(ok.json.counts.new, 2);
  assert.deepEqual(s.db.prepare("SELECT raw_time FROM results WHERE person_id=? AND item_key='fast' ORDER BY raw_time").all(blake).map((r) => r.raw_time), [1.75, 1.91]);
  assert.equal((await admin.post('/api/admin/import/results', { csv: SST_ALL, person_id: blake, item_key: 'fast', commit: true })).json.counts.duplicate, 2, 'no double import');
});
