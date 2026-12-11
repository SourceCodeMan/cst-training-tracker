'use strict';
// Shot Tracker: a shooter's own target sessions from the phone camera (live hole detection runs in the
// browser; see public/js/shotdetect.mjs). Private to the account that made them.
// Meant for the paid individual plan (users.individual_plan); open to every signed-in account until that exists.
const express = require('express');
const { requireUser } = require('../auth');
const { bad, notFound, str, toId } = require('../http');

const MAX_SHOTS = 300;
const MAX_PHOTO = 3 * 1024 * 1024; // characters of the data URL, about 2.2 MB of JPEG
const PHOTO_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

function cleanShots(v) {
  if (!Array.isArray(v)) throw bad('Shots must be a list');
  if (v.length > MAX_SHOTS) throw bad(`At most ${MAX_SHOTS} shots`);
  return v.map((s) => {
    const x = Number(s && s.x), y = Number(s && s.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) throw bad('Each shot needs x and y between 0 and 1');
    const t = s.t == null ? null : Number(s.t);
    return { x: Math.round(x * 1e5) / 1e5, y: Math.round(y * 1e5) / 1e5, t: Number.isFinite(t) && t >= 0 ? Math.round(t * 10) / 10 : null, manual: !!s.manual };
  });
}
const dim = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= 10000 ? n : null; };

const out = (r, withPhoto) => {
  const shots = JSON.parse(r.shots || '[]');
  const o = { id: r.id, title: r.title, distance: r.distance, gun: r.gun, notes: r.notes, shots, shot_count: shots.length, has_photo: !!r.photo, photo_w: r.photo_w, photo_h: r.photo_h, created_at: r.created_at, updated_at: r.updated_at };
  if (withPhoto) o.photo = r.photo;
  return o;
};

module.exports = (ctx) => {
  const { db } = ctx;
  const r = express.Router();
  r.use(requireUser);
  const mine = (req) => db.prepare('SELECT * FROM target_sessions WHERE id=? AND user_id=?').get(toId(req.params.id), req.user.id) || (() => { throw notFound('Target session not found'); })();

  r.get('/', (req, res) => {
    const rows = db.prepare("SELECT id,title,distance,gun,notes,shots,photo_w,photo_h,created_at,updated_at,(photo IS NOT NULL) AS photo FROM target_sessions WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT 200").all(req.user.id);
    res.json({ sessions: rows.map((x) => out(x, false)) });
  });

  r.get('/:id', (req, res) => res.json({ session: out(mine(req), true) }));

  r.post('/', (req, res) => {
    const b = req.body || {};
    const title = str(b.title, 120) || 'Target session';
    const shots = cleanShots(b.shots || []);
    let photo = null;
    if (b.photo != null && b.photo !== '') {
      if (typeof b.photo !== 'string' || b.photo.length > MAX_PHOTO || !PHOTO_RE.test(b.photo)) throw bad('The photo must be a JPEG under about 2 MB');
      photo = b.photo;
    }
    const info = db.prepare('INSERT INTO target_sessions (user_id,title,distance,gun,notes,shots,photo,photo_w,photo_h) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(req.user.id, title, str(b.distance, 40) || null, str(b.gun, 80) || null, str(b.notes, 2000) || null, JSON.stringify(shots), photo, photo ? dim(b.photo_w) : null, photo ? dim(b.photo_h) : null);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  r.patch('/:id', (req, res) => {
    const row = mine(req), b = req.body || {};
    const next = {
      title: b.title !== undefined ? (str(b.title, 120) || row.title) : row.title,
      distance: b.distance !== undefined ? str(b.distance, 40) || null : row.distance,
      gun: b.gun !== undefined ? str(b.gun, 80) || null : row.gun,
      notes: b.notes !== undefined ? str(b.notes, 2000) || null : row.notes,
      shots: b.shots !== undefined ? JSON.stringify(cleanShots(b.shots)) : row.shots,
    };
    db.prepare("UPDATE target_sessions SET title=?,distance=?,gun=?,notes=?,shots=?,updated_at=datetime('now') WHERE id=?").run(next.title, next.distance, next.gun, next.notes, next.shots, row.id);
    res.json({ ok: true });
  });

  r.delete('/:id', (req, res) => {
    db.prepare('DELETE FROM target_sessions WHERE id=?').run(mine(req).id);
    res.json({ ok: true });
  });
  return r;
};
