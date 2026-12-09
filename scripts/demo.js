'use strict';
// One command to try the site with fictional data, on Windows, macOS or Linux:
//   npm run demo      -> http://localhost:3000, password "demo-password"
// Uses ./data-demo (never your real ./data). Delete that folder to start over.
const fs = require('node:fs');
const path = require('node:path');
process.env.DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data-demo');
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
const { openDb } = require('../src/db');
const { seedDemo } = require('./seed-demo');
const db = openDb(path.join(process.env.DATA_DIR, 'cst.db'));
if (!db.prepare('SELECT COUNT(*) n FROM users').get().n) seedDemo(db);
db.close();
console.log('Demo logins (password "demo-password"): admin@example.test, church@example.test, shooter@example.test');
require('../src/server');
