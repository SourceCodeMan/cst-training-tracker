'use strict';
// Upgrading a live database must never lose data. Build a DB at every older schema version,
// put data in it, then open it with the current code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDb, MIGRATIONS } = require('../../src/db');

for (let v = 1; v < MIGRATIONS.length; v++) {
  test(`upgrade from schema v${v} keeps users, people and results`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-mig-'));
    const file = path.join(dir, 'old.db');
    const old = new DatabaseSync(file);
    old.exec('CREATE TABLE schema_version (v INTEGER NOT NULL); INSERT INTO schema_version VALUES (0);');
    for (let i = 0; i < v; i++) {
      const m = MIGRATIONS[i];
      if (typeof m === 'string') { old.exec(m); continue; }
      if (m.fkOff) old.exec('PRAGMA foreign_keys=OFF');
      old.exec(m.sql);
      if (m.fkOff) old.exec('PRAGMA foreign_keys=ON');
    }
    old.prepare('UPDATE schema_version SET v=?').run(v);
    old.exec(`INSERT INTO users (email,name,password_hash) VALUES ('old@example.com','Old','x');
      INSERT INTO orgs (name,join_code) VALUES ('Old Church','ABC123');
      INSERT INTO people (org_id,name,claim_code) VALUES (1,'Old Shooter','CLAIM001');
      INSERT INTO items (key,name,kind) VALUES ('a2','A2','time');
      INSERT INTO results (person_id,item_key,value) VALUES (1,'a2',42.5);`);
    old.close();

    const db = openDb(file);
    assert.equal(db.prepare('SELECT v FROM schema_version').get().v, MIGRATIONS.length);
    assert.equal(db.prepare('SELECT name FROM users').get().name, 'Old');
    assert.equal(db.prepare('SELECT value FROM results').get().value, 42.5);
    assert.equal(db.prepare('SELECT is_scorer FROM users').get().is_scorer, 0);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM items').get().c, 1, 'existing items are not re-seeded');
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('opening an up-to-date database twice is a no-op', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-mig-'));
  const file = path.join(dir, 'x.db');
  openDb(file).close();
  const db = openDb(file);
  assert.equal(db.prepare('SELECT v FROM schema_version').get().v, MIGRATIONS.length);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
