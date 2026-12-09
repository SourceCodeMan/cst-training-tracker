'use strict';
// Class schedule and check-in.
//  - Church leaders set classes: weekly (e.g. Tuesdays 18:00-20:00) or one-off dates.
//  - On class day, the church's shooters can say "I'm coming" (from midnight until the class ends).
//  - From 15 minutes before the start until the end, they can check in ("I'm here").
//  - Range Entry lists today's classes with who is coming / checked in, for the range officer to work from.
// Times are local wall-clock times on the server (set TZ when hosting somewhere else).
const express = require('express');
const { requireUser, requireScorer, isOrgAdmin } = require('../auth');
const { bad, forbidden, notFound, str, toId, audit } = require('../http');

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

const classView = (c) => ({ id: c.id, org_id: c.org_id, org_name: c.org_name, title: c.title, weekday: c.weekday, on_date: c.on_date, start_time: c.start_time, end_time: c.end_time });

module.exports = (ctx) => {
  const { db } = ctx;
  const now = () => (ctx.now ? ctx.now() : new Date());
  const r = express.Router();
  const getClass = (id) => db.prepare('SELECT c.*,o.name AS org_name,o.archived_at AS org_archived FROM classes c JOIN orgs o ON o.id=c.org_id WHERE c.id=?').get(id) || (() => { throw notFound('Class not found'); })();
  const mustLead = (req, orgId) => { if (!isOrgAdmin(req.user, orgId)) throw forbidden('You are not an admin of this church'); };
  const attendees = (classId, ymd) => db.prepare(`SELECT a.person_id,a.signed_up_at,a.checked_in_at,p.name,o.name AS org_name
    FROM class_attendance a JOIN people p ON p.id=a.person_id LEFT JOIN orgs o ON o.id=p.org_id WHERE a.class_id=? AND a.on_date=? ORDER BY a.signed_up_at`).all(classId, ymd);

  // ---- Church leaders: set the schedule -----------------------------------
  r.get('/orgs/:id/classes', requireUser, (req, res) => {
    const id = toId(req.params.id); mustLead(req, id);
    const t = now(), today = localDate(t);
    const rows = db.prepare('SELECT c.*,o.name AS org_name FROM classes c JOIN orgs o ON o.id=c.org_id WHERE c.org_id=? AND c.active=1 ORDER BY c.on_date IS NOT NULL, c.weekday, c.on_date, c.start_time').all(id);
    res.json({ today, classes: rows.map((c) => {
      const next = nextDate(c, t);
      const list = next ? attendees(c.id, next) : [];
      return { ...classView(c), next_date: next, coming: list.length, checked_in: list.filter((a) => a.checked_in_at).length };
    }).filter((c) => c.weekday != null || c.next_date) });
  });

  r.post('/orgs/:id/classes', requireUser, (req, res) => {
    const id = toId(req.params.id); mustLead(req, id);
    const org = db.prepare('SELECT archived_at FROM orgs WHERE id=?').get(id);
    if (!org) throw notFound('Church not found');
    if (org.archived_at) throw bad('This church is archived. Restore it before adding classes.');
    const title = str(req.body.title, 80) || 'Range class';
    const start = str(req.body.start_time, 5), end = str(req.body.end_time, 5);
    if (!TIME_RE.test(start) || !TIME_RE.test(end)) throw bad('Times must look like 18:00');
    if (toMin(end) <= toMin(start)) throw bad('The class must end after it starts');
    let weekday = null, onDate = null;
    if (req.body.on_date) {
      onDate = str(req.body.on_date, 10);
      if (!DATE_RE.test(onDate) || Number.isNaN(Date.parse(onDate))) throw bad('Pick a date');
      if (onDate < localDate(now())) throw bad('That date has already passed');
    } else {
      weekday = Number(req.body.weekday);
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw bad('Pick a day of the week');
    }
    const ins = db.prepare('INSERT INTO classes (org_id,title,weekday,on_date,start_time,end_time,created_by) VALUES (?,?,?,?,?,?,?)').run(id, title, weekday, onDate, start, end, req.user.id);
    audit(db, req.user, 'class.create', Number(ins.lastInsertRowid));
    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  });

  r.delete('/orgs/:id/classes/:cid', requireUser, (req, res) => {
    const id = toId(req.params.id); mustLead(req, id);
    const c = getClass(toId(req.params.cid)); if (c.org_id !== id) throw notFound('Class not found');
    db.prepare('UPDATE classes SET active=0 WHERE id=?').run(c.id); // keep attendance history
    audit(db, req.user, 'class.remove', c.id);
    res.json({ ok: true });
  });

  // ---- Shooters: see their church's classes, sign up, check in ---------------
  r.get('/classes/mine', requireUser, (req, res) => {
    const person = req.user.person;
    if (!person || !person.org_id) return res.json({ classes: [] });
    const t = now();
    const rows = db.prepare('SELECT c.*,o.name AS org_name FROM classes c JOIN orgs o ON o.id=c.org_id WHERE c.org_id=? AND c.active=1 AND o.archived_at IS NULL').all(person.org_id);
    const out = rows.map((c) => {
      const next = nextDate(c, t); if (!next) return null;
      const mine = db.prepare('SELECT signed_up_at,checked_in_at FROM class_attendance WHERE class_id=? AND on_date=? AND person_id=?').get(c.id, next, person.id);
      return { ...classView(c), next_date: next, ...windowFor(c, t), coming: !!mine, checked_in: !!(mine && mine.checked_in_at) };
    }).filter(Boolean).sort((a, b) => (a.next_date + a.start_time).localeCompare(b.next_date + b.start_time));
    res.json({ classes: out });
  });

  r.post('/classes/:id/attend', requireUser, (req, res) => {
    const c = getClass(toId(req.params.id)); const person = req.user.person;
    if (!person || person.org_id !== c.org_id) throw forbidden('This class is for another church');
    const t = now(), w = windowFor(c, t), today = localDate(t);
    const action = String(req.body.action || '');
    if ((action === 'coming' || action === 'here') && !inSeason(db, person.id)) throw forbidden(NOT_IN_SEASON);
    if (c.org_archived) throw bad('This church is archived');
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
    const rows = db.prepare('SELECT c.*,o.name AS org_name FROM classes c JOIN orgs o ON o.id=c.org_id WHERE c.active=1 AND o.archived_at IS NULL').all().filter((c) => occursOn(c, today));
    rows.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.org_name.localeCompare(b.org_name));
    res.json({ today, classes: rows.map((c) => ({ ...classView(c), ...windowFor(c, t), people: attendees(c.id, today) })) });
  });

  // A range officer can check someone in (or add a walk-in) by hand.
  r.post('/range/classes/:id/checkin', requireScorer, (req, res) => {
    const c = getClass(toId(req.params.id)); const today = localDate(now());
    if (!occursOn(c, today)) throw bad('This class is not on today');
    const pid = toId(req.body.person_id);
    if (!db.prepare('SELECT 1 FROM people WHERE id=?').get(pid)) throw notFound('Person not found');
    if (!req.body.undo && !inSeason(db, pid)) throw forbidden(NOT_IN_SEASON);
    if (c.org_archived) throw bad('This church is archived');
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
module.exports.helpers = { occursOn, nextDate, windowFor, localDate, inSeason, NOT_IN_SEASON };
