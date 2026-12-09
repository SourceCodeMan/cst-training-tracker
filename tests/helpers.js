'use strict';
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { ensureAdmin } = require('../src/bootstrap');

/** Start the real app on an ephemeral port with a fresh in-memory DB. */
async function startServer() {
  const db = openDb(':memory:');
  ensureAdmin(db, 'admin@example.com', 'admin-password-1');
  const app = createApp({ db });
  const server = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { db, app, server, base, close: () => new Promise((r) => server.close(r)) };
}

/** Fetch client with its own cookie jar (one per simulated browser). */
function client(base) {
  let cookie = '';
  async function call(method, path, body, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (body !== undefined && !opts.raw) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : (opts.raw ? body : JSON.stringify(body)) });
    for (const sc of res.headers.getSetCookie?.() || []) {
      const [pair] = sc.split(';');
      cookie = /=\s*$/.test(pair) ? '' : pair;
    }
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b = {}) => call('PUT', p, b), patch: (p, b = {}) => call('PATCH', p, b), del: (p) => call('DELETE', p), call };
}

async function signup(base, name, email, extra = {}) {
  const c = client(base);
  const r = await c.post('/api/auth/signup', { accept_terms: true, name, email, password: 'password-123', ...extra });
  if (r.status !== 201) throw new Error('signup failed: ' + r.text);
  return c;
}
async function loginAdmin(base) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-password-1' });
  if (r.status !== 200) throw new Error('admin login failed: ' + r.text);
  return c;
}

/** Runs can only be recorded for someone signed up for today's class, in a session they are in. This puts the
 *  person in a "Test session" (through their church, or on their own) and signs them up for its all-day class today. */
function testSession(db) {
  const t = db.prepare("SELECT id FROM training_sessions WHERE name='Test session'").get();
  return t ? t.id : Number(db.prepare("INSERT INTO training_sessions (name,code) VALUES ('Test session','STEST01')").run().lastInsertRowid);
}
function signUpToday(s, personId) {
  const db = s.db;
  const p = db.prepare('SELECT org_id FROM people WHERE id=?').get(personId); if (!p) return null;
  // Use the newest session they are already in; otherwise put them in a "Test session".
  const theirs = require('../src/realm').personSessionIds(db, personId);
  const sid = theirs.length ? db.prepare(`SELECT id FROM training_sessions WHERE id IN (${theirs.join(',')}) ORDER BY id DESC`).get().id : testSession(db);
  if (theirs.length) { /* already in it */ } else if (p.org_id) db.prepare('INSERT OR IGNORE INTO session_orgs (session_id,org_id) VALUES (?,?)').run(sid, p.org_id);
  else db.prepare('INSERT OR IGNORE INTO session_people (session_id,person_id) VALUES (?,?)').run(sid, personId);
  const d = new Date(), ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const c = db.prepare("SELECT id FROM classes WHERE session_id=? AND on_date=? AND title='Test class'").get(sid, ymd)
    || { id: Number(db.prepare("INSERT INTO classes (session_id,title,on_date,start_time,end_time) VALUES (?,'Test class',?,'00:00','23:59')").run(sid, ymd).lastInsertRowid) };
  db.prepare('INSERT OR IGNORE INTO class_attendance (class_id,on_date,person_id) VALUES (?,?,?)').run(c.id, ymd, personId);
  return c.id;
}
/** Record a run the way Range Entry does, after making sure the shooter is signed up for tonight. */
function scoreRun(s, c, body) {
  if (body && body.person_id) signUpToday(s, body.person_id);
  return c.post('/api/admin/results', body);
}
module.exports = { startServer, client, signup, loginAdmin, signUpToday, scoreRun, testSession };
