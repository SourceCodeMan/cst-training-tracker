'use strict';
const { hashPassword } = require('./auth');

/** Create (or promote) the first platform admin from env vars. Never overwrites an existing password. */
function ensureAdmin(db, email, password) {
  if (!email) return null;
  const existing = db.prepare('SELECT id FROM users WHERE email=?').get(email);
  if (existing) { db.prepare('UPDATE users SET is_admin=1 WHERE id=?').run(existing.id); return existing.id; }
  if (!password || password.length < 8) { console.warn('ADMIN_PASSWORD must be at least 8 characters; admin not created'); return null; }
  const r = db.prepare('INSERT INTO users (email,name,password_hash,is_admin) VALUES (?,?,?,1)').run(email, 'Admin', hashPassword(password));
  return Number(r.lastInsertRowid);
}
module.exports = { ensureAdmin };
