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

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = openDb(path.join(dataDir, 'cst.db'));
ensureAdmin(db, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

purgeExpired(db);
purgeArchived(db);
setInterval(() => { purgeExpired(db); purgeArchived(db); }, 60 * 60 * 1000).unref();

const port = Number(process.env.PORT) || 3000;
createApp({ db, secureCookies: process.env.COOKIE_SECURE === '1', devBanner: process.env.DEV_BANNER === '1' }).listen(port, () => {
  console.log(`RangeLogix listening on http://localhost:${port}`);
});
