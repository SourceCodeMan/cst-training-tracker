'use strict';
// Usage: npm run create-admin -- you@example.com 'a-long-password'
const path = require('node:path');
const { openDb } = require('../src/db');
const { ensureAdmin } = require('../src/bootstrap');
const [email, password] = process.argv.slice(2);
if (!email) { console.error('Usage: npm run create-admin -- <email> <password>'); process.exit(1); }
const db = openDb(path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'cst.db'));
const id = ensureAdmin(db, email, password);
console.log(id ? `Admin ready: ${email}` : 'Admin not created (password must be 8+ characters)');
