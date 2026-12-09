'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../src/practiscore');

test('zip round trip and malformed input', () => {
  const z = P.writeZip({ 'a.txt': 'hello', 'dir/b.json': '{"x":1}' });
  const files = P.readZip(z);
  assert.equal(files.get('a.txt').toString(), 'hello');
  assert.equal(files.get('dir/b.json').toString(), '{"x":1}');
  assert.throws(() => P.readZip(Buffer.from('garbage')), /valid/);
  assert.throws(() => P.parsePsc(P.writeZip({ 'other.txt': 'x' })), /match_def/);
});

test('parsePsc sums string times, skips deleted shooters, flags DNF', () => {
  const z = P.writeZip({
    'match_def.json': JSON.stringify({ match_id: 'id1', match_name: 'M', match_shooters: [{ sh_uuid: 'a', sh_fn: 'Al', sh_ln: 'Pha', sh_eml: 'AL@x.co' }, { sh_uid: 'b', sh_fn: 'Be', sh_ln: 'Ta', sh_del: true }], match_stages: [{ stage_uuid: 's', stage_number: 1, stage_name: 'A2' }] }),
    'match_scores.json': JSON.stringify({ match_scores: [{ stage_uuid: 's', stage_stagescores: [{ shtr: 'a', str: ['10.5', 4.25], proc: 2 }, { shtr: 'b', str: [9] }] }] }),
  });
  const m = P.parsePsc(z);
  assert.equal(m.shooters.length, 1);
  assert.equal(m.entries.length, 1);
  assert.equal(m.entries[0].raw, 14.75);
  assert.equal(m.entries[0].procedurals, 2);
  assert.equal(m.entries[0].shot, true);
});

test('CSV parser handles quotes, commas in fields, CRLF and BOM', () => {
  const rows = P.parseCsv('﻿name,church\r\n"Smith, Jo","Grace ""Hall"""\r\n\r\nPlain,Church\n');
  assert.deepEqual(rows, [['name', 'church'], ['Smith, Jo', 'Grace "Hall"'], ['Plain', 'Church']]);
});

test('roster CSV accepts common header spellings and dates', () => {
  const r = P.parseRosterCsv('First Name,Last Name,Team Name,SC CWP EXP\nJo,Smith,Grace,7/15/2029\nBad,Date,Grace,13/45/2029\n');
  assert.equal(r[0].name, 'Jo Smith');
  assert.equal(r[0].church, 'Grace');
  assert.equal(r[0].cwp_exp, '2029-07-15');
  assert.equal(r[1].cwp_exp, '', 'impossible dates are dropped, not guessed');
  assert.equal(r[1].bad_cwp, '13/45/2029', 'but the unreadable value is kept so the preview can flag it');
  assert.equal(r[0].bad_cwp, undefined);
});

test('normDate', () => {
  assert.equal(P.normDate('2029-7-5'), '2029-07-05');
  assert.equal(P.normDate('1/2/30'), '2030-01-02');
  assert.equal(P.normDate('2/30/2029'), '');
  assert.equal(P.normDate('soon'), '');
});

test('matchPerson: email beats name, "Last, First" works, ambiguity is refused', () => {
  const people = [{ id: 1, name: 'Jo Smith', email: 'jo@x.co' }, { id: 2, name: 'Sam Lee', email: null }, { id: 3, name: 'Sam Lee', email: null }];
  assert.equal(P.matchPerson(people, { name: 'Whatever', email: 'JO@x.co' }).person.id, 1);
  assert.equal(P.matchPerson(people, { name: 'Smith, Jo' }).person.id, 1);
  assert.equal(P.matchPerson(people, { name: ' jo  SMITH. ' }).person.id, 1);
  assert.match(P.matchPerson(people, { name: 'Sam Lee' }).reason, /Several/);
  assert.match(P.matchPerson(people, { name: 'Nobody' }).reason, /No one/);
  assert.ok(P.matchPerson(people, { name: '' }).reason);
});

test('csvCell neutralises spreadsheet formulas but keeps numbers', () => {
  assert.equal(P.csvCell('=1+1'), "'=1+1");
  assert.equal(P.csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(P.csvCell(-4.5), '-4.5');
  assert.equal(P.csvCell('a,b'), '"a,b"');
  assert.equal(P.csvCell(null), '');
});

test('import dates: PractiScore (incl. iOS double spaces) and CSV formats', () => {
  const { toSqlDate } = require('../../src/routes/imports');
  assert.equal(toSqlDate('2014-04-28 02:32:26.183'), '2014-04-28 02:32:26');
  assert.equal(toSqlDate('2014-04-28  02:32:26.183'), '2014-04-28 02:32:26');
  assert.equal(toSqlDate('2014-04-28'), '2014-04-28 12:00:00');
  assert.equal(toSqlDate('7/5/2026'), '2026-07-05 12:00:00');
  assert.equal(toSqlDate(''), null);
  assert.equal(toSqlDate('next tuesday'), null);
});
