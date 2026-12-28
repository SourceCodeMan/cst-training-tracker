'use strict';
const express = require('express');
const { requireUser, isOrgAdmin } = require('../auth');
const realm = require('../realm');
const { bad, forbidden, notFound, str, toId, optNum, audit, getSettings, EMAIL_RE, randomCode, ApiError } = require('../http');
const { loadBoard, personDetail, activeItems, permitInfo, sessionList } = require('../boardData');
const { csvCell, normDate } = require('../practiscore');
const billing = require('../billing');
const { tx } = require('../db');

module.exports = (ctx) => {
  const { db } = ctx;
  const r = express.Router();

  const getPerson = (id) => db.prepare('SELECT * FROM people WHERE id=?').get(id) || (() => { throw notFound('Person not found'); })();
  const getOrg = (id) => db.prepare('SELECT * FROM orgs WHERE id=?').get(id) || (() => { throw notFound('Organization not found'); })();
  const mustOrgAdmin = (req, orgId) => { if (!req.user) throw new (require('../http').ApiError)(401, 'Please sign in'); if (!isOrgAdmin(req.user, orgId)) throw forbidden('You are not an admin of this organization'); };

  r.get('/items', requireUser, (_req, res) => res.json({ items: activeItems(db) }));

  // ---- Board -------------------------------------------------------------
  // One session at a time: the people in it and the scores shot in it. Everyone sees only sessions they are
  // part of (see src/realm.js). "All sessions" is for the program admin, or a leader looking at their own church.
  function boardFor(req) {
    if (!req.user) throw new ApiError(401, 'Please sign in');
    const orgId = req.query.org ? toId(req.query.org) : null;
    if (orgId) getOrg(orgId);
    const visible = realm.visibleSessionIds(db, req.user);
    const ownChurch = orgId && isOrgAdmin(req.user, orgId);
    const mayAll = req.user.is_admin || ownChurch;
    const pool = orgId ? (req.user.is_admin ? realm.orgSessionIds(db, orgId) : realm.orgSessionIds(db, orgId).filter((id) => visible.includes(id))) : visible;
    const sessions = sessionList(db, pool);
    let sessionId;
    if (req.query.session === 'all') { if (!mayAll) throw forbidden('Pick a session'); sessionId = 'all'; }
    else if (req.query.session) { sessionId = toId(req.query.session); if (!pool.includes(sessionId)) throw forbidden('You are not part of that session'); }
    // The program admin starts on everything; everyone else on their newest session.
    else sessionId = req.user.is_admin && !orgId ? 'all' : sessions.length ? sessions[0].id : (mayAll ? 'all' : null);
    if (orgId && !ownChurch && !req.user.is_admin && sessionId == null) throw forbidden('You do not share a session with this organization');
    const sort = str(req.query.sort, 30) || 'a2';
    const dir = req.query.dir === 'desc' ? 'desc' : 'asc';
    const data = sessionId == null ? { items: activeItems(db), rows: [], summary: null, orgGoals: {} } : loadBoard(db, { sessionId, orgId, sort, dir, viewer: req.user });
    const cur = sessions.find((x) => x.id === sessionId);
    return { orgId, sort, dir, data: { ...data, session: sessionId, sessionName: sessionId === 'all' ? 'All sessions' : cur ? cur.name : null, sessions, canAll: !!mayAll } };
  }

  r.get('/board', (req, res) => {
    const { orgId, sort, dir, data } = boardFor(req);
    const org = orgId ? db.prepare('SELECT id,name FROM orgs WHERE id=?').get(orgId) : null;
    res.json({ scope: org ? { type: 'org', org } : { type: 'team' }, sort, dir, programName: getSettings(db).program_name, ...data });
  });

  r.get('/board.csv', (req, res) => {
    const { data } = boardFor(req);
    const head = ['Name', 'Organization', 'CWP exp', ...data.items.map((i) => i.name)];
    const fmt = (it, c) => (!c.best ? '' : it.kind === 'check' ? 'X' : it.kind === 'pair' ? (c.best.value2 != null ? `${c.best.value}/${c.best.value2}` : `${c.best.value}`) : c.best.value);
    const lines = [head.map(csvCell).join(',')];
    for (const row of data.rows) lines.push([row.name, row.org_name || 'Independent', row.cwp_exp || '', ...data.items.map((it) => fmt(it, row.cells[it.key]))].map(csvCell).join(','));
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="rangelogix-board-${String(data.sessionName || 'board').replace(/[^\w-]+/g, '-')}.csv"`).send(lines.join('\r\n') + '\r\n');
  });

  // ---- A person's scores + goals ----------------------------------------
  r.get('/people/:id', requireUser, (req, res) => {
    const p = getPerson(toId(req.params.id));
    const scope = realm.scoreScope(db, req.user, p);
    if (scope == null) throw forbidden();
    let sessionId = 'all';
    if (req.query.session && req.query.session !== 'all') { sessionId = toId(req.query.session); if (scope !== 'all' && !scope.includes(sessionId)) throw forbidden('You are not part of that session'); }
    const out = personDetail(db, p, { scope, sessionId, showPermit: realm.canSeePermit(db, req.user, p) });
    res.json({ ...out, canEdit: realm.canEditPerson(db, req.user, p) });
  });

  r.patch('/people/:id', requireUser, (req, res) => {
    const p = getPerson(toId(req.params.id));
    if (!realm.canEditPerson(db, req.user, p)) throw forbidden();
    const name = req.body.name !== undefined ? str(req.body.name, 100) : p.name;
    if (!name) throw bad('Name is required');
    let email = p.email;
    if (req.body.email !== undefined) { email = str(req.body.email, 200).toLowerCase() || null; if (email && !EMAIL_RE.test(email)) throw bad('Invalid email'); }
    let cwp = p.cwp_exp;
    if (req.body.cwp_exp !== undefined) { const raw = str(req.body.cwp_exp, 20); cwp = raw ? normDate(raw) : null; if (raw && !cwp) throw bad('Date must look like 2029-07-15 or 7/15/2029'); }
    // Church: a shooter can leave theirs (go Independent); joining one takes its join code (/auth/join) or
    // accepting its leader's invitation, so nobody can walk into a church's sessions uninvited. Program admins can set anyone's.
    let orgId = p.org_id;
    if (req.body.org_id !== undefined) {
      if (!(req.user.is_admin || p.user_id === req.user.id)) throw forbidden('Only the shooter or a program admin can change their organization');
      orgId = req.body.org_id === null || req.body.org_id === '' ? null : getOrg(toId(req.body.org_id)).id;
      if (orgId && orgId !== p.org_id && !req.user.is_admin) throw forbidden('To join an organization, enter its join code, or ask its leader to invite you by your email.');
      if (orgId && orgId !== p.org_id && getOrg(orgId).archived_at) throw bad('That organization is no longer active');
      if (orgId && orgId !== p.org_id) { const gate = billing.canAddPeople(db, orgId); if (!gate.ok) throw bad(gate.reason); }
    }
    db.prepare('UPDATE people SET name=?,email=?,cwp_exp=?,org_id=? WHERE id=?').run(name, email, cwp, orgId, p.id);
    if (orgId !== p.org_id) audit(db, req.user, 'person.set_church', `${p.id}:${orgId ?? 'independent'}`);
    res.json({ ok: true });
  });

  // Church names for the "My church" picker in Edit profile.
  // Churches don't see every other church: only their own and ones they share a session with (the admin sees all).
  r.get('/churches', requireUser, (req, res) => {
    const all = db.prepare('SELECT id,name FROM orgs WHERE archived_at IS NULL ORDER BY name').all();
    if (req.user.is_admin) return res.json({ orgs: all });
    const sess = realm.visibleSessionIds(db, req.user);
    const ok = new Set(sess.length ? db.prepare(`SELECT org_id FROM session_orgs WHERE session_id IN (${sess.map(() => '?').join(',')})`).all(...sess).map((r) => r.org_id) : []);
    if (req.user.person && req.user.person.org_id) ok.add(req.user.person.org_id);
    for (const o of req.user.orgAdminOf) ok.add(o.id);
    res.json({ orgs: all.filter((o) => ok.has(o.id)) });
  });

  function validateGoal(item, body) {
    if (body.value == null || body.value === '') return null;
    const value = Number(body.value), value2 = optNum(body.value2);
    if (item.kind === 'check') throw bad('This item does not have a goal');
    if (!Number.isFinite(value) || value <= 0 || value > (item.kind === 'time' ? 3600 : 100)) throw bad('Goal is out of range');
    if (item.kind === 'pair') {
      if (!Number.isInteger(value)) throw bad('Goal must be a whole number');
      if (value2 != null && (!Number.isInteger(value2) || value2 < 0 || value2 > 100)) throw bad('A-zone goal must be a whole number');
      return { value, value2 };
    }
    return { value, value2: null };
  }
  const itemByKey = (key) => db.prepare('SELECT * FROM items WHERE key=? AND active=1').get(key) || (() => { throw notFound('Unknown course'); })();

  r.put('/people/:id/goals/:key', requireUser, (req, res) => {
    const p = getPerson(toId(req.params.id));
    if (!realm.canEditPerson(db, req.user, p)) throw forbidden();
    const item = itemByKey(req.params.key);
    const g = validateGoal(item, req.body);
    if (!g) db.prepare('DELETE FROM person_goals WHERE person_id=? AND item_key=?').run(p.id, item.key);
    else db.prepare(`INSERT INTO person_goals (person_id,item_key,value,value2,updated_by) VALUES (?,?,?,?,?)
      ON CONFLICT(person_id,item_key) DO UPDATE SET value=excluded.value,value2=excluded.value2,updated_by=excluded.updated_by,updated_at=datetime('now')`).run(p.id, item.key, g.value, g.value2, req.user.id);
    res.json({ ok: true, goal: g });
  });

  // ---- Churches the caller can manage -----------------------------------
  const orgView = (o, withSecrets) => {
    const acct = billing.getAccount(db, 'org', o.id);
    return { id: o.id, name: o.name, people: billing.seatUsage(db, o.id), join_code: withSecrets ? o.join_code : undefined, logo_url: logoUrl(o.id), archived_at: o.archived_at || null,
      billing: { plan: acct.plan, plan_label: billing.PLANS[acct.plan]?.label || acct.plan, status: acct.status, seat_limit: acct.seat_limit ?? billing.PLANS[acct.plan]?.seatLimit ?? null,
        has_billing_account: !!acct.provider_customer_id, renews: acct.current_period_end || null } };
  };

  r.get('/orgs', requireUser, (req, res) => {
    const rows = req.user.is_admin ? db.prepare('SELECT * FROM orgs ORDER BY name').all()
      : db.prepare('SELECT o.* FROM orgs o JOIN org_admins a ON a.org_id=o.id WHERE a.user_id=? ORDER BY o.name').all(req.user.id);
    res.json({ orgs: rows.map((o) => orgView(o, true)) });
  });

  r.get('/orgs/:id', requireUser, (req, res) => {
    const id = toId(req.params.id); const o = getOrg(id); mustOrgAdmin(req, id);
    const admins = db.prepare('SELECT u.id,u.name,u.email FROM org_admins a JOIN users u ON u.id=a.user_id WHERE a.org_id=? ORDER BY u.name').all(id);
    const roster = db.prepare('SELECT id,name,email,cwp_exp,user_id IS NOT NULL AS has_account, claim_code FROM people WHERE org_id=? AND active=1 ORDER BY name').all(id);
    const ids = realm.orgSessionIds(db, id);
    const sessions = ids.length ? db.prepare(`SELECT s.id,s.name,s.starts_on,s.ends_on,s.archived_at IS NOT NULL AS archived,COALESCE(u.business_name,u.name,'Program') AS instructor,
      (SELECT COUNT(*) FROM session_orgs x WHERE x.session_id=s.id) AS churches
      FROM training_sessions s LEFT JOIN users u ON u.id=s.owner_user_id WHERE s.id IN (${ids.map(() => '?').join(',')}) ORDER BY COALESCE(s.starts_on,s.created_at) DESC`).all(...ids).map((x) => ({ ...x, archived: !!x.archived })) : [];
    const invites = db.prepare('SELECT id,email FROM roster_invites WHERE org_id=? ORDER BY id').all(id);
    res.json({ org: orgView(o, true), admins, sessions, invites, roster: roster.map((p) => ({ ...p, cwp_status: permitInfo(db, p.cwp_exp), has_account: !!p.has_account, claim_code: p.has_account ? undefined : p.claim_code })) });
  });

  r.patch('/orgs/:id', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    const name = str(req.body.name, 100); if (!name) throw bad('Name is required');
    db.prepare('UPDATE orgs SET name=? WHERE id=?').run(name, id);
    res.json({ ok: true });
  });

  // ---- Church logo ---------------------------------------------------------
  // The browser shrinks the picture before upload, so 100 KB is plenty. SVG is refused (it can carry script).
  const LOGO_MAX = 100 * 1024;
  const sniffImage = (b) => (b.length > 3 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png'
    : b.length > 2 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
      : b.length > 11 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null);
  r.put('/orgs/:id/logo', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    const buf = Buffer.from(String(req.body.data || ''), 'base64');
    if (!buf.length) throw bad('No image received');
    if (buf.length > LOGO_MAX) throw bad('That image is too large. Use one under 100 KB.');
    const type = sniffImage(buf); if (!type) throw bad('Use a PNG, JPEG or WebP image');
    db.prepare("UPDATE orgs SET logo=?,logo_type=?,logo_updated=strftime('%Y%m%d%H%M%f','now') WHERE id=?").run(buf, type, id);
    audit(db, req.user, 'org.logo', id);
    res.json({ ok: true, logo_url: logoUrl(id) });
  });
  r.delete('/orgs/:id/logo', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    db.prepare('UPDATE orgs SET logo=NULL,logo_type=NULL,logo_updated=NULL WHERE id=?').run(id);
    audit(db, req.user, 'org.logo_remove', id);
    res.json({ ok: true });
  });
  r.get('/orgs/:id/logo', requireUser, (req, res) => {
    const o = db.prepare('SELECT logo,logo_type FROM orgs WHERE id=?').get(toId(req.params.id));
    if (!o || !o.logo) throw notFound('No logo');
    res.set({ 'Content-Type': o.logo_type, 'Cache-Control': 'private, max-age=604800' }); // the URL carries ?v=, so a new logo is a new URL
    res.end(Buffer.from(o.logo));
  });
  function logoUrl(orgId) {
    const o = db.prepare('SELECT logo_updated FROM orgs WHERE id=?').get(orgId);
    return o && o.logo_updated ? `/api/orgs/${orgId}/logo?v=${o.logo_updated}` : null;
  }

  r.post('/orgs/:id/rotate-code', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    const code = randomCode(6);
    db.prepare('UPDATE orgs SET join_code=? WHERE id=?').run(code, id);
    audit(db, req.user, 'org.rotate_code', id);
    res.json({ join_code: code });
  });

  r.put('/orgs/:id/goals/:key', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    const item = itemByKey(req.params.key);
    const g = validateGoal(item, req.body);
    if (!g) db.prepare('DELETE FROM org_goals WHERE org_id=? AND item_key=?').run(id, item.key);
    else db.prepare(`INSERT INTO org_goals (org_id,item_key,value,value2,updated_by) VALUES (?,?,?,?,?)
      ON CONFLICT(org_id,item_key) DO UPDATE SET value=excluded.value,value2=excluded.value2,updated_by=excluded.updated_by,updated_at=datetime('now')`).run(id, item.key, g.value, g.value2, req.user.id);
    res.json({ ok: true, goal: g });
  });

  r.post('/orgs/:id/people', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    const name = str(req.body.name, 100); if (!name) throw bad('Name is required');
    const email = str(req.body.email, 200).toLowerCase() || null; if (email && !EMAIL_RE.test(email)) throw bad('Invalid email');
    const rawCwp = str(req.body.cwp_exp, 20); const cwp = rawCwp ? normDate(rawCwp) : null; if (rawCwp && !cwp) throw bad('Date must look like 2029-07-15 or 7/15/2029');
    const gate = billing.canAddPeople(db, id); if (!gate.ok) throw new (require('../http').ApiError)(402, gate.reason);
    if (email) {
      const existing = db.prepare('SELECT p.* FROM people p LEFT JOIN users u ON u.id=p.user_id WHERE lower(u.email)=? OR lower(p.email)=? ORDER BY p.user_id IS NULL LIMIT 1').get(email, email);
      if (existing && existing.org_id === id) throw bad(`${existing.name} is already on your roster`);
      if (existing && existing.org_id != null) throw bad('That person is on another organization’s roster. They can leave it from their profile, or that organization can remove them.');
      // A leader sees and edits everything about the people on their roster, so someone who is already in the app
      // has to accept first. The program admin, and leaders adding themselves, add directly.
      if (existing && !(req.user.is_admin || existing.user_id === req.user.id)) {
        if (existing.user_id == null) throw bad('Someone with that email has a training record but no account yet. Ask them to create an account, then add them here.');
        db.prepare('INSERT OR IGNORE INTO roster_invites (org_id,person_id,email,invited_by) VALUES (?,?,?,?)').run(id, existing.id, email, req.user.id);
        audit(db, req.user, 'org.invite_person', `${id}:${existing.id}`);
        return res.status(201).json({ invited: true });
      }
      if (existing) {
        db.prepare('DELETE FROM roster_invites WHERE org_id=? AND person_id=?').run(id, existing.id);
        db.prepare('UPDATE people SET org_id=?, cwp_exp=COALESCE(?,cwp_exp) WHERE id=?').run(id, cwp, existing.id);
        audit(db, req.user, 'org.add_existing', `${id}:${existing.id}`);
        return res.status(201).json({ id: existing.id, linked: true, name: existing.name });
      }
    }
    const code = randomCode(8);
    const ins = db.prepare('INSERT INTO people (org_id,name,email,cwp_exp,claim_code) VALUES (?,?,?,?,?)').run(id, name, email, cwp, code);
    res.status(201).json({ id: Number(ins.lastInsertRowid), claim_code: code });
  });

  // ---- Roster invitations: the leader can take one back; only the person can answer it ----
  r.delete('/orgs/:id/invites/:iid', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    db.prepare('DELETE FROM roster_invites WHERE id=? AND org_id=?').run(toId(req.params.iid), id);
    audit(db, req.user, 'org.invite_cancel', `${id}:${req.params.iid}`);
    res.json({ ok: true });
  });
  r.get('/roster-invites', requireUser, (req, res) => {
    const pid = req.user.person ? req.user.person.id : null;
    res.json({ invites: pid == null ? [] : db.prepare('SELECT i.id,o.name AS org_name FROM roster_invites i JOIN orgs o ON o.id=i.org_id WHERE i.person_id=? AND o.archived_at IS NULL ORDER BY i.id').all(pid) });
  });
  r.post('/roster-invites/:iid/:answer(accept|decline)', requireUser, (req, res) => {
    const i = db.prepare('SELECT * FROM roster_invites WHERE id=?').get(toId(req.params.iid));
    if (!i || !req.user.person || req.user.person.id !== i.person_id) throw notFound('That invitation is no longer there');
    const accept = req.params.answer === 'accept';
    if (accept) {
      const p = getPerson(i.person_id);
      if (getOrg(i.org_id).archived_at) throw bad('That organization is no longer active');
      if (p.org_id != null && p.org_id !== i.org_id) throw bad('You are already on an organization’s roster. Leave it from your profile first.');
      if (p.org_id == null) { const gate = billing.canAddPeople(db, i.org_id); if (!gate.ok) throw bad(gate.reason); }
    }
    tx(db, () => {
      if (accept) db.prepare('UPDATE people SET org_id=? WHERE id=?').run(i.org_id, i.person_id);
      db.prepare('DELETE FROM roster_invites WHERE id=?').run(i.id);
      audit(db, req.user, `org.invite_${req.params.answer}`, `${i.org_id}:${i.person_id}`);
    });
    res.json({ ok: true });
  });

  // Take someone off this church's roster (their scores are kept; they become Independent).
  r.delete('/orgs/:id/people/:pid', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    const p = getPerson(toId(req.params.pid));
    if (p.org_id !== id) throw notFound('Person is not on this roster');
    db.prepare('UPDATE people SET org_id=NULL WHERE id=?').run(p.id);
    audit(db, req.user, 'org.remove_person', `${p.id} from ${id}`);
    res.json({ ok: true });
  });

  r.post('/orgs/:id/admins', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    const email = str(req.body.email, 200).toLowerCase();
    const u = db.prepare('SELECT id FROM users WHERE email=?').get(email);
    if (!u) throw bad('No account with that email yet. Ask them to sign up first, then add them here.');
    db.prepare('INSERT OR IGNORE INTO org_admins (org_id,user_id) VALUES (?,?)').run(id, u.id);
    audit(db, req.user, 'org.add_admin', `${email} -> ${id}`);
    res.status(201).json({ ok: true });
  });

  r.delete('/orgs/:id/admins/:uid', requireUser, (req, res) => {
    const id = toId(req.params.id); getOrg(id); mustOrgAdmin(req, id);
    const uid = toId(req.params.uid);
    const n = db.prepare('SELECT COUNT(*) c FROM org_admins WHERE org_id=?').get(id).c;
    if (n <= 1 && !req.user.is_admin) throw bad('An organization needs at least one admin');
    db.prepare('DELETE FROM org_admins WHERE org_id=? AND user_id=?').run(id, uid);
    audit(db, req.user, 'org.remove_admin', `${uid} from ${id}`);
    res.json({ ok: true });
  });

  r.post('/feedback', requireUser, (req, res) => {
    const message = str(req.body.message, 2000); if (!message) throw bad('Please write a message');
    db.prepare('INSERT INTO feedback (user_id,page,message) VALUES (?,?,?)').run(req.user.id, str(req.body.page, 200), message);
    res.status(201).json({ ok: true });
  });

  return r;
};
