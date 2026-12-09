'use strict';
// Class schedule and check-in.
//  - A session's instructors set its classes (routes/sessions.js): weekly (e.g. Tuesdays 18:00-20:00) or one-off dates.
//  - On class day, people in the session can say "I'm coming" (from midnight until the class ends).
//  - From 15 minutes before the start until the end, they can check in ("I'm here").
//  - Range Entry lists today's classes (of sessions the user helps run) with who is coming / checked in.
// Times are local wall-clock times on the server (set TZ when hosting somewhere else).
const express = require('express');
const { requireUser, requireScorer, isOrgAdmin } = require('../auth');
const { bad, forbidden, notFound, toId } = require('../http');
const realm = require('../realm');

const CHECKIN_EARLY_MIN = 15;
const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Does this class happen on the given local date (yyyy-mm-dd)? */
function occursOn(c, ymd) {
  if (!c.active) return false;
  if (c.on_date) return c.on_date === ymd;
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).getDay() === c.weekday;
}

/** Next date (today included, unless today's class is over) this class happens, or null. */
function nextDate(c, now) {
  const today = localDate(now), nowMin = now.getHours() * 60 + now.getMinutes();
  for (let i = 0; i < 370; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const ymd = localDate(d);
    if (c.on_date && ymd > c.on_date) return null;
    if (occursOn(c, ymd) && !(ymd === today && nowMin >= toMin(c.end_time))) return ymd;
  }
  return null;
}

/** What a shooter may do right now for today's occurrence. */
function windowFor(c, now) {
  const today = localDate(now), nowMin = now.getHours() * 60 + now.getMinutes();
  const isToday = occursOn(c, today);
  const start = toMin(c.start_time), end = toMin(c.end_time);
  return {
    today: isToday,
    canSignUp: isToday && nowMin < end,
    canCheckIn: isToday && nowMin >= start - CHECKIN_EARLY_MIN && nowMin < end,
    checkInOpens: `${pad(Math.floor((start - CHECKIN_EARLY_MIN + 1440) % 1440 / 60))}:${pad((start - CHECKIN_EARLY_MIN + 1440) % 60)}`,
    over: isToday && nowMin >= end,
  };
}

/** In the active season (Jan 1 - Dec 31): on the roster, not archived, and their church (if any) not archived. */
function inSeason(db, personId) {
  const p = db.prepare('SELECT p.active,p.archived_at,o.archived_at AS org_archived FROM people p LEFT JOIN orgs o ON o.id=p.org_id WHERE p.id=?').get(personId);
  return !!p && p.active === 1 && !p.archived_at && !p.org_archived;
}
const NOT_IN_SEASON = "Not on this season's roster. A church leader or the program admin can make them active again.";

const classView = (c) => ({ id: c.id, session_id: c.session_id, session_name: c.session_name, org_id: c.org_id, org_name: c.org_name, title: c.title, weekday: c.weekday, on_date: c.on_date, start_time: c.start_time, end_time: c.end_time });

module.exports = (ctx) => {
  const { db } = ctx;
  const now = () => (ctx.now ? ctx.now() : new Date());
  const r = express.Router();
  const CLASS_SQL = `SELECT c.*,s.name AS session_name,s.archived_at AS session_archived,o.name AS org_name FROM classes c
    JOIN training_sessions s ON s.id=c.session_id LEFT JOIN orgs o ON o.id=c.org_id`;
  const getClass = (id) => db.prepare(`${CLASS_SQL} WHERE c.id=?`).get(id) || (() => { throw notFound('Class not found'); })();
  const mustLead = (req, orgId) => { if (!isOrgAdmin(req.user, orgId)) throw forbidden('You are not an admin of this organization'); };
  const classesIn = (ids) => (ids.length ? db.prepare(`${CLASS_SQL} WHERE c.active=1 AND s.archived_at IS NULL AND c.session_id IN (${ids.map(() => '?').join(',')})`).all(...ids) : []);
  const attendees = (classId, ymd) => db.prepare(`SELECT a.person_id,a.signed_up_at,a.checked_in_at,p.name,p.org_id,o.name AS org_name
    FROM class_attendance a JOIN people p ON p.id=a.person_id LEFT JOIN orgs o ON o.id=p.org_id WHERE a.class_id=? AND a.on_date=? ORDER BY a.signed_up_at`).all(classId, ymd);

  // ---- Church leaders: the classes of their church's sessions, and how many of their people are coming ----
  r.get('/orgs/:id/classes', requireUser, (req, res) => {
    const id = toId(req.params.id); mustLead(req, id);
    const t = now(), today = localDate(t);
    const rows = classesIn(realm.orgSessionIds(db, id)).sort((a, b) => (a.on_date != null) - (b.on_date != null) || (a.weekday ?? 9) - (b.weekday ?? 9) || String(a.on_date).localeCompare(String(b.on_date)) || a.start_time.localeCompare(b.start_time));
    res.json({ today, classes: rows.map((c) => {
      const next = nextDate(c, t);
      const list = next ? attendees(c.id, next).filter((a) => a.org_id === id) : [];
      return { ...classView(c), next_date: next, coming: list.length, checked_in: list.filter((a) => a.checked_in_at).length };
    }).filter((c) => c.weekday != null || c.next_date) });
  });

  // ---- Shooters: see their church's classes, sign up, check in ---------------
  r.get('/classes/mine', requireUser, (req, res) => {
    const person = req.user.person;
    if (!person) return res.json({ classes: [] });
    const t = now();
    const rows = classesIn(realm.personSessionIds(db, person.id));
    const out = rows.map((c) => {
      const next = nextDate(c, t); if (!next) return null;
      const mine = db.prepare('SELECT signed_up_at,checked_in_at FROM class_attendance WHERE class_id=? AND on_date=? AND person_id=?').get(c.id, next, person.id);
      return { ...classView(c), next_date: next, ...windowFor(c, t), coming: !!mine, checked_in: !!(mine && mine.checked_in_at) };
    }).filter(Boolean).sort((a, b) => (a.next_date + a.start_time).localeCompare(b.next_date + b.start_time));
    res.json({ classes: out });
  });

  r.post('/classes/:id/attend', requireUser, (req, res) => {
    const c = getClass(toId(req.params.id)); const person = req.user.person;
    if (!person || !realm.inSession(db, person.id, c.session_id)) throw forbidden('This class is for a session you are not in');
    const t = now(), w = windowFor(c, t), today = localDate(t);
    const action = String(req.body.action || '');
    if ((action === 'coming' || action === 'here') && !inSeason(db, person.id)) throw forbidden(NOT_IN_SEASON);
    if (c.session_archived) throw bad('This session is archived');
    if (action === 'coming') {
      if (!w.canSignUp) throw bad(w.over ? 'This class is over for today' : 'Sign-up opens on the day of the class');
      db.prepare('INSERT OR IGNORE INTO class_attendance (class_id,on_date,person_id) VALUES (?,?,?)').run(c.id, today, person.id);
    } else if (action === 'cancel') {
      const row = db.prepare('SELECT checked_in_at FROM class_attendance WHERE class_id=? AND on_date=? AND person_id=?').get(c.id, today, person.id);
      if (row && row.checked_in_at) throw bad('You are already checked in. Tell the range officer if you have to leave.');
      db.prepare('DELETE FROM class_attendance WHERE class_id=? AND on_date=? AND person_id=?').run(c.id, today, person.id);
    } else if (action === 'here') {
      if (!w.canCheckIn) throw bad(w.over ? 'This class is over for today' : `Check-in opens at ${w.checkInOpens}`);
      // Checking in without saying "I'm coming" first is fine: it signs up too, and keeps an earlier sign-up time.
      db.prepare(`INSERT INTO class_attendance (class_id,on_date,person_id,checked_in_at,checked_in_by) VALUES (?,?,?,strftime('%Y-%m-%dT%H:%M:%f','now'),?)
        ON CONFLICT(class_id,on_date,person_id) DO UPDATE SET checked_in_at=COALESCE(checked_in_at,excluded.checked_in_at),checked_in_by=COALESCE(checked_in_by,excluded.checked_in_by)`).run(c.id, today, person.id, req.user.id);
    } else throw bad('Unknown action');
    res.json({ ok: true });
  });

  // ---- Range Entry: today's classes and who is there -------------------------
  r.get('/range/classes', requireScorer, (req, res) => {
    const t = now(), today = localDate(t);
    const rows = classesIn(realm.staffSessionIds(db, req.user)).filter((c) => occursOn(c, today));
    rows.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.session_name.localeCompare(b.session_name));
    res.json({ today, classes: rows.map((c) => ({ ...classView(c), ...windowFor(c, t), people: attendees(c.id, today) })) });
  });

  // A range officer can check someone in (or add a walk-in) by hand.
  r.post('/range/classes/:id/checkin', requireScorer, (req, res) => {
    const c = getClass(toId(req.params.id)); const today = localDate(now());
    if (!realm.canScoreSession(db, req.user, c.session_id)) throw forbidden('You do not help run this session');
    if (!occursOn(c, today)) throw bad('This class is not on today');
    const pid = toId(req.body.person_id);
    if (!db.prepare('SELECT 1 FROM people WHERE id=?').get(pid)) throw notFound('Person not found');
    if (!req.body.undo && !inSeason(db, pid)) throw forbidden(NOT_IN_SEASON);
    if (!req.body.undo && !realm.inSession(db, pid, c.session_id)) throw forbidden('They are not in this session. Their organization (or they) must be added to it first.');
    if (req.body.undo) {
      db.prepare('UPDATE class_attendance SET checked_in_at=NULL,checked_in_by=NULL WHERE class_id=? AND on_date=? AND person_id=?').run(c.id, today, pid);
    } else {
      db.prepare(`INSERT INTO class_attendance (class_id,on_date,person_id,checked_in_at,checked_in_by) VALUES (?,?,?,strftime('%Y-%m-%dT%H:%M:%f','now'),?)
        ON CONFLICT(class_id,on_date,person_id) DO UPDATE SET checked_in_at=COALESCE(checked_in_at,excluded.checked_in_at),checked_in_by=COALESCE(checked_in_by,excluded.checked_in_by)`).run(c.id, today, pid, req.user.id);
    }
    res.json({ ok: true });
  });

  return r;
};
module.exports.helpers = { occursOn, nextDate, windowFor, localDate, inSeason, NOT_IN_SEASON, TIME_RE, DATE_RE, toMin };
