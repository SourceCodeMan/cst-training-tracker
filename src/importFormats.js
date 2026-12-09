'use strict';
// Other programs' exports that the Results import understands, recognised from the file itself.
//
//  practiscore_results  PractiScore's "results" export (the .txt sent to USPSA.org). Lines start with a section
//                       letter: D/F/H are the headers for competitors (E), stages (G) and stage scores (I).
//                       Confirmed against a real export (PractiScore 1.682, iOS).
//  simple_shot_timer    Simple Shot Timer (Android/iOS), one string: "shot,cycle,time_s,split_s,manual".
//  simple_shot_timer_all  Simple Shot Timer, whole history: "string_id,created_at,...,time_s,split_s,...".
//                       Both confirmed from the app's open-source export code, not from a file off a phone.
//  timer                Any other shot-timer CSV with a time column (and maybe shot, split, string, date).
//                       Column names are guessed; this covers apps that don't publish a format.
//
// A timer export has no shooter or course in it, so the person importing picks both. Each string becomes one run:
// its time is the last shot's time (added up across cycles, which restart the clock).
const { parseCsv } = require('./practiscore');

const lower = (s) => String(s || '').trim().toLowerCase();

function detectFormat(text) {
  const t = String(text || '').replace(/^﻿/, '');
  if (/^\$PRACTISCORE\b.*RESULTS/m.test(t) || /^H Gun,Stage,Comp,/m.test(t)) return 'practiscore_results';
  const first = lower(t.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#')) || '');
  if (first.startsWith('shot,cycle,time_s,split_s')) return 'simple_shot_timer';
  if (first.startsWith('string_id,created_at,') && first.includes('time_s')) return 'simple_shot_timer_all';
  const cols = first.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
  const hasName = cols.some((c) => ['name', 'shooter', 'competitor', 'member', 'email'].includes(c));
  const hasCourse = cols.some((c) => ['course', 'stage', 'item', 'course_type'].includes(c));
  if (hasName && hasCourse) return 'csv';
  if (!hasName && cols.some(isTimeCol)) return 'timer';
  return 'csv';
}

const isTimeCol = (c) => /^(time|time_s|time \(s\)|shot time|total|total time|elapsed|seconds|time_sec)$/.test(c);
const isSplitCol = (c) => /^(split|split_s|splits|split time|split \(s\))$/.test(c);

/** PractiScore results export. Stages keyed "G<gun>-<number>"; scores carry raw time and procedurals. */
function parsePractiScoreResults(text) {
  const info = {}, header = {}, rows = { E: [], G: [], I: [] }, pair = { E: 'D', G: 'F', I: 'H' };
  for (const raw of String(text).replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    if (line.startsWith('$INFO ')) { const i = line.indexOf(':'); if (i > 0) info[line.slice(6, i).trim()] = line.slice(i + 1).trim(); continue; }
    if (line[1] !== ' ') continue;
    // PractiScore doesn't quote fields, so split on commas only.
    const sec = line[0], fields = line.slice(2).split(',');
    if ('DFH'.includes(sec)) header[sec] = fields; else if (rows[sec]) rows[sec].push(fields);
  }
  for (const s of Object.keys(pair)) if (!header[pair[s]]) throw new Error('This looks like a PractiScore results file, but part of it is missing. Export it again from PractiScore.');
  const obj = (sec, f) => Object.fromEntries(header[pair[sec]].map((k, i) => [k.trim(), (f[i] ?? '').trim()]));
  const comps = new Map(rows.E.map((f) => { const o = obj('E', f); return [o.Comp, { name: `${o.FirstName || ''} ${o.LastName || ''}`.trim(), email: lower(o.Email) }]; }));
  const stages = rows.G.map((f) => obj('G', f)).filter((o) => o.ScoringType !== 'Chrono')
    .map((o) => ({ uuid: `G${o.Guntype || ''}-${o.Number}`, number: Number(o.Number), name: o.Stage_name || `Stage ${o.Number}` }));
  const known = new Set(stages.map((s) => s.uuid));
  const entries = [];
  for (const f of rows.I) {
    const o = obj('I', f);
    const uuid = `G${o.Gun || ''}-${o.Stage}`, comp = comps.get(o.Comp);
    if (!known.has(uuid) || !comp) continue;
    const time = Number(o.Time);
    // DQ/DNF shooters get placeholder rows with no real time.
    if (o.DQ === 'Yes' || o.DNF === 'Yes' || !(time > 0)) continue;
    entries.push({ stage_uuid: uuid, comp: o.Comp, name: comp.name, email: comp.email, raw: time, procedurals: Number(o.Procedural) || 0 });
  }
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(info['Match date'] || '');
  return { matchName: info['Match name'] || 'PractiScore match', matchDate: d ? `${d[3]}-${d[1].padStart(2, '0')}-${d[2].padStart(2, '0')} 12:00:00` : null, stages, entries };
}

/** Shot-timer CSVs: a list of strings, each { ref, at, shots, time }. */
function parseTimerStrings(text, format) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/);
  let at = null;
  // Simple Shot Timer puts "# created_at=..." under the header of a single-string export.
  for (const l of lines) { const m = /^#.*created_at=(\S+)/.exec(l); if (m) at = m[1]; }
  const grid = parseCsv(lines.filter((l) => !l.startsWith('#')).join('\n')).filter((r) => r.some((c) => String(c).trim()));
  if (grid.length < 2) throw new Error('No shots found in that timer file');
  const head = grid[0].map(lower);
  const col = (test) => head.findIndex(test);
  const iTime = col(isTimeCol), iSplit = col(isSplitCol);
  const iString = col((c) => /^(string_id|string|string #|string no|run|run_id|drill_id)$/.test(c));
  const iCycle = col((c) => c === 'cycle');
  const iDate = col((c) => /^(created_at|date|datetime|timestamp|recorded_at)$/.test(c));
  if (iTime < 0 && iSplit < 0) throw new Error('Could not find a time column in that timer file');
  const groups = new Map();
  for (const r of grid.slice(1)) {
    const key = iString >= 0 ? String(r[iString]).trim() || '1' : '1';
    if (!groups.has(key)) groups.set(key, { ref: key, at: iDate >= 0 ? String(r[iDate]).trim() : at, rows: [] });
    groups.get(key).rows.push(r);
  }
  const out = [];
  for (const g of groups.values()) {
    let time = 0;
    if (iTime >= 0) {
      // Cycles restart the clock: add up the last time of each cycle.
      const byCycle = new Map();
      for (const r of g.rows) { const c = iCycle >= 0 ? String(r[iCycle]) : '0'; const t = Number(r[iTime]); if (t > 0) byCycle.set(c, Math.max(byCycle.get(c) || 0, t)); }
      time = [...byCycle.values()].reduce((a, b) => a + b, 0);
    } else time = g.rows.reduce((a, r) => a + (Number(r[iSplit]) || 0), 0);
    if (time > 0) out.push({ ref: `${format}:${g.ref}:${g.at || ''}`, at: g.at, shots: g.rows.length, time: Math.round(time * 100) / 100 });
  }
  if (!out.length) throw new Error('No shots with a time found in that timer file');
  return out;
}

const FORMAT_LABELS = {
  practiscore_results: 'PractiScore results export',
  simple_shot_timer: 'Simple Shot Timer (one string)',
  simple_shot_timer_all: 'Simple Shot Timer (history)',
  timer: 'Shot-timer CSV',
  csv: 'Results CSV',
};

module.exports = { detectFormat, parsePractiScoreResults, parseTimerStrings, FORMAT_LABELS };
