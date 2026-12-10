'use strict';
// The app is RangeLogix. Databases still on an old default name move to it; a name an admin chose stays.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../../src/db');

const nameOf = (db) => db.prepare("SELECT value FROM settings WHERE key='program_name'").get().value;

test('a new database is named RangeLogix', () => {
  assert.equal(nameOf(openDb()), 'RangeLogix');
});

for (const [stored, expected] of [
  ['Safety Team Training Program', 'RangeLogix'],
  ['Church Safety Team Training Program', 'RangeLogix'],
  ['Northside Range Program', 'Northside Range Program'],
]) {
  test(`program name "${stored}" becomes "${expected}" on upgrade`, () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rlx-name-')), 'x.db');
    const a = openDb(file);
    a.prepare("UPDATE settings SET value=? WHERE key='program_name'").run(stored);
    a.close();
    const b = openDb(file);
    assert.equal(nameOf(b), expected);
    b.close();
  });
}
