'use strict';
class ApiError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra || null; }
}
const bad = (msg) => new ApiError(400, msg);
const forbidden = (msg = 'Not allowed') => new ApiError(403, msg);
const notFound = (msg = 'Not found') => new ApiError(404, msg);

const audit = (db, user, action, detail) =>
  db.prepare('INSERT INTO audit_log (user_id,action,detail) VALUES (?,?,?)').run(user ? user.id : null, action, detail == null ? null : String(detail));

const getSettings = (db) => Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map((r) => [r.key, r.value]));
const scoringCfg = (db) => { const s = getSettings(db); return { procedural_seconds: Number(s.procedural_seconds), points_down_seconds: Number(s.points_down_seconds) }; };

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const toId = (v) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw bad('Invalid id'); return n; };
const optNum = (v) => (v === '' || v == null ? null : Number(v));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomCode = (len) => { const b = require('node:crypto').randomBytes(len); return [...b].map((x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join(''); };

/** Season = calendar year of the result. 'all' disables the filter. Defaults to the current year. */
const parseSeason = (v) => {
  if (v === 'all') return 'all';
  const n = Number(v);
  return Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : new Date().getUTCFullYear();
};

module.exports = { parseSeason, ApiError, bad, forbidden, notFound, audit, getSettings, scoringCfg, str, toId, optNum, EMAIL_RE, randomCode };
