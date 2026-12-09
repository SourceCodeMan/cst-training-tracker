'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./db');
const { createApp } = require('./app');
const { ensureAdmin } = require('./bootstrap');

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = openDb(path.join(dataDir, 'cst.db'));
ensureAdmin(db, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

const port = Number(process.env.PORT) || 3000;
createApp({ db, secureCookies: process.env.COOKIE_SECURE === '1' }).listen(port, () => {
  console.log(`CST tracker listening on http://localhost:${port}`);
});
