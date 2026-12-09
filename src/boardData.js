'use strict';
const { buildBoard, sortRows, summarize } = require('./scoring');
const { isOrgAdmin } = require('./auth');
const { getSettings } = require('./http');

const activeItems = (db) => db.prepare('SELECT * FROM items WHERE active=1 ORDER BY sort_order, id').all();

function canViewTeam(user, settings) {
  if (settings.board_visibility === 'public') return true;
  if (!user) return false;
  return user.is_admin || settings.board_visibility === 'members';
}

/** Load board rows. orgId=null means the whole program. */
function loadBoard(db, { orgId = null, sort = 'a2', dir = 'asc', viewer = null } = {}) {
  const items = activeItems(db);
  const people = db.prepare(`SELECT p.id,p.user_id,p.name,p.org_id,o.name AS org_name,p.cwp_exp
    FROM people p LEFT JOIN orgs o ON o.id=p.org_id WHERE p.active=1 ${orgId ? 'AND p.org_id=?' : ''}`).all(...(orgId ? [orgId] : []));
  const ids = people.map((p) => p.id);
  const ph = ids.map(() => '?').join(',') || 'NULL';
  const results = db.prepare(`SELECT id,person_id,item_key,value,value2,qualified,recorded_at FROM results WHERE person_id IN (${ph})`).all(...ids);
  const personGoals = db.prepare(`SELECT person_id,item_key,value,value2 FROM person_goals WHERE person_id IN (${ph})`).all(...ids);
  const orgGoals = db.prepare('SELECT org_id,item_key,value,value2 FROM org_goals').all();

  let rows = buildBoard({ people, items, results, personGoals, orgGoals });
  rows = sortRows(rows, items, sort, dir);
  // Permit expiry is sensitive: only the person, their church admins, and admins see it.
  rows = rows.map((r) => {
    const can = viewer && (viewer.is_admin || r.user_id === viewer.id || (r.org_id != null && isOrgAdmin(viewer, r.org_id)));
    const { user_id, ...rest } = r;
    return { ...rest, mine: !!(viewer && user_id === viewer.id), cwp_exp: can ? r.cwp_exp : undefined };
  });
  let orgGoalMap = {};
  if (orgId) for (const g of orgGoals.filter((g) => g.org_id === orgId)) orgGoalMap[g.item_key] = { value: g.value, value2: g.value2 };
  const summary = summarize(rows, items, (k) => orgGoalMap[k] || null);
  return { items, rows, summary, orgGoals: orgGoalMap };
}

function personDetail(db, person) {
  const items = activeItems(db);
  const results = db.prepare('SELECT * FROM results WHERE person_id=? ORDER BY recorded_at DESC, id DESC').all(person.id);
  const personGoals = db.prepare('SELECT person_id,item_key,value,value2 FROM person_goals WHERE person_id=?').all(person.id);
  const orgGoals = person.org_id ? db.prepare('SELECT org_id,item_key,value,value2 FROM org_goals WHERE org_id=?').all(person.org_id) : [];
  const base = { id: person.id, name: person.name, org_id: person.org_id, cwp_exp: person.cwp_exp };
  const [row] = buildBoard({ people: [base], items, results, personGoals, orgGoals });
  const org = person.org_id ? db.prepare('SELECT id,name FROM orgs WHERE id=?').get(person.org_id) : null;
  const history = {};
  for (const it of items) history[it.key] = results.filter((r) => r.item_key === it.key).map(({ id, value, value2, raw_time, procedurals, points_down, gun, sights, source, recorded_at, qualified }) => ({ id, value, value2, raw_time, procedurals, points_down, gun, sights, source, recorded_at, qualified }));
  return { person: { id: person.id, name: person.name, email: person.email, cwp_exp: person.cwp_exp, org, claim_code: undefined }, items, cells: row.cells, history };
}

module.exports = { loadBoard, personDetail, activeItems, canViewTeam, getSettings };
