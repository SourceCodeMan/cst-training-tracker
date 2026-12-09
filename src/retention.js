'use strict';
// Data retention: archived people and churches are kept for RETENTION_YEARS, then removed for good.
// Archiving happens when an admin "deletes" someone with history, or a church stops attending.
const { tx, RETENTION_YEARS } = require('./db');

function purgeArchived(db, now = new Date()) {
  const cutoff = new Date(now); cutoff.setFullYear(cutoff.getFullYear() - RETENTION_YEARS);
  const c = cutoff.toISOString().slice(0, 19).replace('T', ' ');
  let people = 0, orgs = 0;
  tx(db, () => {
    // People archived long enough ago go with their scores (results cascade). An account holder keeps their login.
    people = Number(db.prepare('DELETE FROM people WHERE archived_at IS NOT NULL AND archived_at < ?').run(c).changes);
    const old = db.prepare('SELECT id FROM orgs WHERE archived_at IS NOT NULL AND archived_at < ?').all(c);
    for (const o of old) {
      db.prepare('DELETE FROM people WHERE org_id=? AND active=0').run(o.id); // their history is past retention too
      db.prepare('UPDATE people SET org_id=NULL WHERE org_id=?').run(o.id); // anyone still active becomes Independent
      db.prepare('DELETE FROM orgs WHERE id=?').run(o.id);
      orgs++;
    }
  });
  return { people, orgs };
}
module.exports = { purgeArchived };
