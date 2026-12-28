'use strict';
const crypto = require('node:crypto');
const express = require('express');
const { hashPassword, verifyPassword, createSession, destroySession, setCookie, clearCookie, requireUser, sha } = require('../auth');
const { bad, str, EMAIL_RE, randomCode, audit, getSettings } = require('../http');
const { tx, TERMS_VERSION } = require('../db');
const billing = require('../billing');
const realm = require('../realm');
const { assertAccountDeletable } = require('../accountDeletion');

const VIEW_ROLES = ['admin', 'instructor', 'leader', 'officer', 'shooter'];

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
  // Sessions this user can see, newest first, with what they do in each.
  const staff = new Set(realm.staffSessionIds(db, user, 'any')), runs = new Set(realm.staffSessionIds(db, user, 'instructor'));
  const ids = realm.visibleSessionIds(db, user);
  const sessions = ids.length ? db.prepare(`SELECT s.id,s.name,s.starts_on,s.ends_on,s.archived_at,s.owner_user_id,u.name AS owner_name,u.business_name
    FROM training_sessions s LEFT JOIN users u ON u.id=s.owner_user_id WHERE s.id IN (${ids.map(() => '?').join(',')}) ORDER BY COALESCE(s.starts_on,s.created_at) DESC, s.id DESC`).all(...ids)
    .map((x) => ({ id: x.id, name: x.name, starts_on: x.starts_on, ends_on: x.ends_on, archived: !!x.archived_at, instructor: x.business_name || x.owner_name || 'Program',
      role: runs.has(x.id) ? 'instructor' : staff.has(x.id) ? 'officer' : 'member' })) : [];
  return {
    id: user.id, name: user.name, email: user.email, brand, business_name: user.business_name || null,
    roles: { admin: user.is_admin, instructor: !!user.is_instructor || user.is_admin, ownInstructor: !!user.is_instructor, scorer: user.is_admin || staff.size > 0, orgAdminOf: user.orgAdminOf, participant: !!person },
    viewRole: user.view_role || null,
    person,
    sessions,
    boardVisible: user.is_admin || sessions.length > 0,
    programName: s.program_name,
  };
}

module.exports = (ctx) => {
  const { db } = ctx;
  const r = express.Router();

  r.get('/me', (req, res) => {
    const s = getSettings(db);
    res.json({ user: meView(db, req.user), programName: s.program_name, publicBoard: false, emailReset: ctx.mailer.enabled });
  });

  r.post('/signup', (req, res) => {
    if (!ctx.signupLimiter.check(req.ip)) return res.status(429).json({ error: 'Too many sign-ups from this network. Try again later.' });
    const name = str(req.body.name, 100), email = str(req.body.email, 200).toLowerCase(), password = String(req.body.password || '');
    const code = str(req.body.code, 20).toUpperCase().replace(/\s+/g, '');
    const role = ['leader', 'instructor'].includes(req.body.role) ? req.body.role : 'shooter';
    if (!name) throw bad('Please enter your name');
    if (!EMAIL_RE.test(email)) throw bad('Please enter a valid email');
    if (password.length < 8) throw bad('Password must be at least 8 characters');
    if (!req.body.accept_terms) throw bad('Please agree to the Terms of Use and Privacy Policy to create an account');
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw bad('An account with that email already exists. Try signing in.');

    let claimPerson = null, org = null, warning = null, newOrgName = null;
    if (role === 'leader') newOrgName = checkNewOrgName(req.body.org_name);
    const business = role === 'instructor' ? (str(req.body.business_name, 100) || null) : null;
    if (role === 'shooter' && code) {
      claimPerson = db.prepare('SELECT * FROM people WHERE claim_code=? AND user_id IS NULL').get(code) || null;
      if (!claimPerson) org = db.prepare('SELECT * FROM orgs WHERE join_code=? AND archived_at IS NULL').get(code) || null;
      if (!claimPerson && !org) throw bad('That code was not recognised. Check it, or leave it blank to join later.');
    }
    const userId = tx(db, () => {
      const u = db.prepare("INSERT INTO users (email,name,password_hash,terms_accepted_at,terms_version) VALUES (?,?,?,datetime('now'),?)").run(email, name, hashPassword(password), TERMS_VERSION);
      const id = Number(u.lastInsertRowid);
      if (claimPerson) {
        db.prepare('UPDATE people SET user_id=?, email=COALESCE(email,?) WHERE id=?').run(id, email, claimPerson.id);
      } else if (newOrgName) {
        const orgId = createOrgFor(id, newOrgName);
        db.prepare('INSERT INTO people (user_id,org_id,name,email,claim_code) VALUES (?,?,?,?,?)').run(id, orgId, name, email, randomCode(8));
      } else if (role === 'instructor') {
        makeInstructor(id, business);
      } else {
        let orgId = null;
        if (org) {
          const gate = billing.canAddPeople(db, org.id);
          if (gate.ok) orgId = org.id; else warning = gate.reason + ' Your account was created without an organization.';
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
    const row = dbh.prepare('SELECT id,email,name,is_admin,is_scorer,is_instructor,business_name,view_role FROM users WHERE id=?').get(userId);
    const orgs = dbh.prepare('SELECT o.id,o.name FROM org_admins a JOIN orgs o ON o.id=a.org_id WHERE a.user_id=? ORDER BY o.name').all(userId);
    const person = dbh.prepare('SELECT * FROM people WHERE user_id=?').get(userId) || null;
    return { user: meView(dbh, { ...row, is_admin: !!row.is_admin, is_scorer: !!row.is_scorer, is_instructor: !!row.is_instructor, orgAdminOf: orgs, person }) };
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
    db.prepare('DELETE FROM password_resets WHERE user_id=?').run(u.id); // links sent earlier stop working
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

  // "Forgot password": email a one-time link, valid 1 hour. The answer is the same whether or not the account
  // exists, and is sent before the email goes out, so neither the text nor the timing gives it away.
  r.post('/forgot', (req, res) => {
    if (!ctx.mailer.enabled) return res.status(503).json({ error: 'Password reset by email is not switched on yet. Ask the program admin for a reset link.' });
    const email = str(req.body.email, 200).toLowerCase();
    if (!EMAIL_RE.test(email)) throw bad('Please enter a valid email');
    if (!ctx.forgotLimiter.check(req.ip)) return res.status(429).json({ error: 'Too many requests. Try again in an hour.' });
    res.json({ ok: true });
    const u = db.prepare('SELECT id,name,email FROM users WHERE email=?').get(email);
    if (!u || !ctx.forgotEmailLimiter.check(email)) return;
    const token = crypto.randomBytes(24).toString('base64url');
    // Earlier links (an admin's too) keep working until one is used, so a stranger asking can't cancel them.
    db.prepare('INSERT INTO password_resets (token_hash,user_id,created_by,expires_at) VALUES (?,?,NULL,?)').run(sha(token), u.id, new Date(Date.now() + 36e5).toISOString());
    audit(db, u, 'password.forgot', '');
    ctx.mailer.sendPasswordReset({ to: u.email, name: u.name, token, programName: getSettings(db).program_name })
      .catch((e) => console.error('Password reset email failed:', e.message));
  });

  // One-time reset link, emailed or made by an admin. The token is only stored hashed.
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
      db.prepare('DELETE FROM password_resets WHERE user_id=? AND token_hash<>?').run(row.user_id, row.token_hash);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.user_id);
      audit(db, { id: row.user_id }, 'password.reset', '');
    });
    setCookie(res, createSession(db, row.user_id), ctx.secureCookies);
    res.json({ ok: true, ...loadMe(db, row.user_id) });
  });

  /** A church or team name for a new leader: required, and not one that already exists. */
  function checkNewOrgName(raw) {
    const n = str(raw, 100);
    if (!n) throw bad('Enter the name of your organization');
    const taken = db.prepare('SELECT archived_at FROM orgs WHERE name=?').get(n);
    if (taken && taken.archived_at) throw bad(`${n} was set up here before and is archived. Ask the program admin to restore it.`);
    if (taken) {
      throw bad(`${n} is already set up here. Ask one of its leaders to add you as an admin, or sign up as a shooter with its join code.`);
    }
    return n;
  }
  function createOrgFor(userId, orgName) {
    const ins = db.prepare('INSERT INTO orgs (name,join_code,instructor_code) VALUES (?,?,?)').run(orgName, randomCode(6), 'I' + randomCode(6));
    const orgId = Number(ins.lastInsertRowid);
    db.prepare('INSERT INTO org_admins (user_id,org_id) VALUES (?,?)').run(userId, orgId);
    audit(db, { id: userId }, 'org.self_create', orgName);
    return orgId;
  }
  /** An instructor runs their own sessions; they see nothing until a church enrolls in one. */
  function makeInstructor(userId, business) {
    db.prepare('UPDATE users SET is_instructor=1, business_name=COALESCE(?,business_name) WHERE id=?').run(business, userId);
    audit(db, { id: userId }, 'instructor.self', business || '');
  }

  // A signed-in user starts their own church or team and becomes its leader.
  r.post('/start-org', requireUser, (req, res) => {
    const n = checkNewOrgName(req.body.name);
    const orgId = tx(db, () => {
      const id = createOrgFor(req.user.id, n);
      const person = req.user.person;
      if (person && !person.org_id) db.prepare('UPDATE people SET org_id=? WHERE id=?').run(id, person.id);
      return id;
    });
    res.status(201).json({ ok: true, org_id: orgId, ...loadMe(db, req.user.id) });
  });
  // A signed-in user becomes an instructor, to run their own sessions.
  r.post('/instructor', requireUser, (req, res) => {
    makeInstructor(req.user.id, str(req.body.business_name, 100) || null);
    res.json({ ok: true, ...loadMe(db, req.user.id) });
  });

  // "Viewing as": the role this person is acting in right now. Only changes what the app shows them;
  // every permission check still uses the roles they actually hold. Empty = all of their roles.
  r.post('/view-role', requireUser, (req, res) => {
    const role = req.body.role == null || req.body.role === '' ? null : String(req.body.role);
    if (role !== null && !VIEW_ROLES.includes(role)) throw bad('Unknown role');
    db.prepare('UPDATE users SET view_role=? WHERE id=?').run(role, req.user.id);
    res.json({ ok: true, viewRole: role });
  });

  // A participant who signed up without a code can join a church later.
  r.post('/join', requireUser, (req, res) => {
    const code = str(req.body.code, 20).toUpperCase().replace(/\s+/g, '');
    const person = req.user.person;
    if (!person) throw bad('Add yourself as a participant first');
    if (person.org_id) throw bad('You are already on an organization’s roster. Leave it from your profile first.');
    const org = db.prepare('SELECT * FROM orgs WHERE join_code=? AND archived_at IS NULL').get(code);
    if (!org) throw bad('That join code was not recognised');
    const gate = billing.canAddPeople(db, org.id);
    if (!gate.ok) throw bad(gate.reason);
    db.prepare('UPDATE people SET org_id=? WHERE id=?').run(org.id, person.id);
    db.prepare('DELETE FROM roster_invites WHERE org_id=? AND person_id=?').run(org.id, person.id);
    audit(db, req.user, 'org.join', org.id);
    res.json({ ok: true, ...loadMe(db, req.user.id) });
  });

  // Delete my login. Training records stay with the program (unlinked from the account).
  r.post('/delete-account', requireUser, (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    if (!verifyPassword(String(req.body.password || ''), u.password_hash)) throw bad('Password is incorrect');
    tx(db, () => {
      assertAccountDeletable(db, u);
      audit(db, req.user, 'user.delete_self', u.email);
      db.prepare('DELETE FROM users WHERE id=?').run(u.id);
    });
    clearCookie(res);
    res.json({ ok: true });
  });

  return r;
};
