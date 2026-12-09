'use strict';
const express = require('express');
const { hashPassword, verifyPassword, createSession, destroySession, setCookie, clearCookie, requireUser, sha } = require('../auth');
const { bad, str, EMAIL_RE, randomCode, audit, getSettings } = require('../http');
const { tx } = require('../db');
const billing = require('../billing');

function meView(db, user) {
  if (!user) return null;
  const s = getSettings(db);
  let person = user.person;
  if (person) {
    const org = person.org_id ? db.prepare('SELECT id,name FROM orgs WHERE id=?').get(person.org_id) : null;
    person = { id: person.id, name: person.name, org, cwp_exp: person.cwp_exp };
  }
  // The church whose logo shows in the header: the one they shoot for, else the first one they lead.
  const brandId = (person && person.org && person.org.id) || (user.orgAdminOf[0] && user.orgAdminOf[0].id);
  const brandRow = brandId ? db.prepare('SELECT id,name,logo_updated FROM orgs WHERE id=?').get(brandId) : null;
  const brand = brandRow && brandRow.logo_updated ? { org_id: brandRow.id, name: brandRow.name, logo_url: `/api/orgs/${brandRow.id}/logo?v=${brandRow.logo_updated}` } : null;
  return {
    id: user.id, name: user.name, email: user.email, brand,
    roles: { admin: user.is_admin, scorer: !!user.is_scorer, orgAdminOf: user.orgAdminOf, participant: !!person },
    person,
    boardVisible: user.is_admin || s.board_visibility !== 'private',
    programName: s.program_name,
  };
}

module.exports = (ctx) => {
  const { db } = ctx;
  const r = express.Router();

  r.get('/me', (req, res) => {
    const s = getSettings(db);
    res.json({ user: meView(db, req.user), programName: s.program_name, publicBoard: s.board_visibility === 'public' });
  });

  r.post('/signup', (req, res) => {
    if (!ctx.signupLimiter.check(req.ip)) return res.status(429).json({ error: 'Too many sign-ups from this network. Try again later.' });
    const name = str(req.body.name, 100), email = str(req.body.email, 200).toLowerCase(), password = String(req.body.password || '');
    const code = str(req.body.code, 20).toUpperCase().replace(/\s+/g, '');
    if (!name) throw bad('Please enter your name');
    if (!EMAIL_RE.test(email)) throw bad('Please enter a valid email');
    if (password.length < 8) throw bad('Password must be at least 8 characters');
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw bad('An account with that email already exists. Try signing in.');

    let claimPerson = null, org = null, warning = null;
    if (code) {
      claimPerson = db.prepare('SELECT * FROM people WHERE claim_code=? AND user_id IS NULL').get(code) || null;
      if (!claimPerson) org = db.prepare('SELECT * FROM orgs WHERE join_code=? AND archived_at IS NULL').get(code) || null;
      if (!claimPerson && !org) throw bad('That code was not recognised. Check it, or leave it blank to join later.');
    }
    const userId = tx(db, () => {
      const u = db.prepare('INSERT INTO users (email,name,password_hash) VALUES (?,?,?)').run(email, name, hashPassword(password));
      const id = Number(u.lastInsertRowid);
      if (claimPerson) {
        db.prepare('UPDATE people SET user_id=?, email=COALESCE(email,?) WHERE id=?').run(id, email, claimPerson.id);
      } else {
        let orgId = null;
        if (org) {
          const gate = billing.canAddPeople(db, org.id);
          if (gate.ok) orgId = org.id; else warning = gate.reason + ' Your account was created without a church.';
        }
        db.prepare('INSERT INTO people (user_id,org_id,name,email,claim_code) VALUES (?,?,?,?,?)').run(id, orgId, name, email, randomCode(8));
      }
      audit(db, { id }, 'signup', email);
      return id;
    });
    const token = createSession(db, userId);
    setCookie(res, token, ctx.secureCookies);
    res.status(201).json({ ok: true, warning, ...loadMe(db, userId) });
  });

  function loadMe(dbh, userId) {
    const row = dbh.prepare('SELECT id,email,name,is_admin,is_scorer FROM users WHERE id=?').get(userId);
    const orgs = dbh.prepare('SELECT o.id,o.name FROM org_admins a JOIN orgs o ON o.id=a.org_id WHERE a.user_id=? ORDER BY o.name').all(userId);
    const person = dbh.prepare('SELECT * FROM people WHERE user_id=?').get(userId) || null;
    return { user: meView(dbh, { ...row, is_admin: !!row.is_admin, is_scorer: !!row.is_scorer, orgAdminOf: orgs, person }) };
  }

  r.post('/login', (req, res) => {
    const email = str(req.body.email, 200).toLowerCase(), password = String(req.body.password || '');
    const key = req.ip + '|' + email;
    if (ctx.loginLimiter.blocked(key)) return res.status(429).json({ error: 'Too many attempts. Wait a few minutes and try again.' });
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    // Always run a hash comparison so timing doesn't reveal whether the account exists.
    const ok = u ? verifyPassword(password, u.password_hash) : (verifyPassword(password, 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64')), false);
    if (!ok) { ctx.loginLimiter.fail(key); return res.status(401).json({ error: 'Email or password is incorrect' }); }
    ctx.loginLimiter.clear(key);
    const token = createSession(db, u.id);
    setCookie(res, token, ctx.secureCookies);
    res.json({ ok: true, ...loadMe(db, u.id) });
  });

  r.post('/logout', (req, res) => {
    destroySession(db, req.sessionToken);
    clearCookie(res);
    res.json({ ok: true });
  });

  r.post('/password', requireUser, (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    if (!verifyPassword(String(req.body.current || ''), u.password_hash)) throw bad('Current password is incorrect');
    const np = String(req.body.next || '');
    if (np.length < 8) throw bad('New password must be at least 8 characters');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(np), u.id);
    // Sign out other devices.
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
    const token = createSession(db, u.id);
    setCookie(res, token, ctx.secureCookies);
    res.json({ ok: true });
  });

  // A church admin / admin who isn't on the roster can add themselves as a participant.
  r.post('/participant', requireUser, (req, res) => {
    if (req.user.person) return res.json({ ok: true, ...loadMe(db, req.user.id) });
    db.prepare('INSERT INTO people (user_id,name,email,claim_code) VALUES (?,?,?,?)').run(req.user.id, req.user.name, req.user.email, randomCode(8));
    res.status(201).json({ ok: true, ...loadMe(db, req.user.id) });
  });

  // One-time reset link made by an admin (no email service yet). The token is only stored hashed.
  r.get('/reset/:token', (req, res) => {
    const row = db.prepare('SELECT r.*,u.email FROM password_resets r JOIN users u ON u.id=r.user_id WHERE token_hash=?').get(sha(String(req.params.token)));
    if (!row || row.used_at || row.expires_at < new Date().toISOString()) return res.status(400).json({ error: 'This reset link has expired or was already used. Ask for a new one.' });
    res.json({ email: row.email });
  });
  r.post('/reset', (req, res) => {
    const token = String(req.body.token || ''), password = String(req.body.password || '');
    if (!ctx.loginLimiter.check('reset|' + req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    const row = db.prepare('SELECT * FROM password_resets WHERE token_hash=?').get(sha(token));
    if (!row || row.used_at || row.expires_at < new Date().toISOString()) throw bad('This reset link has expired or was already used. Ask for a new one.');
    if (password.length < 8) throw bad('Password must be at least 8 characters');
    tx(db, () => {
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(password), row.user_id);
      db.prepare("UPDATE password_resets SET used_at=datetime('now') WHERE token_hash=?").run(row.token_hash);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.user_id);
      audit(db, { id: row.user_id }, 'password.reset', '');
    });
    setCookie(res, createSession(db, row.user_id), ctx.secureCookies);
    res.json({ ok: true, ...loadMe(db, row.user_id) });
  });

  // A participant who signed up without a code can join a church later.
  r.post('/join', requireUser, (req, res) => {
    const code = str(req.body.code, 20).toUpperCase().replace(/\s+/g, '');
    const person = req.user.person;
    if (!person) throw bad('Add yourself as a participant first');
    if (person.org_id) throw bad('You are already on a church roster. Ask the program admin to move you.');
    const org = db.prepare('SELECT * FROM orgs WHERE join_code=? AND archived_at IS NULL').get(code);
    if (!org) throw bad('That join code was not recognised');
    const gate = billing.canAddPeople(db, org.id);
    if (!gate.ok) throw bad(gate.reason);
    db.prepare('UPDATE people SET org_id=? WHERE id=?').run(org.id, person.id);
    audit(db, req.user, 'org.join', org.id);
    res.json({ ok: true, ...loadMe(db, req.user.id) });
  });

  // Delete my login. Training records stay with the program (unlinked from the account).
  r.post('/delete-account', requireUser, (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    if (!verifyPassword(String(req.body.password || ''), u.password_hash)) throw bad('Password is incorrect');
    if (u.is_admin && db.prepare('SELECT COUNT(*) c FROM users WHERE is_admin=1').get().c <= 1) throw bad('You are the only admin. Make someone else an admin first.');
    tx(db, () => {
      audit(db, req.user, 'user.delete_self', u.email);
      db.prepare('DELETE FROM users WHERE id=?').run(u.id);
    });
    clearCookie(res);
    res.json({ ok: true });
  });

  return r;
};
