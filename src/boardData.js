'use strict';
const { buildBoard, sortRows, summarize, cwpStatus } = require('./scoring');
const realm = require('./realm');
const { getSettings } = require('./http');

const activeItems = (db) => db.prepare('SELECT * FROM items WHERE active=1 ORDER BY sort_order, id').all();

/** Sessions for a picker: [{id,name}], newest first. */
function sessionList(db, ids) {
  if (!ids.length) return [];
  return db.prepare(`SELECT id,name FROM training_sessions WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY COALESCE(starts_on,created_at) DESC, id DESC`).all(...ids);
}

function permitInfo(db, cwp, today) {
  const warn = Number(getSettings(db).cwp_warning_days) || 60;
  return cwpStatus(cwp, today, warn);
}

/**
 * Board rows for one session (or every session: sessionId 'all', which only the admin or a church's own leader gets).
 * orgId narrows it to one church. Scores shown are only those recorded in the session.
 */
function loadBoard(db, { sessionId, orgId = null, sort = 'a2', dir = 'asc', viewer = null, today } = {}) {
  const items = activeItems(db);
  const all = sessionId === 'all';
  const ids = all ? null : realm.sessionPeopleIds(db, sessionId);
  const people = db.prepare(`SELECT p.id,p.user_id,p.name,p.org_id,o.name AS org_name,p.cwp_exp
    FROM people p LEFT JOIN orgs o ON o.id=p.org_id WHERE p.active=1 AND p.archived_at IS NULL AND o.archived_at IS NULL ${orgId ? 'AND p.org_id=?' : ''}`)
    .all(...(orgId ? [orgId] : [])).filter((p) => all || ids.includes(p.id));
  const pids = people.map((p) => p.id);
  const ph = pids.map(() => '?').join(',') || 'NULL';
  const results = db.prepare(`SELECT id,person_id,item_key,value,value2,qualified,recorded_at FROM results WHERE person_id IN (${ph}) ${all ? '' : 'AND session_id=?'}`)
    .all(...pids, ...(all ? [] : [sessionId]));
  const personGoals = db.prepare(`SELECT person_id,item_key,value,value2 FROM person_goals WHERE person_id IN (${ph})`).all(...pids);
  const orgGoals = db.prepare('SELECT org_id,item_key,value,value2 FROM org_goals').all();

  let rows = buildBoard({ people, items, results, personGoals, orgGoals });
  rows = sortRows(rows, items, sort, dir);
  // Permit expiry is sensitive: only the person, their church's leaders, their instructors and the admin see it.
  rows = rows.map((r) => {
    const can = viewer && realm.canSeePermit(db, viewer, r);
    const { user_id, ...rest } = r;
    return { ...rest, mine: !!(viewer && user_id === viewer.id), cwp_exp: can ? r.cwp_exp : undefined, cwp_status: can ? permitInfo(db, r.cwp_exp, today) : undefined };
  });
  const orgGoalMap = {};
  if (orgId) for (const g of orgGoals.filter((g) => g.org_id === orgId)) orgGoalMap[g.item_key] = { value: g.value, value2: g.value2 };
  const summary = summarize(rows, items, (k) => orgGoalMap[k] || null);
  return { items, rows, summary, orgGoals: orgGoalMap };
}

/** A person's scores and goals. scope: 'all' or the session ids the viewer may see; sessionId picks one ('all' = every visible one). */
function personDetail(db, person, { scope = 'all', sessionId = 'all', today, showPermit = true } = {}) {
  const items = activeItems(db);
  let results = db.prepare('SELECT * FROM results WHERE person_id=? ORDER BY recorded_at DESC, id DESC').all(person.id);
  if (scope !== 'all') results = results.filter((r) => scope.includes(r.session_id));
  if (sessionId !== 'all') results = results.filter((r) => r.session_id === sessionId);
  const theirs = realm.personSessionIds(db, person.id).concat(db.prepare('SELECT DISTINCT session_id AS id FROM results WHERE person_id=? AND session_id IS NOT NULL').all(person.id).map((r) => r.id));
  const sessions = sessionList(db, [...new Set(theirs)].filter((id) => scope === 'all' || scope.includes(id)));
  const personGoals = db.prepare('SELECT person_id,item_key,value,value2 FROM person_goals WHERE person_id=?').all(person.id);
  const orgGoals = person.org_id ? db.prepare('SELECT org_id,item_key,value,value2 FROM org_goals WHERE org_id=?').all(person.org_id) : [];
  const base = { id: person.id, name: person.name, org_id: person.org_id, cwp_exp: person.cwp_exp };
  const [row] = buildBoard({ people: [base], items, results, personGoals, orgGoals });
  const org = person.org_id ? db.prepare('SELECT id,name FROM orgs WHERE id=?').get(person.org_id) : null;
  const history = {};
  for (const it of items) history[it.key] = results.filter((r) => r.item_key === it.key).map(({ id, value, value2, raw_time, procedurals, points_down, gun, sights, source, recorded_at, qualified }) => ({ id, value, value2, raw_time, procedurals, points_down, gun, sights, source, recorded_at, qualified }));
  return {
    person: { id: person.id, name: person.name, email: showPermit ? person.email : undefined, cwp_exp: showPermit ? person.cwp_exp : undefined, cwp_status: showPermit ? permitInfo(db, person.cwp_exp, today) : undefined, org, has_account: person.user_id != null },
    items, cells: row.cells, history, session: sessionId, sessions,
  };
}

module.exports = { loadBoard, personDetail, activeItems, getSettings, permitInfo, sessionList };
