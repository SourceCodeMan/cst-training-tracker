'use strict';
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`This app needs Node.js 22.13 or newer (you have ${process.versions.node}). Install the current LTS from https://nodejs.org and try again.`);
  process.exit(1);
}
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./db');
const { createApp } = require('./app');
const { ensureAdmin } = require('./bootstrap');
const { purgeExpired } = require('./auth');
const { purgeArchived } = require('./retention');
const { dailyBackup } = require('./autoBackup');

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = openDb(path.join(dataDir, 'cst.db'));
ensureAdmin(db, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

// The backup comes first, so a copy exists before anything is purged. A failed backup must not stop the site.
function housekeeping() {
  try { dailyBackup(db, path.join(dataDir, 'backups')); } catch (e) { console.error('Daily backup failed:', e.message); }
  purgeExpired(db);
  purgeArchived(db);
}
housekeeping();
setInterval(housekeeping, 60 * 60 * 1000).unref();

const port = Number(process.env.PORT) || 3000;
createApp({ db, secureCookies: process.env.COOKIE_SECURE === '1', devBanner: process.env.DEV_BANNER === '1' }).listen(port, () => {
  console.log(`RangeLogix listening on http://localhost:${port}`);
});
