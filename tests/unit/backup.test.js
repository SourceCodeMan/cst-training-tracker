'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { openDb } = require('../../src/db');

test('backup script produces a complete, openable copy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-bk-'));
  const db = openDb(path.join(dir, 'cst.db'));
  db.prepare("INSERT INTO orgs (name,join_code) VALUES ('Backup Church','BK0001')").run();
  db.close();
  execFileSync(process.execPath, ['--no-warnings', path.join(__dirname, '..', '..', 'scripts', 'backup.js')], { env: { ...process.env, DATA_DIR: dir, BACKUP_DIR: path.join(dir, 'out') } });
  const [file] = fs.readdirSync(path.join(dir, 'out'));
  const copy = openDb(path.join(dir, 'out', file));
  assert.equal(copy.prepare('SELECT name FROM orgs').get().name, 'Backup Church');
  copy.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
