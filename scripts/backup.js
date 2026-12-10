'use strict';
// Consistent online backup of the live database (safe while the server is running).
//   npm run backup            -> backups/cst-YYYY-MM-DD-HHMM.db
// Restore: stop the server, copy the backup over data/cst.db, start the server.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const outDir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
const source = path.join(dataDir, 'cst.db');
const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const out = path.join(outDir, `cst-${stamp}.db`);
// Opening read-only refuses to create a database if the source is missing.
const db = new DatabaseSync(source, { readOnly: true });
try {
  fs.mkdirSync(outDir, { recursive: true });
  db.prepare('VACUUM INTO ?').run(out);
} finally {
  db.close();
}
console.log('Backup written to', out);
