'use strict';
const crypto = require('node:crypto');

const COOKIE = 'cst_session';
const SESSION_DAYS = 30;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
function verifyPassword(password, stored) {
  const [alg, saltB64, keyB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').run(sha(token), userId, exp);
  return token;
}
function destroySession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(token));
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const raw = part.slice(i + 1).trim();
    try { out[part.slice(0, i).trim()] = decodeURIComponent(raw); } catch { out[part.slice(0, i).trim()] = raw; } // someone else's odd cookie must not break the site
  }
  return out;
}

function setCookie(res, token, secure) {
  const maxAge = SESSION_DAYS * 86400;
  res.append('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}
function clearCookie(res) {
  res.append('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

/** Load req.user (or null) from the session cookie. */
function sessionMiddleware(db) {
  return (req, _res, next) => {
    req.user = null;
    const token = parseCookies(req.headers.cookie)[COOKIE];
    req.sessionToken = token || null;
    if (token) {
      const row = db.prepare(`SELECT u.id,u.email,u.name,u.is_admin,u.is_scorer,u.is_instructor,u.business_name,u.view_role,s.expires_at FROM sessions s
        JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`).get(sha(token));
      if (row && row.expires_at > new Date().toISOString()) {
        const orgs = db.prepare('SELECT o.id,o.name FROM org_admins a JOIN orgs o ON o.id=a.org_id WHERE a.user_id=? ORDER BY o.name').all(row.id);
        const person = db.prepare('SELECT * FROM people WHERE user_id=?').get(row.id) || null;
        req.user = { id: row.id, email: row.email, name: row.name, is_admin: !!row.is_admin, is_scorer: !!row.is_scorer, is_instructor: !!row.is_instructor, business_name: row.business_name, view_role: row.view_role, orgAdminOf: orgs, person };
      }
    }
    next();
  };
}

const requireUser = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please sign in' }));
const requireAdmin = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  return req.user.is_admin ? next() : res.status(403).json({ error: 'Admins only' });
};

/** Range officers record scores at the range; admins can too. */
const requireScorer = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  if (req.user.is_admin) return next();
  const db = req.app.locals.ctx.db;
  const staff = require('./realm').staffSessionIds(db, req.user).length > 0;
  return staff ? next() : res.status(403).json({ error: 'Only instructors and range officers of a session can do this' });
};
const purgeExpired = (db) => {
  const now = new Date().toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(now);
};

const isOrgAdmin = (user, orgId) => !!user && (user.is_admin || user.orgAdminOf.some((o) => o.id === Number(orgId)));

/** Tiny in-memory limiter (per process). Good enough for v1; swap for a shared store when scaled out. */
function rateLimiter({ max, windowMs }) {
  const hits = new Map();
  return {
    check(key) {
      const now = Date.now();
      const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
      if (arr.length >= max) { hits.set(key, arr); return false; }
      arr.push(now); hits.set(key, arr); return true;
    },
    // Failure-only counting (for logins): successful sign-ins never lock anyone out.
    blocked(key) { const now = Date.now(); const arr = (hits.get(key) || []).filter((t) => now - t < windowMs); hits.set(key, arr); return arr.length >= max; },
    fail(key) { const arr = hits.get(key) || []; arr.push(Date.now()); hits.set(key, arr); },
    clear(key) { hits.delete(key); },
    reset() { hits.clear(); },
  };
}

module.exports = { requireScorer, purgeExpired, sha, hashPassword, verifyPassword, createSession, destroySession, sessionMiddleware, setCookie, clearCookie, requireUser, requireAdmin, isOrgAdmin, rateLimiter, COOKIE };
