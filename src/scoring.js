'use strict';
// Pure scoring logic: no DB, no HTTP. Everything here is unit-tested.

const round2 = (n) => Math.round(n * 100) / 100;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** final = raw time + procedurals * procSeconds + pointsDown * pdSeconds (Active Shooter Action Course) */
function computeFinal(raw, procedurals, pointsDown, cfg = {}) {
  const proc = isNum(cfg.procedural_seconds) ? cfg.procedural_seconds : 3;
  const pd = isNum(cfg.points_down_seconds) ? cfg.points_down_seconds : 1;
  return round2(raw + (procedurals || 0) * proc + (pointsDown || 0) * pd);
}

/** true when result a beats result b for this item kind. */
function isBetter(item, a, b) {
  if (!b) return true;
  if (!a) return false;
  if (item.kind === 'time') return a.value < b.value;
  if (item.kind === 'pair') {
    if (a.value !== b.value) return a.value > b.value;
    return (a.value2 ?? -1) > (b.value2 ?? -1);
  }
  return false; // check: first completion stands
}

function bestResult(item, results) {
  let best = null;
  for (const r of results) {
    if (item.kind === 'time' && !isNum(r.value)) continue;
    if (item.kind === 'pair' && !isNum(r.value)) continue;
    if (isBetter(item, r, best)) best = r;
  }
  return best;
}

function meetsThreshold(item, r, t1, t2) {
  if (!r || t1 == null) return false;
  if (item.kind === 'time') return r.value <= t1;
  if (item.kind === 'pair') {
    if (r.value < t1) return false;
    if (t2 == null) return true;
    return r.value2 != null && r.value2 >= t2;
  }
  return false;
}

/**
 * 'perfect' | 'pass' | null for a best result.
 * An explicit `qualified` flag on the result (1/0) wins; otherwise the item's thresholds decide.
 */
function cellStatus(item, best) {
  if (!best) return null;
  if (item.kind === 'check') return 'pass';
  if (meetsThreshold(item, best, item.perfect_value, item.perfect_value2)) return 'perfect';
  if (best.qualified === 1) return 'pass';
  if (best.qualified === 0) return null;
  return meetsThreshold(item, best, item.pass_value, item.pass_value2) ? 'pass' : null;
}

/** Did `best` reach `goal` ({value,value2})? null when there is no goal or no result. */
function goalMet(item, best, goal) {
  if (!goal || goal.value == null) return null;
  if (!best) return false;
  return meetsThreshold(item, best, goal.value, goal.value2);
}

function cleanGoal(g) {
  return g && g.value != null ? { value: g.value, value2: g.value2 ?? null } : null;
}

/**
 * Build the board.
 * people: [{id,name,org_id,org_name,cwp_exp}], items: active items (ordered),
 * results: all results for those people, personGoals: [{person_id,item_key,value,value2}],
 * orgGoals: [{org_id,item_key,value,value2}]
 */
function buildBoard({ people, items, results, personGoals = [], orgGoals = [] }) {
  const byPerson = new Map();
  for (const r of results) {
    const k = r.person_id + '|' + r.item_key;
    if (!byPerson.has(k)) byPerson.set(k, []);
    byPerson.get(k).push(r);
  }
  const pg = new Map(personGoals.map((g) => [g.person_id + '|' + g.item_key, g]));
  const og = new Map(orgGoals.map((g) => [g.org_id + '|' + g.item_key, g]));

  const rows = people.map((p) => {
    const cells = {};
    for (const it of items) {
      const list = byPerson.get(p.id + '|' + it.key) || [];
      const best = bestResult(it, list);
      const goal = cleanGoal(pg.get(p.id + '|' + it.key));
      const orgGoal = p.org_id ? cleanGoal(og.get(p.org_id + '|' + it.key)) : null;
      cells[it.key] = {
        best: best ? { id: best.id, value: best.value, value2: best.value2, qualified: best.qualified, recorded_at: best.recorded_at } : null,
        attempts: list.length,
        status: cellStatus(it, best),
        goal,
        goalMet: goalMet(it, best, goal),
        orgGoal,
        orgGoalMet: goalMet(it, best, orgGoal),
      };
    }
    return { ...p, cells };
  });
  return rows;
}

/** Sort rows by an item (best first, blanks last) or by name. */
function sortRows(rows, items, sortKey, dir = 'asc') {
  const item = items.find((i) => i.key === sortKey);
  const sign = dir === 'desc' ? -1 : 1;
  const nameCmp = (a, b) => a.name.localeCompare(b.name);
  if (sortKey === 'cwp') return [...rows].sort((a, b) => (!a.cwp_exp ? 1 : 0) - (!b.cwp_exp ? 1 : 0) || sign * String(a.cwp_exp || '').localeCompare(String(b.cwp_exp || '')) || nameCmp(a, b)); // soonest expiry first, blanks last
  if (sortKey === 'org') return [...rows].sort((a, b) => sign * (a.org_name || '\uffff').localeCompare(b.org_name || '\uffff') || nameCmp(a, b));
  if (!item) return [...rows].sort((a, b) => sign * nameCmp(a, b));
  return [...rows].sort((a, b) => {
    const ca = a.cells[item.key].best, cb = b.cells[item.key].best;
    if (!ca && !cb) return nameCmp(a, b);
    if (!ca) return 1;           // blanks always last, whichever direction
    if (!cb) return -1;
    let d;
    if (item.kind === 'time') d = ca.value - cb.value;
    else if (item.kind === 'pair') d = (cb.value - ca.value) || ((cb.value2 ?? -1) - (ca.value2 ?? -1));
    else d = 0;
    return d === 0 ? nameCmp(a, b) : sign * d;
  });
}

/** Per-item stats for a set of rows (the "team" or one church). */
function summarize(rows, items, goalLookup = () => null) {
  const out = {};
  for (const it of items) {
    const withResult = rows.filter((r) => r.cells[it.key].best);
    const passing = withResult.filter((r) => ['pass', 'perfect'].includes(r.cells[it.key].status));
    const goal = goalLookup(it.key);
    const meeting = goal ? rows.filter((r) => goalMet(it, r.cells[it.key].best, goal)).length : null;
    let avg = null, bestVal = null;
    if (it.kind === 'time' && withResult.length) {
      const vals = withResult.map((r) => r.cells[it.key].best.value);
      avg = round2(vals.reduce((a, b) => a + b, 0) / vals.length);
      bestVal = Math.min(...vals);
    }
    if (it.kind === 'pair' && withResult.length) {
      const vals = withResult.map((r) => r.cells[it.key].best.value);
      avg = round2(vals.reduce((a, b) => a + b, 0) / vals.length);
      bestVal = Math.max(...vals);
    }
    out[it.key] = { total: rows.length, withResult: withResult.length, passing: passing.length, goal, meetingGoal: meeting, avg, best: bestVal };
  }
  return out;
}

/** Validate/normalise a result payload for an item. Returns {error} or {data}. */
function normalizeResultInput(item, body, cfg) {
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const out = { value: null, value2: null, raw_time: null, procedurals: null, points_down: null };
  if (item.kind === 'check') {
    out.value = 1;
    return { data: out };
  }
  if (item.kind === 'time') {
    const raw = num(body.raw_time), val = num(body.value);
    const proc = num(body.procedurals) ?? 0, pd = num(body.points_down) ?? 0;
    if (raw != null) {
      if (!isNum(raw) || raw <= 0 || raw > 3600) return { error: 'Raw time must be between 0 and 3600 seconds' };
      if (!Number.isInteger(proc) || proc < 0 || proc > 50) return { error: 'Procedurals must be a whole number 0–50' };
      if (!Number.isInteger(pd) || pd < 0 || pd > 200) return { error: 'Points down must be a whole number 0–200' };
      out.raw_time = raw; out.procedurals = proc; out.points_down = pd;
      out.value = computeFinal(raw, proc, pd, cfg);
    } else if (val != null) {
      if (!isNum(val) || val <= 0 || val > 3600) return { error: 'Time must be between 0 and 3600 seconds' };
      out.value = round2(val);
    } else return { error: 'A time is required' };
    return { data: out };
  }
  // pair
  const v = num(body.value), v2 = num(body.value2);
  if (!isNum(v) || v < 0 || v > 100 || !Number.isInteger(v)) return { error: 'Score must be a whole number 0–100' };
  if (v2 != null && (!isNum(v2) || v2 < 0 || v2 > 100 || !Number.isInteger(v2))) return { error: 'A-zone must be a whole number 0–100' };
  out.value = v; out.value2 = v2;
  return { data: out };
}

/** Permit status for an ISO date: 'expired' | 'expiring' (within warnDays) | 'ok' | null (no date). */
function cwpStatus(iso, today = new Date().toISOString().slice(0, 10), warnDays = 60) {
  if (!iso) return null;
  if (iso < today) return 'expired';
  const days = Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 864e5);
  return days <= warnDays ? 'expiring' : 'ok';
}

module.exports = { cwpStatus, computeFinal, isBetter, bestResult, cellStatus, goalMet, buildBoard, sortRows, summarize, normalizeResultInput, round2, meetsThreshold };
