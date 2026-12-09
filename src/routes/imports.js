'use strict';
const express = require('express');
const { requireAdmin } = require('../auth');
const { bad, audit, scoringCfg, ApiError, randomCode } = require('../http');
const { parsePsc, parseRosterCsv, parseResultsCsv, guessItemKey, matchPerson, normName } = require('../practiscore');
const { computeFinal } = require('../scoring');
const { tx } = require('../db');
const billing = require('../billing');

/** PractiScore dates look like '2014-04-28 02:32:26.183' (iOS adds stray spaces); CSV dates like 7/15/2026. */
function toSqlDate(v) {
  const s = String(v || '').trim().replace(/\s+/g, ' ');
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4] || '12'}:${m[5] || '00'}:${m[6] || '00'}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')} 12:00:00`;
  return null;
}

module.exports = (ctx) => {
  const { db } = ctx;
  const r = express.Router();
  r.use(requireAdmin);

  const timeItems = () => db.prepare("SELECT * FROM items WHERE kind='time' AND active=1 ORDER BY sort_order").all();

  // ---- Roster CSV ------------------------------------------------------
  // POST { csv, commit }  -> preview (default) or apply. Matching people are updated, others created.
  r.post('/roster', (req, res) => {
    const rows = parseRosterCsv(String(req.body.csv || ''));
    if (!rows.length) throw bad('No rows found. The first line must be a header such as: name,church,email,cwp_exp');
    if (rows.length > 2000) throw bad('Import at most 2000 rows at a time');
    const orgs = new Map(db.prepare('SELECT id,name FROM orgs').all().map((o) => [o.name.toLowerCase(), o.id]));
    const people = db.prepare('SELECT id,name,email,org_id FROM people').all();
    const plan = rows.map((row) => {
      if (!row.name) return { ...row, action: 'skip', reason: 'No name' };
      const m = matchPerson(people, row);
      const orgKnown = !row.church || orgs.has(row.church.toLowerCase());
      return { ...row, action: m.person ? 'update' : 'create', person_id: m.person?.id, newOrg: !orgKnown, ambiguous: m.reason && m.reason.startsWith('Several') ? m.reason : undefined };
    });
    const counts = { create: plan.filter((p) => p.action === 'create' && !p.ambiguous).length, update: plan.filter((p) => p.action === 'update').length, skip: plan.filter((p) => p.action === 'skip' || p.ambiguous).length, newChurches: [...new Set(plan.filter((p) => p.newOrg).map((p) => p.church))] };
    const badDates = plan.filter((p) => p.bad_cwp && p.action !== 'skip').map((p) => ({ line: p.line, name: p.name, value: p.bad_cwp }));
    if (!req.body.commit) return res.json({ preview: true, counts, badDates, rows: plan.slice(0, 300) });

    const blocked = [];
    tx(db, () => {
      for (const c of counts.newChurches) { const ins = db.prepare('INSERT INTO orgs (name,join_code) VALUES (?,?)').run(c, randomCode(6)); orgs.set(c.toLowerCase(), Number(ins.lastInsertRowid)); }
      for (const row of plan) {
        if (row.action === 'skip' || row.ambiguous) continue;
        const orgId = row.church ? orgs.get(row.church.toLowerCase()) : null;
        if (row.action === 'update') {
          db.prepare('UPDATE people SET org_id=COALESCE(?,org_id),email=COALESCE(NULLIF(?,\'\'),email),cwp_exp=COALESCE(NULLIF(?,\'\'),cwp_exp) WHERE id=?').run(orgId, row.email, row.cwp_exp, row.person_id);
        } else {
          const gate = billing.canAddPeople(db, orgId);
          if (!gate.ok) { blocked.push({ name: row.name, reason: gate.reason }); continue; }
          db.prepare('INSERT INTO people (org_id,name,email,cwp_exp,claim_code) VALUES (?,?,?,?,?)').run(orgId, row.name, row.email || null, row.cwp_exp || null, randomCode(8));
        }
      }
      audit(db, req.user, 'import.roster', JSON.stringify(counts));
    });
    res.json({ committed: true, counts, blocked });
  });

  // ---- PractiScore .psc or results CSV ---------------------------------
  // POST { filename, data(base64) | csv, mapping: {stageUuid: itemKey}, commit }
  r.post('/results', (req, res) => {
    const items = timeItems();
    const cfg = scoringCfg(db);
    const people = db.prepare('SELECT id,name,email FROM people WHERE active=1').all();
    let source, sourceTag, candidates = [], stages = null, matchName = '', csvSkipped = [], matchAt = null;

    if (req.body.data) {
      let psc;
      try { psc = parsePsc(Buffer.from(String(req.body.data), 'base64')); } catch (e) { throw bad(e.message || 'Could not read that file'); }
      matchName = psc.matchName; source = 'practiscore'; sourceTag = psc.matchId || normName(psc.matchName);
      matchAt = toSqlDate(psc.matchDate);
      const mapping = req.body.mapping || {};
      stages = psc.stages.map((s) => ({ ...s, suggested: guessItemKey(s.name, items), item_key: mapping[s.uuid] !== undefined ? mapping[s.uuid] : guessItemKey(s.name, items) }));
      const sh = new Map(psc.shooters.map((s) => [s.uid, s]));
      for (const e of psc.entries) {
        const st = stages.find((s) => s.uuid === e.stage_uuid); if (!st || !st.item_key) continue;
        if (e.dnf || !e.shot) continue;
        const s = sh.get(e.shooter_uid);
        candidates.push({ name: s.name, email: (s.email || '').toLowerCase(), item_key: st.item_key, raw: e.raw, procedurals: e.procedurals, points_down: 0, ref: `${sourceTag}:${e.stage_uuid}:${e.shooter_uid}`, at: matchAt });
      }
    } else if (req.body.csv) {
      source = 'csv'; matchName = 'CSV upload';
      const parsed = parseResultsCsv(String(req.body.csv), items);
      if (!parsed.length) throw bad('No rows found. Header should look like: name,course,raw_time,procedurals,points_down');
      const batch = require('node:crypto').createHash('sha1').update(String(req.body.csv)).digest('hex').slice(0, 10);
      candidates = parsed.filter((p) => p.item_key && p.raw).map((p) => ({ ...p, ref: `${batch}:${p.line}`, at: toSqlDate(p.date) }));
      csvSkipped = parsed.filter((p) => !p.item_key || !p.raw).map((p) => ({ name: p.name, reason: !p.item_key ? `Unknown course "${p.course_label}"` : 'No time' }));
    } else throw bad('Upload a .psc file or paste CSV');

    const exists = db.prepare('SELECT 1 FROM results WHERE source=? AND source_ref=?');
    const plan = candidates.map((c) => {
      const m = matchPerson(people, c);
      const final = computeFinal(c.raw, c.procedurals, c.points_down, cfg);
      if (!m.person) return { ...c, final, status: 'unmatched', reason: m.reason };
      if (exists.get(source, c.ref)) return { ...c, final, person_id: m.person.id, person_name: m.person.name, status: 'duplicate' };
      return { ...c, final, person_id: m.person.id, person_name: m.person.name, status: 'new' };
    });
    const counts = { new: plan.filter((p) => p.status === 'new').length, duplicate: plan.filter((p) => p.status === 'duplicate').length, unmatched: plan.filter((p) => p.status === 'unmatched').length };

    if (req.body.commit) {
      const ins = db.prepare(`INSERT INTO results (person_id,item_key,value,raw_time,procedurals,points_down,source,source_ref,note,recorded_by,recorded_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,COALESCE(?,datetime('now')))`);
      tx(db, () => { for (const p of plan) if (p.status === 'new') ins.run(p.person_id, p.item_key, p.final, p.raw, p.procedurals, p.points_down, source, p.ref, `Imported from ${matchName}`, req.user.id, p.at || null); });
      audit(db, req.user, 'import.results', `${source} ${matchName} ${JSON.stringify(counts)}`);
    }
    res.json({ committed: !!req.body.commit, source, matchName, stages, counts, items: items.map((i) => ({ key: i.key, name: i.name })), skipped: csvSkipped, rows: plan.slice(0, 500) });
  });

  return r;
};
module.exports.toSqlDate = toSqlDate;
