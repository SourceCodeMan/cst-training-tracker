'use strict';
// Nightly copy of the database, made by the running server: <data>/backups/daily-YYYY-MM-DD.db.
// Restore: stop the server, copy the chosen file over cst.db (and remove cst.db-wal / cst.db-shm), start it.
const fs = require('node:fs');
const path = require('node:path');

const KEEP = 14;
const NAME = /^daily-\d{4}-\d{2}-\d{2}\.db$/;

/** Make today's backup unless it exists, then drop all but the newest KEEP daily ones. Returns the new file or null. */
function dailyBackup(db, dir, now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const file = path.join(dir, `daily-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.db`);
  if (fs.existsSync(file)) return null;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Written under another name first, so a crash or a full disk never leaves a half-made file that looks finished.
  const tmp = file + '.tmp';
  fs.rmSync(tmp, { force: true });
  db.prepare('VACUUM INTO ?').run(tmp);
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  for (const old of fs.readdirSync(dir).filter((f) => NAME.test(f)).sort().slice(0, -KEEP)) fs.rmSync(path.join(dir, old));
  return file;
}

module.exports = { dailyBackup, KEEP };
