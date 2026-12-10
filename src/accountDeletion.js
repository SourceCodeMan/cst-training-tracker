'use strict';
const { bad } = require('./http');

// Call within the same transaction as the account deletion because its
// foreign keys remove organization administrator memberships automatically.
function assertAccountDeletable(db, user) {
  if (user.is_admin && !db.prepare('SELECT 1 FROM users WHERE is_admin=1 AND id<>?').get(user.id)) {
    throw bad('This is the only program admin. Assign another program admin before deleting this account.');
  }
  const org = db.prepare(`
    SELECT o.name FROM org_admins a JOIN orgs o ON o.id=a.org_id
    WHERE a.user_id=? AND NOT EXISTS (
      SELECT 1 FROM org_admins replacement WHERE replacement.org_id=a.org_id AND replacement.user_id<>a.user_id
    )
    ORDER BY o.name, o.id LIMIT 1
  `).get(user.id);
  if (org) throw bad(`This account is the only admin for ${org.name}. Assign another organization admin before deleting it.`);
}

module.exports = { assertAccountDeletable };
