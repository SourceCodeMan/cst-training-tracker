'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../../src/db');
const { purgeArchived } = require('../../src/retention');

test('an expired organization does not shorten a member retention window', (t) => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const org = Number(db.prepare('INSERT INTO orgs (name,join_code,archived_at) VALUES (?,?,?)')
    .run('Archived Organization', 'TEST01', '2019-06-01 00:00:00').lastInsertRowid);
  const add = db.prepare('INSERT INTO people (org_id,name,claim_code,active,archived_at) VALUES (?,?,?,?,?)');
  add.run(org, 'Recent', 'PERSON1', 0, '2025-06-01 00:00:00');
  add.run(org, 'Expired', 'PERSON2', 0, '2020-06-01 00:00:00');
  add.run(org, 'Active', 'PERSON3', 1, null);
  const find = db.prepare('SELECT active,org_id,archived_at FROM people WHERE name=?');

  assert.deepEqual(purgeArchived(db, new Date('2026-06-01T00:00:00Z')), { people: 1, orgs: 1 });
  assert.equal(db.prepare('SELECT id FROM orgs WHERE id=?').get(org), undefined);
  assert.equal(find.get('Expired'), undefined);
  assert.equal(find.get('Recent').org_id, null);
  assert.equal(find.get('Recent').active, 0);
  assert.equal(find.get('Recent').archived_at, '2025-06-01 00:00:00');
  assert.equal(find.get('Active').org_id, null);
  assert.equal(find.get('Active').active, 1);

  assert.deepEqual(purgeArchived(db, new Date('2030-06-02T00:00:00Z')), { people: 1, orgs: 0 });
  assert.equal(find.get('Recent'), undefined);
  assert.equal(find.get('Active').active, 1);
});
