'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../src/scoring');

const time = { key: 'a2', kind: 'time', pass_value: 50, perfect_value: 35 };
const pair = { key: 'ro', kind: 'pair', pass_value: 25, pass_value2: null, perfect_value: 25, perfect_value2: 25 };
const check = { key: 'x', kind: 'check' };

test('computeFinal adds 3s per procedural and 1s per point down by default', () => {
  assert.equal(S.computeFinal(40, 0, 0), 40);
  assert.equal(S.computeFinal(40.5, 2, 3), 49.5);
  assert.equal(S.computeFinal(40, 1, 0, { procedural_seconds: 5 }), 45);
  assert.equal(S.computeFinal(10.005, 0, 0), 10.01, 'rounds to hundredths');
  assert.equal(S.computeFinal(0.1 + 0.2, 0, 0), 0.3, 'no float noise');
});

test('bestResult: lowest time, highest pair, ignores junk', () => {
  assert.equal(S.bestResult(time, [{ value: 50 }, { value: 40 }, { value: 45 }]).value, 40);
  assert.equal(S.bestResult(time, []), null);
  assert.equal(S.bestResult(time, [{ value: null }]), null);
  assert.deepEqual(S.bestResult(pair, [{ value: 24, value2: 24 }, { value: 25, value2: 10 }, { value: 25, value2: 20 }]), { value: 25, value2: 20 });
  assert.equal(S.bestResult(pair, [{ value: 25, value2: null }, { value: 25, value2: 3 }]).value2, 3, 'a recorded A-zone beats none');
});

test('cellStatus: perfect > pass > none, explicit qualified wins over thresholds', () => {
  assert.equal(S.cellStatus(time, { value: 34 }), 'perfect');
  assert.equal(S.cellStatus(time, { value: 50 }), 'pass');
  assert.equal(S.cellStatus(time, { value: 50.01 }), null);
  assert.equal(S.cellStatus(time, { value: 60, qualified: 1 }), 'pass');
  assert.equal(S.cellStatus(time, { value: 45, qualified: 0 }), null);
  assert.equal(S.cellStatus({ kind: 'time' }, { value: 1 }), null, 'no thresholds, no colour');
  assert.equal(S.cellStatus(pair, { value: 25, value2: 25 }), 'perfect');
  assert.equal(S.cellStatus(pair, { value: 25, value2: 12 }), 'pass');
  assert.equal(S.cellStatus(pair, { value: 25, value2: null }), 'pass');
  assert.equal(S.cellStatus(pair, { value: 24, value2: 24 }), null);
  assert.equal(S.cellStatus(check, { value: 1 }), 'pass');
  assert.equal(S.cellStatus(time, null), null);
});

test('goalMet handles no goal, no result, time and pair goals', () => {
  assert.equal(S.goalMet(time, { value: 40 }, null), null);
  assert.equal(S.goalMet(time, null, { value: 40 }), false);
  assert.equal(S.goalMet(time, { value: 40 }, { value: 40 }), true, 'equal counts as met');
  assert.equal(S.goalMet(time, { value: 40.01 }, { value: 40 }), false);
  assert.equal(S.goalMet(pair, { value: 25, value2: 20 }, { value: 25, value2: 22 }), false);
  assert.equal(S.goalMet(pair, { value: 25, value2: 23 }, { value: 25, value2: 22 }), true);
  assert.equal(S.goalMet(pair, { value: 25, value2: null }, { value: 25, value2: 22 }), false);
});

const items = [time, pair];
const people = [{ id: 1, name: 'Zed', org_id: 1 }, { id: 2, name: 'Amy', org_id: 1 }, { id: 3, name: 'Bo', org_id: null }, { id: 4, name: 'Cal', org_id: 1 }];
const results = [
  { id: 1, person_id: 1, item_key: 'a2', value: 40 }, { id: 2, person_id: 1, item_key: 'a2', value: 45 },
  { id: 3, person_id: 2, item_key: 'a2', value: 40 }, { id: 4, person_id: 3, item_key: 'a2', value: 30 },
  { id: 5, person_id: 4, item_key: 'ro', value: 25, value2: 20 },
];

test('buildBoard + sortRows: best first, ties by name, blanks last in both directions', () => {
  const rows = S.buildBoard({ people, items, results, personGoals: [{ person_id: 1, item_key: 'a2', value: 42 }], orgGoals: [{ org_id: 1, item_key: 'a2', value: 39 }] });
  const zed = rows.find((r) => r.name === 'Zed');
  assert.equal(zed.cells.a2.attempts, 2);
  assert.equal(zed.cells.a2.goalMet, true);
  assert.equal(zed.cells.a2.orgGoalMet, false);
  assert.equal(rows.find((r) => r.name === 'Bo').cells.a2.orgGoal, null, 'independent people have no church goal');
  assert.deepEqual(S.sortRows(rows, items, 'a2', 'asc').map((r) => r.name), ['Bo', 'Amy', 'Zed', 'Cal']);
  assert.deepEqual(S.sortRows(rows, items, 'a2', 'desc').map((r) => r.name), ['Amy', 'Zed', 'Bo', 'Cal']); // ties stay alphabetical
  assert.deepEqual(S.sortRows(rows, items, 'ro', 'asc').map((r) => r.name)[0], 'Cal');
  assert.deepEqual(S.sortRows(rows, items, 'name', 'asc').map((r) => r.name), ['Amy', 'Bo', 'Cal', 'Zed']);
});

test('summarize counts totals, passing, goal and averages', () => {
  const rows = S.buildBoard({ people, items, results });
  const sum = S.summarize(rows, items, (k) => (k === 'a2' ? { value: 40 } : null));
  assert.equal(sum.a2.total, 4);
  assert.equal(sum.a2.withResult, 3);
  assert.equal(sum.a2.meetingGoal, 3); // 40, 40, 30 all <= 40
  assert.equal(sum.a2.avg, 36.67);
  assert.equal(sum.a2.best, 30);
  assert.equal(sum.ro.meetingGoal, null);
  assert.equal(S.summarize([], items).a2.avg, null);
});

test('normalizeResultInput', () => {
  const cfg = { procedural_seconds: 3, points_down_seconds: 1 };
  assert.equal(S.normalizeResultInput(time, { raw_time: '40.5', procedurals: '1', points_down: '2' }, cfg).data.value, 45.5);
  assert.equal(S.normalizeResultInput(time, { value: 41.234 }, cfg).data.value, 41.23);
  for (const bad of [{}, { raw_time: 0 }, { raw_time: 'abc' }, { raw_time: 10, procedurals: -1 }, { raw_time: 10, points_down: 1.5 }, { value: 5000 }]) {
    assert.ok(S.normalizeResultInput(time, bad, cfg).error, JSON.stringify(bad));
  }
  assert.deepEqual(S.normalizeResultInput(pair, { value: '25', value2: '' }, cfg).data, { value: 25, value2: null, raw_time: null, procedurals: null, points_down: null });
  assert.ok(S.normalizeResultInput(pair, { value: 30.5 }, cfg).error);
  assert.ok(S.normalizeResultInput(pair, { value: 20, value2: -1 }, cfg).error);
  assert.equal(S.normalizeResultInput(check, {}, cfg).data.value, 1);
});

test('cwpStatus: expired, expiring within the warning window, ok, none', () => {
  assert.equal(S.cwpStatus('2026-01-01', '2026-06-01'), 'expired');
  assert.equal(S.cwpStatus('2026-06-01', '2026-06-01'), 'expiring', 'expires today is still valid but expiring');
  assert.equal(S.cwpStatus('2026-07-31', '2026-06-01', 60), 'expiring');
  assert.equal(S.cwpStatus('2026-08-01', '2026-06-01', 60), 'ok');
  assert.equal(S.cwpStatus(null, '2026-06-01'), null);
});
