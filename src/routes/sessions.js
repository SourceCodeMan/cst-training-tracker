'use strict';
// Sessions: an instructor's course of classes, e.g. "2027 session". Churches and independent shooters enroll
// with the session's code. Who sees what follows the sessions (src/realm.js).
const express = require('express');
const { requireUser, isOrgAdmin } = require('../auth');
const { bad, forbidden, notFound, str, toId, audit, randomCode, EMAIL_RE } = require('../http');
const realm = require('../realm');
const { tx } = require('../db');
const { helpers: { nextDate, localDate, TIME_RE, DATE_RE, toMin } } = require('./classes');

const DATE_OK = /^\d{4}-\d{2}-\d{2}$/;
const newCode = () => 'S' + randomCode(6);

module.exports = (ctx) => {
  const { db } = ctx;
  const now = () => (ctx.now ? ctx.now() : new Date());
  const r = express.Router();
  const getSession = (id) => db.prepare('SELECT * FROM training_sessions WHERE id=?').get(id) || (() => { throw notFound('Session not found'); })();
  const mustSee = (req, id) => { if (!realm.canSeeSession(db, req.user, id)) throw forbidden('You are not part of that session'); };
  const mustRun = (req, id) => { if (!realm.canRunSession(db, req.user, id)) throw forbidden('Only the session’s instructors can do that'); };
  // Joining, however it happens, also settles any invitation still waiting.
  const addOrg = (sid, orgId) => tx(db, () => {
    db.prepare('INSERT OR IGNORE INTO session_orgs (session_id,org_id) VALUES (?,?)').run(sid, orgId);
    db.prepare('DELETE FROM session_invites WHERE session_id=? AND org_id=?').run(sid, orgId);
  });
  const addPerson = (sid, personId) => tx(db, () => {
    db.prepare('INSERT OR IGNORE INTO session_people (session_id,person_id) VALUES (?,?)').run(sid, personId);
    db.prepare('DELETE FROM session_invites WHERE session_id=? AND person_id=?').run(sid, personId);
  });
  const dates = (body, cur = { starts_on: null, ends_on: null }) => {
    const starts = body.starts_on !== undefined ? (str(body.starts_on, 10) || null) : cur.starts_on;
    const ends = body.ends_on !== undefined ? (str(body.ends_on, 10) || null) : cur.ends_on;
    if ((starts && !DATE_OK.test(starts)) || (ends && !DATE_OK.test(ends))) throw bad('Dates must look like 2027-01-01');
    if (starts && ends && ends < starts) throw bad('The session must end after it starts');
    return [starts, ends];
  };

  // ---- Instructors: create and run sessions ---------------------------------
  r.post('/sessions', requireUser, (req, res) => {
    if (!(req.user.is_instructor || req.user.is_admin)) throw forbidden('Sign up as an instructor to run sessions (Account menu > Roles)');
    const name = str(req.body.name, 80); if (!name) throw bad('Give the session a name, like 2027 session');
    const [starts, ends] = dates(req.body);
    const ins = db.prepare('INSERT INTO training_sessions (name,owner_user_id,code,starts_on,ends_on) VALUES (?,?,?,?,?)').run(name, req.user.id, newCode(), starts, ends);
    audit(db, req.user, 'session.create', name);
    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  });

  r.get('/sessions/:id', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustSee(req, s.id);
    const runs = realm.canRunSession(db, req.user, s.id);
    const owner = s.owner_user_id ? db.prepare('SELECT name,business_name FROM users WHERE id=?').get(s.owner_user_id) : null;
    const orgs = db.prepare(`SELECT o.id,o.name,so.joined_at,(SELECT COUNT(*) FROM people p WHERE p.org_id=o.id AND p.active=1 AND p.archived_at IS NULL) AS people
      FROM session_orgs so JOIN orgs o ON o.id=so.org_id WHERE so.session_id=? AND o.archived_at IS NULL ORDER BY o.name`).all(s.id);
    const t = now();
    const classes = db.prepare('SELECT * FROM classes WHERE session_id=? AND active=1 ORDER BY on_date IS NOT NULL, weekday, on_date, start_time').all(s.id)
      .map((c) => ({ id: c.id, title: c.title, weekday: c.weekday, on_date: c.on_date, start_time: c.start_time, end_time: c.end_time, next_date: nextDate(c, t) }))
      .filter((c) => c.weekday != null || c.next_date);
    const out = { session: { id: s.id, name: s.name, starts_on: s.starts_on, ends_on: s.ends_on, archived: !!s.archived_at, instructor: owner ? (owner.business_name || owner.name) : 'Program' },
      canRun: runs, canScore: realm.canScoreSession(db, req.user, s.id), orgs: orgs.map((o) => ({ id: o.id, name: o.name, people: runs ? o.people : undefined })), classes };
    if (runs) {
      out.session.code = s.code;
      out.people = db.prepare(`SELECT p.id,p.name,o.name AS org_name FROM session_people sp JOIN people p ON p.id=sp.person_id LEFT JOIN orgs o ON o.id=p.org_id
        WHERE sp.session_id=? ORDER BY p.name`).all(s.id);
      out.invites = db.prepare(`SELECT i.id,COALESCE(o.name,p.name) AS name,i.org_id IS NOT NULL AS is_org FROM session_invites i
        LEFT JOIN orgs o ON o.id=i.org_id LEFT JOIN people p ON p.id=i.person_id WHERE i.session_id=? ORDER BY name`).all(s.id).map((x) => ({ ...x, is_org: !!x.is_org }));
      out.staff = db.prepare(`SELECT u.id,u.name,u.email,'owner' AS role FROM users u WHERE u.id=?
        UNION ALL SELECT u.id,u.name,u.email,ss.role FROM session_staff ss JOIN users u ON u.id=ss.user_id WHERE ss.session_id=?`).all(s.owner_user_id ?? -1, s.id);
    }
    res.json(out);
  });

  r.patch('/sessions/:id', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    const name = req.body.name !== undefined ? str(req.body.name, 80) : s.name; if (!name) throw bad('Name is required');
    const [starts, ends] = dates(req.body, s);
    const archived = req.body.archived === undefined ? s.archived_at : (req.body.archived ? (s.archived_at || new Date().toISOString()) : null);
    db.prepare('UPDATE training_sessions SET name=?,starts_on=?,ends_on=?,archived_at=? WHERE id=?').run(name, starts, ends, archived, s.id);
    audit(db, req.user, 'session.edit', s.id);
    res.json({ ok: true });
  });

  r.post('/sessions/:id/rotate-code', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    const code = newCode();
    db.prepare('UPDATE training_sessions SET code=? WHERE id=?').run(code, s.id);
    audit(db, req.user, 'session.rotate_code', s.id);
    res.json({ code });
  });

  // Helpers: co-instructors (run it with you) and range officers (Range Entry only).
  r.post('/sessions/:id/staff', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    const email = str(req.body.email, 200).toLowerCase(); if (!EMAIL_RE.test(email)) throw bad('Enter their email');
    const role = req.body.role === 'instructor' ? 'instructor' : 'officer';
    const u = db.prepare('SELECT id,name FROM users WHERE email=?').get(email);
    if (!u) throw bad('No account with that email yet. Ask them to create one first (any role).');
    if (u.id === s.owner_user_id) throw bad('They already run this session');
    db.prepare('INSERT INTO session_staff (session_id,user_id,role) VALUES (?,?,?) ON CONFLICT(session_id,user_id) DO UPDATE SET role=excluded.role').run(s.id, u.id, role);
    audit(db, req.user, 'session.staff_add', `${s.id}:${email}:${role}`);
    res.status(201).json({ ok: true });
  });
  r.delete('/sessions/:id/staff/:uid', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    db.prepare('DELETE FROM session_staff WHERE session_id=? AND user_id=?').run(s.id, toId(req.params.uid));
    audit(db, req.user, 'session.staff_remove', `${s.id}:${req.params.uid}`);
    res.json({ ok: true });
  });

  // The instructor invites churches (they pay the instructor to be included). Search by name to find them.
  // Being in a session shares a roster, permit dates and scores with its instructor, so the church's leader (or
  // the individual) has to accept first. The program admin, and a leader adding their own church, add directly.
  r.get('/sessions/:id/org-search', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    const q = `%${str(req.query.q, 60).toLowerCase()}%`;
    res.json({ orgs: db.prepare(`SELECT id,name FROM orgs WHERE archived_at IS NULL AND lower(name) LIKE ?
      AND id NOT IN (SELECT org_id FROM session_orgs WHERE session_id=?)
      AND id NOT IN (SELECT org_id FROM session_invites WHERE session_id=? AND org_id IS NOT NULL) ORDER BY name LIMIT 20`).all(q, s.id, s.id) });
  });
  r.post('/sessions/:id/orgs', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    const o = db.prepare('SELECT id,name FROM orgs WHERE id=? AND archived_at IS NULL').get(toId(req.body.org_id)); if (!o) throw notFound('Organization not found');
    if (db.prepare('SELECT 1 FROM session_orgs WHERE session_id=? AND org_id=?').get(s.id, o.id)) return res.status(201).json({ ok: true, invited: false });
    const direct = isOrgAdmin(req.user, o.id); // true for the program admin too
    if (direct) addOrg(s.id, o.id);
    else db.prepare('INSERT OR IGNORE INTO session_invites (session_id,org_id,invited_by) VALUES (?,?,?)').run(s.id, o.id, req.user.id);
    audit(db, req.user, direct ? 'session.add_org' : 'session.invite_org', `${s.id}:${o.id}`);
    res.status(201).json({ ok: true, invited: !direct });
  });
  // An individual can be added by the email they signed up with.
  r.post('/sessions/:id/people', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    const email = str(req.body.email, 200).toLowerCase(); if (!EMAIL_RE.test(email)) throw bad('Enter their email');
    const p = db.prepare('SELECT p.id,p.user_id FROM people p LEFT JOIN users u ON u.id=p.user_id WHERE lower(u.email)=? OR lower(p.email)=? ORDER BY p.user_id IS NULL LIMIT 1').get(email, email);
    if (!p) throw bad('No one with that email yet. Ask them to create an account first.');
    if (db.prepare('SELECT 1 FROM session_people WHERE session_id=? AND person_id=?').get(s.id, p.id)) return res.status(201).json({ ok: true, invited: false });
    const direct = req.user.is_admin || p.user_id === req.user.id;
    if (!direct && p.user_id == null) throw bad('They don\u2019t have an account yet. Ask them to create one first, then add them here.');
    if (direct) addPerson(s.id, p.id);
    else db.prepare('INSERT OR IGNORE INTO session_invites (session_id,person_id,invited_by) VALUES (?,?,?)').run(s.id, p.id, req.user.id);
    audit(db, req.user, direct ? 'session.add_person' : 'session.invite_person', `${s.id}:${p.id}`);
    res.status(201).json({ ok: true, invited: !direct });
  });
  // The instructor takes back an invitation nobody has answered yet.
  r.delete('/sessions/:id/invites/:iid', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    db.prepare('DELETE FROM session_invites WHERE id=? AND session_id=?').run(toId(req.params.iid), s.id);
    audit(db, req.user, 'session.invite_cancel', `${s.id}:${req.params.iid}`);
    res.json({ ok: true });
  });

  // ---- Invitations: the organization's leader, or the person, accepts or declines ----
  const mayAnswer = (user, i) => (i.org_id != null ? user.orgAdminOf.some((o) => o.id === i.org_id) : !!user.person && user.person.id === i.person_id);
  r.get('/invites', requireUser, (req, res) => {
    const rows = db.prepare(`SELECT i.id,i.org_id,i.person_id,s.name AS session_name,o.name AS org_name,COALESCE(u.business_name,u.name,'Program') AS instructor
      FROM session_invites i JOIN training_sessions s ON s.id=i.session_id LEFT JOIN orgs o ON o.id=i.org_id LEFT JOIN users u ON u.id=s.owner_user_id
      WHERE s.archived_at IS NULL AND o.archived_at IS NULL ORDER BY i.id`).all();
    res.json({ invites: rows.filter((i) => mayAnswer(req.user, i)).map(({ person_id, ...i }) => i) });
  });
  r.post('/invites/:iid/:answer(accept|decline)', requireUser, (req, res) => {
    const i = db.prepare('SELECT * FROM session_invites WHERE id=?').get(toId(req.params.iid));
    if (!i || !mayAnswer(req.user, i)) throw notFound('That invitation is no longer there');
    const accept = req.params.answer === 'accept';
    if (accept && getSession(i.session_id).archived_at) throw bad('This session has ended');
    if (!accept) db.prepare('DELETE FROM session_invites WHERE id=?').run(i.id);
    else if (i.org_id != null) addOrg(i.session_id, i.org_id);
    else addPerson(i.session_id, i.person_id);
    audit(db, req.user, `session.invite_${req.params.answer}`, `${i.session_id}:${i.org_id != null ? 'org ' + i.org_id : 'person ' + i.person_id}`);
    res.json({ ok: true });
  });

  // Delegates: someone with the instructor's own powers in all of their sessions.
  r.get('/instructor/delegates', requireUser, (req, res) => {
    if (!req.user.is_instructor) throw forbidden('Instructors only');
    res.json({ delegates: db.prepare('SELECT u.id,u.name,u.email FROM instructor_delegates d JOIN users u ON u.id=d.user_id WHERE d.instructor_user_id=? ORDER BY u.name').all(req.user.id) });
  });
  r.post('/instructor/delegates', requireUser, (req, res) => {
    if (!req.user.is_instructor) throw forbidden('Instructors only');
    const email = str(req.body.email, 200).toLowerCase(); if (!EMAIL_RE.test(email)) throw bad('Enter their email');
    const u = db.prepare('SELECT id FROM users WHERE email=?').get(email);
    if (!u) throw bad('No account with that email yet. Ask them to create one first (any role).');
    if (u.id === req.user.id) throw bad('That is you');
    db.prepare('INSERT OR IGNORE INTO instructor_delegates (instructor_user_id,user_id) VALUES (?,?)').run(req.user.id, u.id);
    audit(db, req.user, 'instructor.delegate_add', email);
    res.status(201).json({ ok: true });
  });
  r.delete('/instructor/delegates/:uid', requireUser, (req, res) => {
    if (!req.user.is_instructor) throw forbidden('Instructors only');
    db.prepare('DELETE FROM instructor_delegates WHERE instructor_user_id=? AND user_id=?').run(req.user.id, toId(req.params.uid));
    audit(db, req.user, 'instructor.delegate_remove', req.params.uid);
    res.json({ ok: true });
  });

  // ---- Enrolling ---------------------------------------------------------------
  // A church leader enrolls their church (org_id); anyone else enrolls themselves.
  r.post('/sessions/enroll', requireUser, (req, res) => {
    const code = str(req.body.code, 20).toUpperCase().replace(/\s+/g, '');
    const s = code && db.prepare('SELECT * FROM training_sessions WHERE code=? AND archived_at IS NULL').get(code);
    if (!s) throw bad('That session code was not recognised. Ask your instructor for it.');
    if (req.body.org_id) {
      const orgId = toId(req.body.org_id);
      if (!isOrgAdmin(req.user, orgId)) throw forbidden('Only a leader of that organization can enroll it');
      addOrg(s.id, orgId);
      audit(db, req.user, 'session.enroll_org', `${s.id}:${orgId}`);
    } else {
      const person = req.user.person;
      if (!person) throw bad('Add yourself as a participant first (Account menu)');
      addPerson(s.id, person.id);
      audit(db, req.user, 'session.enroll_person', `${s.id}:${person.id}`);
    }
    res.status(201).json({ ok: true, session: { id: s.id, name: s.name } });
  });

  // Leave (a leader for their church, a person for themselves) or remove (the session's instructors).
  r.delete('/sessions/:id/orgs/:orgId', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); const orgId = toId(req.params.orgId);
    if (!(realm.canRunSession(db, req.user, s.id) || isOrgAdmin(req.user, orgId))) throw forbidden();
    db.prepare('DELETE FROM session_orgs WHERE session_id=? AND org_id=?').run(s.id, orgId);
    audit(db, req.user, 'session.remove_org', `${s.id}:${orgId}`);
    res.json({ ok: true });
  });
  r.delete('/sessions/:id/people/:pid', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); const pid = toId(req.params.pid);
    const self = req.user.person && req.user.person.id === pid;
    if (!(self || realm.canRunSession(db, req.user, s.id))) throw forbidden();
    db.prepare('DELETE FROM session_people WHERE session_id=? AND person_id=?').run(s.id, pid);
    audit(db, req.user, 'session.remove_person', `${s.id}:${pid}`);
    res.json({ ok: true });
  });

  // ---- Classes (set by the session's instructors) ------------------------------
  r.post('/sessions/:id/classes', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    if (s.archived_at) throw bad('This session is archived');
    const title = str(req.body.title, 80) || 'Range class';
    const start = str(req.body.start_time, 5), end = str(req.body.end_time, 5);
    if (!TIME_RE.test(start) || !TIME_RE.test(end)) throw bad('Times must look like 18:00');
    if (toMin(end) <= toMin(start)) throw bad('The class must end after it starts');
    let weekday = null, onDate = null;
    if (req.body.on_date) {
      onDate = str(req.body.on_date, 10);
      if (!DATE_RE.test(onDate) || Number.isNaN(Date.parse(onDate)) || new Date(onDate + 'T00:00:00Z').toISOString().slice(0, 10) !== onDate) throw bad('Pick a date');
      if (onDate < localDate(now())) throw bad('That date has already passed');
    } else {
      weekday = req.body.weekday == null || req.body.weekday === '' ? NaN : Number(req.body.weekday); // blank must not become Sunday
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw bad('Pick a day of the week');
    }
    const ins = db.prepare('INSERT INTO classes (session_id,title,weekday,on_date,start_time,end_time,created_by) VALUES (?,?,?,?,?,?,?)').run(s.id, title, weekday, onDate, start, end, req.user.id);
    audit(db, req.user, 'class.create', Number(ins.lastInsertRowid));
    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  });
  r.delete('/sessions/:id/classes/:cid', requireUser, (req, res) => {
    const s = getSession(toId(req.params.id)); mustRun(req, s.id);
    const c = db.prepare('SELECT * FROM classes WHERE id=? AND session_id=?').get(toId(req.params.cid), s.id); if (!c) throw notFound('Class not found');
    db.prepare('UPDATE classes SET active=0 WHERE id=?').run(c.id); // keep attendance history
    audit(db, req.user, 'class.remove', c.id);
    res.json({ ok: true });
  });

  return r;
};
