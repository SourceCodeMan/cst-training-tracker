'use strict';
const express = require('express');
const { requireAdmin, requireScorer, sha } = require('../auth');
const { bad, notFound, str, toId, optNum, audit, getSettings, scoringCfg, EMAIL_RE, randomCode, ApiError } = require('../http');
const { normalizeResultInput } = require('../scoring');
const { tx, RETENTION_YEARS } = require('../db');
const { occursOn, localDate, inSeason, NOT_IN_SEASON } = require('./classes').helpers;
const billing = require('../billing');
const { normDate } = require('../practiscore');
const { permitInfo } = require('../boardData');
const realm = require('../realm');
const { assertAccountDeletable } = require('../accountDeletion');

module.exports = (ctx) => {
  const { db } = ctx;
  const now = () => (ctx.now ? ctx.now() : new Date());
  const r = express.Router();
  // Range officers (scorers) get the range-day endpoints; everything else is admin-only.
  const SCORER_ROUTES = [['POST', /^\/results$/], ['GET', /^\/results$/], ['PATCH', /^\/results\/\d+$/], ['DELETE', /^\/results\/\d+$/],
    ['GET', /^\/people$/], ['POST', /^\/people$/], ['GET', /^\/items$/], ['GET', /^\/settings$/], ['GET', /^\/orgs-list$/]];
  r.use((req, res, next) => (SCORER_ROUTES.some(([m, re]) => m === req.method && re.test(req.path)) ? requireScorer : requireAdmin)(req, res, next));
  // A run can be changed by whoever entered it, the session's instructors, or the admin.
  const ownOrAdmin = (req, row) => {
    if (req.user.is_admin || row.recorded_by === req.user.id) return;
    if (row.session_id && realm.canRunSession(db, req.user, row.session_id)) return;
    throw new ApiError(403, 'Range officers can only change runs they entered');
  };
  // Range Entry for non-admins covers only the sessions they help run, and the people in them.
  const staffIds = (req) => realm.staffSessionIds(db, req.user);

  r.get('/orgs-list', (req, res) => {
    const rows = db.prepare(`SELECT id,name,archived_at FROM orgs ${req.query.all ? '' : 'WHERE archived_at IS NULL'} ORDER BY name`).all();
    if (req.user.is_admin) return res.json({ orgs: rows });
    const ids = staffIds(req); const ok = new Set(ids.length ? db.prepare(`SELECT org_id FROM session_orgs WHERE session_id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.org_id) : []);
    res.json({ orgs: rows.filter((o) => ok.has(o.id)) });
  });

  const item = (key) => db.prepare('SELECT * FROM items WHERE key=?').get(key) || (() => { throw notFound('Unknown course'); })();
  const person = (id) => db.prepare('SELECT * FROM people WHERE id=?').get(id) || (() => { throw notFound('Person not found'); })();

  // ---- Results (range-day entry) ---------------------------------------
  const resultView = (id) => db.prepare(`SELECT r.*,p.name AS person_name,o.name AS org_name,i.name AS item_name,i.kind
    FROM results r JOIN people p ON p.id=r.person_id LEFT JOIN orgs o ON o.id=p.org_id JOIN items i ON i.key=r.item_key WHERE r.id=?`).get(id);

  r.post('/results', (req, res) => {
    const p = person(toId(req.body.person_id));
    const it = item(str(req.body.item_key, 40));
    const { error, data } = normalizeResultInput(it, req.body, scoringCfg(db));
    if (error) throw bad(error);
    const clientId = str(req.body.client_id, 64) || null;
    if (clientId) { // idempotent: a retried/queued save returns the existing row
      const dup = db.prepare('SELECT id FROM results WHERE client_id=?').get(clientId);
      if (dup) return res.status(200).json({ result: resultView(dup.id), duplicate: true });
    }
    const at = req.body.recorded_at && /^\d{4}-\d{2}-\d{2}/.test(req.body.recorded_at) ? String(req.body.recorded_at).slice(0, 19).replace('T', ' ') : null;
    // Only people signed up for that evening's class can be scored. A walk-in can be signed up and checked in
    // in the same step (walk_in + class_id), which is what Range Entry does when the officer confirms it.
    // The class day is the server's local date. A tablet sends UTC (…Z), which after about 7 PM in the US is
    // already tomorrow; stored times without a zone are UTC too (SQLite datetime('now')).
    const atRaw = String(req.body.recorded_at || '');
    const atDate = at ? new Date(/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(atRaw) ? atRaw : at.replace(' ', 'T') + 'Z') : null;
    const day = atDate && !isNaN(atDate) ? localDate(atDate) : localDate(now());
    const classId = req.body.class_id ? toId(req.body.class_id) : null;
    const att = classId
      ? db.prepare('SELECT class_id,checked_in_at FROM class_attendance WHERE class_id=? AND on_date=? AND person_id=?').get(classId, day, p.id)
      : db.prepare('SELECT class_id,checked_in_at FROM class_attendance WHERE on_date=? AND person_id=? ORDER BY checked_in_at IS NULL, signed_up_at LIMIT 1').get(day, p.id);
    let useClass = att ? att.class_id : null;
    // Only classes of sessions this user helps run, and that the person is in.
    const mine = staffIds(req), theirs = realm.personSessionIds(db, p.id);
    if (att && !mine.includes(db.prepare('SELECT session_id FROM classes WHERE id=?').get(att.class_id).session_id)) throw new ApiError(403, 'That class is in a session you do not help run');
    if (!att) {
      const todays = db.prepare(`SELECT c.*,s.name AS session_name FROM classes c JOIN training_sessions s ON s.id=c.session_id WHERE c.active=1 AND s.archived_at IS NULL`).all()
        .filter((c) => occursOn(c, day) && mine.includes(c.session_id) && theirs.includes(c.session_id))
        .map((c) => ({ id: c.id, session_id: c.session_id, session_name: c.session_name, org_name: c.session_name, title: c.title, start_time: c.start_time, end_time: c.end_time }));
      // walk_in without a class (a run queued on a tablet that was offline): their church's class tonight, else the first one.
      // A class picked on the tablet that isn't in this person's session (e.g. a queued offline entry) falls back to their own class tonight.
      const walkIn = !req.body.walk_in ? null : (classId && todays.find((c) => c.id === classId)) || todays[0];
      if (!walkIn) {
        if (!todays.length) throw new ApiError(409, `There is no class today in a session ${p.name} is in, so runs can't be recorded. The instructor sets classes under Sessions, and adds organizations to the session.`, { code: 'no_class', classes: [] });
        throw new ApiError(409, `${p.name} is not signed up for tonight's class. Sign them up first.`, { code: 'needs_signup', classes: todays });
      }
      if (!inSeason(db, p.id)) throw new ApiError(403, NOT_IN_SEASON);
      useClass = walkIn.id;
    }
    const checkIn = db.prepare(`INSERT INTO class_attendance (class_id,on_date,person_id,checked_in_at,checked_in_by) VALUES (?,?,?,strftime('%Y-%m-%dT%H:%M:%f','now'),?)
      ON CONFLICT(class_id,on_date,person_id) DO UPDATE SET checked_in_at=COALESCE(checked_in_at,excluded.checked_in_at),checked_in_by=COALESCE(checked_in_by,excluded.checked_in_by)`);
    if (!att || !att.checked_in_at) checkIn.run(useClass, day, p.id, req.user.id); // shooting means they are here
    const q = req.body.qualified === 1 || req.body.qualified === true ? 1 : req.body.qualified === 0 || req.body.qualified === false ? 0 : null;
    const sessionId = db.prepare('SELECT session_id FROM classes WHERE id=?').get(useClass).session_id;
    const ins = db.prepare(`INSERT INTO results (person_id,item_key,value,value2,raw_time,procedurals,points_down,gun,sights,qualified,source,client_id,note,recorded_by,recorded_at,class_id,session_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?,datetime('now')),?,?)`).run(p.id, it.key, data.value, data.value2, data.raw_time, data.procedurals, data.points_down,
      str(req.body.gun, 100) || null, str(req.body.sights, 100) || null, q, 'range', clientId, str(req.body.note, 500) || null, req.user.id, at, useClass, sessionId);
    res.status(201).json({ result: resultView(Number(ins.lastInsertRowid)) });
  });

  r.get('/results', (req, res) => {
    const since = /^\d{4}-\d{2}-\d{2}/.test(req.query.since || '') ? String(req.query.since).slice(0, 19).replace('T', ' ') : '1970-01-01';
    const rows = db.prepare(`SELECT r.id,r.person_id,r.item_key,r.value,r.value2,r.raw_time,r.procedurals,r.points_down,r.gun,r.sights,r.qualified,r.source,r.recorded_at,
      p.name AS person_name,o.name AS org_name,i.name AS item_name,i.kind
      FROM results r JOIN people p ON p.id=r.person_id LEFT JOIN orgs o ON o.id=p.org_id JOIN items i ON i.key=r.item_key
      WHERE r.recorded_at>=? ${req.user.is_admin ? '' : `AND r.session_id IN (${staffIds(req).map(Number).join(',') || 'NULL'})`} ORDER BY r.recorded_at DESC, r.id DESC LIMIT 200`).all(since);
    res.json({ results: rows });
  });

  r.patch('/results/:id', (req, res) => {
    const cur = db.prepare('SELECT * FROM results WHERE id=?').get(toId(req.params.id)); if (!cur) throw notFound();
    ownOrAdmin(req, cur);
    const it = item(cur.item_key);
    const { error, data } = normalizeResultInput(it, { ...cur, ...req.body }, scoringCfg(db));
    if (error) throw bad(error);
    const q = req.body.qualified === undefined ? cur.qualified : (req.body.qualified === null ? null : req.body.qualified ? 1 : 0);
    db.prepare('UPDATE results SET value=?,value2=?,raw_time=?,procedurals=?,points_down=?,gun=?,sights=?,qualified=?,note=? WHERE id=?')
      .run(data.value, data.value2, data.raw_time, data.procedurals, data.points_down,
        req.body.gun !== undefined ? str(req.body.gun, 100) || null : cur.gun, req.body.sights !== undefined ? str(req.body.sights, 100) || null : cur.sights,
        q, req.body.note !== undefined ? str(req.body.note, 500) || null : cur.note, cur.id);
    audit(db, req.user, 'result.edit', cur.id);
    res.json({ result: resultView(cur.id) });
  });

  r.delete('/results/:id', (req, res) => {
    const id = toId(req.params.id);
    const cur = db.prepare('SELECT * FROM results WHERE id=?').get(id); if (!cur) throw notFound();
    ownOrAdmin(req, cur);
    db.prepare('DELETE FROM results WHERE id=?').run(id);
    audit(db, req.user, 'result.delete', id);
    res.json({ ok: true });
  });

  // ---- People ------------------------------------------------------------
  r.get('/people', (req, res) => {
    const q = `%${str(req.query.q, 60).toLowerCase()}%`;
    const org = req.query.org ? toId(req.query.org) : null;
    const rows = db.prepare(`SELECT p.id,p.name,p.email,p.cwp_exp,p.org_id,o.name AS org_name,p.user_id IS NOT NULL AS has_account,p.active,p.archived_at,
        (SELECT gun||'|'||COALESCE(sights,'') FROM results WHERE person_id=p.id AND gun IS NOT NULL ORDER BY id DESC LIMIT 1) AS last_gun
      FROM people p LEFT JOIN orgs o ON o.id=p.org_id
      WHERE (lower(p.name) LIKE ? OR lower(COALESCE(p.email,'')) LIKE ?) ${org ? 'AND p.org_id=?' : ''} ${req.query.all ? '' : 'AND p.active=1 AND o.archived_at IS NULL'}
      ORDER BY p.name LIMIT 500`).all(q, q, ...(org ? [org] : []));
    let out = rows.map((p) => { const [gun, sights] = (p.last_gun || '|').split('|'); const { last_gun, ...rest } = p; return { ...rest, cwp_status: permitInfo(db, p.cwp_exp), has_account: !!p.has_account, gun: gun || '', sights: sights || '' }; });
    if (!req.user.is_admin) { const ids = staffIds(req); out = out.filter((p) => realm.personSessionIds(db, p.id).some((s) => ids.includes(s))); }
    if (req.query.permits) out = out.filter((p) => ['expired', 'expiring'].includes(p.cwp_status));
    res.json({ people: out });
  });

  r.post('/people', (req, res) => {
    const name = str(req.body.name, 100); if (!name) throw bad('Name is required');
    const orgId = req.body.org_id ? toId(req.body.org_id) : null;
    if (orgId && !db.prepare('SELECT 1 FROM orgs WHERE id=? AND archived_at IS NULL').get(orgId)) throw bad('Unknown organization');
    const email = str(req.body.email, 200).toLowerCase() || null; if (email && !EMAIL_RE.test(email)) throw bad('Invalid email');
    const rawCwp = str(req.body.cwp_exp, 20); const cwp = rawCwp ? normDate(rawCwp) : null; if (rawCwp && !cwp) throw bad('Date must look like 2029-07-15 or 7/15/2029');
    const gate = billing.canAddPeople(db, orgId); if (!gate.ok) throw new ApiError(402, gate.reason);
    // A new walk-in at the range goes into the session being run (instructors and officers must say which).
    const sessionId = req.body.session_id ? toId(req.body.session_id) : null;
    if (!req.user.is_admin && !sessionId) throw bad('Pick the session they are joining');
    if (sessionId && !realm.canScoreSession(db, req.user, sessionId)) throw new ApiError(403, 'You do not help run that session');
    // Session staff can only add to organizations that are in their session, not to any roster.
    if (!req.user.is_admin && orgId && !realm.orgSessionIds(db, orgId).includes(sessionId)) throw new ApiError(403, 'That organization is not in this session');
    const ins = db.prepare('INSERT INTO people (org_id,name,email,cwp_exp,claim_code) VALUES (?,?,?,?,?)').run(orgId, name, email, cwp, randomCode(8));
    const id = Number(ins.lastInsertRowid);
    if (sessionId && !realm.inSession(db, id, sessionId)) db.prepare('INSERT OR IGNORE INTO session_people (session_id,person_id) VALUES (?,?)').run(sessionId, id);
    audit(db, req.user, 'person.create', name);
    res.status(201).json({ id });
  });

  r.patch('/people/:id', (req, res) => {
    const p = person(toId(req.params.id));
    const orgId = req.body.org_id === undefined ? p.org_id : (req.body.org_id ? toId(req.body.org_id) : null);
    if (orgId && !db.prepare('SELECT 1 FROM orgs WHERE id=?').get(orgId)) throw bad('Unknown organization');
    if (orgId !== p.org_id) { const gate = billing.canAddPeople(db, orgId); if (!gate.ok) throw new ApiError(402, gate.reason); }
    const active = req.body.active === undefined ? p.active : (req.body.active ? 1 : 0);
    // Archiving keeps everything for RETENTION_YEARS; making someone active again clears it.
    const archivedAt = active ? null : (p.archived_at || new Date().toISOString().slice(0, 19).replace('T', ' '));
    db.prepare('UPDATE people SET org_id=?,active=?,archived_at=? WHERE id=?').run(orgId, active, archivedAt, p.id);
    audit(db, req.user, 'person.update', p.id);
    res.json({ ok: true });
  });

  // Merge a duplicate roster entry into another. Scores and goals move; the duplicate is deleted.
  r.post('/people/:id/merge', (req, res) => {
    const from = person(toId(req.params.id)), into = person(toId(req.body.into));
    if (from.id === into.id) throw bad('Pick a different person to merge into');
    if (from.user_id && into.user_id) throw bad('Both people have accounts — they cannot be merged');
    tx(db, () => {
      db.prepare('UPDATE results SET person_id=? WHERE person_id=?').run(into.id, from.id);
      db.prepare('INSERT OR IGNORE INTO person_goals (person_id,item_key,value,value2,updated_by) SELECT ?,item_key,value,value2,updated_by FROM person_goals WHERE person_id=?').run(into.id, from.id);
      db.prepare('INSERT OR IGNORE INTO session_people (session_id,person_id) SELECT session_id,? FROM session_people WHERE person_id=?').run(into.id, from.id);
      db.prepare('INSERT OR IGNORE INTO class_attendance (class_id,on_date,person_id,signed_up_at,checked_in_at,checked_in_by) SELECT class_id,on_date,?,signed_up_at,checked_in_at,checked_in_by FROM class_attendance WHERE person_id=?').run(into.id, from.id);
      if (from.user_id) db.prepare('UPDATE people SET user_id=NULL WHERE id=?').run(from.id);
      if (from.user_id) db.prepare('UPDATE people SET user_id=? WHERE id=?').run(from.user_id, into.id);
      db.prepare('UPDATE people SET email=COALESCE(email,?),cwp_exp=COALESCE(cwp_exp,?),org_id=COALESCE(org_id,?) WHERE id=?').run(from.email, from.cwp_exp, from.org_id, into.id);
      db.prepare('DELETE FROM people WHERE id=?').run(from.id);
      audit(db, req.user, 'person.merge', `${from.id} -> ${into.id}`);
    });
    res.json({ ok: true });
  });

  // "Delete" archives: the person drops off rosters, sign-up and boards, but their history is kept for
  // RETENTION_YEARS. A record with no history at all (a typo, a duplicate) is removed straight away.
  const hasHistory = (pid) => !!(db.prepare('SELECT 1 FROM results WHERE person_id=? LIMIT 1').get(pid) || db.prepare('SELECT 1 FROM class_attendance WHERE person_id=? LIMIT 1').get(pid));
  r.delete('/people/:id', (req, res) => {
    const p = person(toId(req.params.id));
    if (!hasHistory(p.id) && !p.user_id) {
      db.prepare('DELETE FROM people WHERE id=?').run(p.id);
      audit(db, req.user, 'person.delete', `${p.id} ${p.name}`);
      return res.json({ ok: true, deleted: true });
    }
    db.prepare("UPDATE people SET active=0,archived_at=COALESCE(archived_at,datetime('now')) WHERE id=?").run(p.id);
    audit(db, req.user, 'person.archive', `${p.id} ${p.name}`);
    res.json({ ok: true, archived: true, keep_until_years: RETENTION_YEARS });
  });

  // ---- Churches ----------------------------------------------------------
  r.post('/orgs', (req, res) => {
    const name = str(req.body.name, 100); if (!name) throw bad('Name is required');
    const ins = db.prepare('INSERT INTO orgs (name,join_code,instructor_code) VALUES (?,?,?)').run(name, randomCode(6), 'I' + randomCode(6));
    audit(db, req.user, 'org.create', name);
    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  });
  // A church that stops attending is archived, not deleted: its people, scores and classes are kept for
  // RETENTION_YEARS and it can be restored. A church with no people and no classes is removed straight away.
  r.delete('/orgs/:id', (req, res) => {
    const id = toId(req.params.id);
    const o = db.prepare('SELECT * FROM orgs WHERE id=?').get(id); if (!o) throw notFound();
    const used = db.prepare('SELECT 1 FROM people WHERE org_id=? LIMIT 1').get(id) || db.prepare('SELECT 1 FROM classes WHERE org_id=? LIMIT 1').get(id);
    if (!used) {
      db.prepare('DELETE FROM orgs WHERE id=?').run(id);
      audit(db, req.user, 'org.delete', o.name);
      return res.json({ ok: true, deleted: true });
    }
    db.prepare("UPDATE orgs SET archived_at=COALESCE(archived_at,datetime('now')) WHERE id=?").run(id);
    audit(db, req.user, 'org.archive', o.name);
    res.json({ ok: true, archived: true, keep_until_years: RETENTION_YEARS });
  });
  r.post('/orgs/:id/restore', (req, res) => {
    const id = toId(req.params.id);
    const o = db.prepare('SELECT * FROM orgs WHERE id=?').get(id); if (!o) throw notFound();
    db.prepare('UPDATE orgs SET archived_at=NULL WHERE id=?').run(id);
    audit(db, req.user, 'org.restore', o.name);
    res.json({ ok: true });
  });

  // ---- Users -------------------------------------------------------------
  r.get('/users', (_req, res) => {
    const users = db.prepare(`SELECT u.id,u.name,u.email,u.is_admin,u.is_scorer,u.is_instructor,u.business_name,u.created_at,
      (SELECT group_concat(o.name,', ') FROM org_admins a JOIN orgs o ON o.id=a.org_id WHERE a.user_id=u.id) AS admin_of
      FROM users u ORDER BY u.name`).all();
    res.json({ users: users.map((u) => ({ ...u, is_admin: !!u.is_admin, is_scorer: !!u.is_scorer, is_instructor: !!u.is_instructor })) });
  });
  r.patch('/users/:id', (req, res) => {
    const id = toId(req.params.id);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(id); if (!u) throw notFound();
    if (req.body.is_admin !== undefined) {
      const makeAdmin = req.body.is_admin ? 1 : 0;
      if (!makeAdmin && id === req.user.id) throw bad('You can\u2019t remove your own program admin role. Another program admin can.');
      if (!makeAdmin && u.is_admin && db.prepare('SELECT COUNT(*) c FROM users WHERE is_admin=1').get().c <= 1) throw bad('There must be at least one admin');
      db.prepare('UPDATE users SET is_admin=? WHERE id=?').run(makeAdmin, id);
      audit(db, req.user, 'user.admin', `${u.email}=${makeAdmin}`);
    }
    if (req.body.is_instructor !== undefined) {
      db.prepare('UPDATE users SET is_instructor=? WHERE id=?').run(req.body.is_instructor ? 1 : 0, id);
      audit(db, req.user, 'user.instructor', `${u.email}=${req.body.is_instructor ? 1 : 0}`);
    }
    if (req.body.is_scorer !== undefined) {
      db.prepare('UPDATE users SET is_scorer=? WHERE id=?').run(req.body.is_scorer ? 1 : 0, id);
      audit(db, req.user, 'user.scorer', `${u.email}=${req.body.is_scorer ? 1 : 0}`);
    }
    res.json({ ok: true });
  });
  // One-time password reset link, valid 24 hours. Hand it to the person (text, email).
  r.post('/users/:id/reset-link', (req, res) => {
    const id = toId(req.params.id);
    const u = db.prepare('SELECT id,email FROM users WHERE id=?').get(id); if (!u) throw notFound();
    const token = require('node:crypto').randomBytes(24).toString('base64url');
    const exp = new Date(Date.now() + 864e5).toISOString();
    db.prepare('DELETE FROM password_resets WHERE user_id=?').run(id);
    db.prepare('INSERT INTO password_resets (token_hash,user_id,created_by,expires_at) VALUES (?,?,?,?)').run(sha(token), id, req.user.id, exp);
    audit(db, req.user, 'user.reset_link', u.email);
    res.status(201).json({ path: `/#/reset/${token}`, expires_at: exp });
  });
  r.delete('/users/:id', (req, res) => {
    const id = toId(req.params.id);
    if (id === req.user.id) throw bad('Use Account > Delete my account to remove yourself');
    tx(db, () => {
      const u = db.prepare('SELECT * FROM users WHERE id=?').get(id); if (!u) throw notFound();
      assertAccountDeletable(db, u);
      db.prepare('DELETE FROM users WHERE id=?').run(id); // retain the unlinked roster entry
      audit(db, req.user, 'user.delete', u.email);
    });
    res.json({ ok: true });
  });
  r.post('/users/:id/org-admin', (req, res) => {
    const id = toId(req.params.id), orgId = toId(req.body.org_id);
    if (!db.prepare('SELECT 1 FROM users WHERE id=?').get(id)) throw notFound('User not found');
    if (!db.prepare('SELECT 1 FROM orgs WHERE id=?').get(orgId)) throw notFound('Organization not found');
    if (req.body.remove) db.prepare('DELETE FROM org_admins WHERE org_id=? AND user_id=?').run(orgId, id);
    else db.prepare('INSERT OR IGNORE INTO org_admins (org_id,user_id) VALUES (?,?)').run(orgId, id);
    audit(db, req.user, req.body.remove ? 'org.remove_admin' : 'org.add_admin', `${id} ${orgId}`);
    res.json({ ok: true });
  });
  // Attach a roster entry to an existing account (e.g. someone signed up before being imported).
  r.post('/people/:id/link-user', (req, res) => {
    const p = person(toId(req.params.id));
    const u = db.prepare('SELECT id FROM users WHERE email=?').get(str(req.body.email, 200).toLowerCase());
    if (!u) throw bad('No account with that email');
    if (db.prepare('SELECT 1 FROM people WHERE user_id=?').get(u.id)) throw bad('That account already has a participant profile — merge the two instead');
    db.prepare('UPDATE people SET user_id=? WHERE id=?').run(u.id, p.id);
    audit(db, req.user, 'person.link', `${p.id} -> ${u.id}`);
    res.json({ ok: true });
  });

  // ---- Courses / items ---------------------------------------------------
  r.get('/items', (_req, res) => res.json({ items: db.prepare('SELECT * FROM items ORDER BY sort_order,id').all() }));
  r.patch('/items/:key', (req, res) => {
    const it = item(req.params.key);
    const b = req.body;
    const name = b.name !== undefined ? str(b.name, 40) : it.name; if (!name) throw bad('Name is required');
    const num = (k) => (b[k] === undefined ? it[k] : optNum(b[k]));
    const vals = ['pass_value', 'pass_value2', 'perfect_value', 'perfect_value2'].map(num);
    if (vals.some((v) => v != null && (!Number.isFinite(v) || v < 0))) throw bad('Thresholds must be positive numbers');
    db.prepare('UPDATE items SET name=?,detail=?,sort_order=?,active=?,pass_value=?,pass_value2=?,perfect_value=?,perfect_value2=? WHERE key=?')
      .run(name, b.detail !== undefined ? str(b.detail, 300) : it.detail, b.sort_order !== undefined ? Number(b.sort_order) | 0 : it.sort_order, b.active === undefined ? it.active : (b.active ? 1 : 0), ...vals, it.key);
    audit(db, req.user, 'item.update', it.key);
    res.json({ ok: true });
  });
  r.post('/items', (req, res) => {
    const name = str(req.body.name, 40); if (!name) throw bad('Name is required');
    const kind = req.body.kind; if (!['time', 'pair', 'check'].includes(kind)) throw bad('Kind must be time, pair or check');
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'item';
    const max = db.prepare('SELECT COALESCE(MAX(sort_order),0)+1 n FROM items').get().n;
    db.prepare('INSERT INTO items (key,name,detail,kind,sort_order,range_course) VALUES (?,?,?,?,?,?)').run(key, name, str(req.body.detail, 300), kind, max, req.body.range_course ? 1 : 0);
    audit(db, req.user, 'item.create', key);
    res.status(201).json({ key });
  });

  // ---- Settings ----------------------------------------------------------
  r.get('/settings', (_req, res) => res.json({ settings: getSettings(db) }));
  r.put('/settings', (req, res) => {
    const b = req.body, up = db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    if (b.board_visibility !== undefined) { if (!['private', 'members', 'public'].includes(b.board_visibility)) throw bad('Invalid visibility'); up.run('board_visibility', b.board_visibility); }
    for (const k of ['procedural_seconds', 'points_down_seconds']) if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isFinite(n) || n < 0 || n > 60) throw bad('Seconds must be between 0 and 60'); up.run(k, String(n)); }
    if (b.program_name !== undefined) { const n = str(b.program_name, 100); if (!n) throw bad('Program name is required'); up.run('program_name', n); }
    audit(db, req.user, 'settings.update', JSON.stringify(b));
    res.json({ settings: getSettings(db) });
  });

  // ---- Billing (stub; see docs/BILLING.md) --------------------------------
  r.get('/billing', (_req, res) => {
    const orgs = db.prepare('SELECT id,name FROM orgs ORDER BY name').all().map((o) => {
      const a = billing.getAccount(db, 'org', o.id);
      return { ...o, plan: a.plan, status: a.status, seat_limit: a.seat_limit, effective_limit: a.seat_limit ?? billing.PLANS[a.plan]?.seatLimit ?? null, people: billing.seatUsage(db, o.id) };
    });
    res.json({ plans: billing.PLANS, orgs });
  });
  r.put('/billing/org/:id', (req, res) => {
    const id = toId(req.params.id);
    if (!db.prepare('SELECT 1 FROM orgs WHERE id=?').get(id)) throw notFound();
    const a = billing.getAccount(db, 'org', id);
    const plan = req.body.plan ?? a.plan, status = req.body.status ?? a.status;
    if (!billing.PLANS[plan]) throw bad('Unknown plan');
    if (!['trialing', 'active', 'past_due', 'canceled'].includes(status)) throw bad('Unknown status');
    const limit = req.body.seat_limit === undefined ? a.seat_limit : optNum(req.body.seat_limit);
    if (limit != null && (!Number.isInteger(limit) || limit < 0)) throw bad('Seat limit must be a whole number');
    db.prepare('UPDATE billing_accounts SET plan=?,status=?,seat_limit=? WHERE id=?').run(plan, status, limit, a.id);
    audit(db, req.user, 'billing.update', `org ${id} ${plan}/${status}/${limit}`);
    res.json({ ok: true });
  });

  r.get('/audit', (_req, res) => res.json({ log: db.prepare(`SELECT a.id,a.action,a.detail,a.at,u.email FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200`).all() }));
  r.get('/feedback', (_req, res) => res.json({ feedback: db.prepare(`SELECT f.id,f.page,f.message,f.at,u.email FROM feedback f LEFT JOIN users u ON u.id=f.user_id ORDER BY f.id DESC LIMIT 200`).all() }));

  return r;
};
