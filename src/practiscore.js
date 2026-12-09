'use strict';
// PractiScore import helpers.
//
// PractiScore has no public API. What it does give you is a match export: a `.psc` file,
// which is a ZIP holding `match_def.json` (competitors + stages) and `match_scores.json`
// (per-stage, per-competitor string times, procedurals, DNF). We read that directly.
// We also accept a plain CSV (see parseResultsCsv) for results typed up from any source.
const zlib = require('node:zlib');

const MAX_UNCOMPRESSED = 50 * 1024 * 1024;

/** Minimal ZIP reader (stored + deflate). Returns Map(name -> Buffer). */
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a valid .psc/.zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip directory');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (buf.readUInt32LE(localOff) !== 0x04034b50) throw new Error('Corrupt zip entry');
    const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    const comp = buf.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = Buffer.from(comp);
    else if (method === 8) data = zlib.inflateRawSync(comp, { maxOutputLength: MAX_UNCOMPRESSED });
    else throw new Error('Unsupported zip compression');
    total += data.length;
    if (total > MAX_UNCOMPRESSED) throw new Error('File is too large');
    files.set(name, data);
  }
  return files;
}

/** Build a zip (stored) — used by tests to make fixtures. */
function writeZip(entries) {
  const crc32 = (b) => { let c, crc = ~0; for (let i = 0; i < b.length; i++) { c = (crc ^ b[i]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; };
  const locals = [], centrals = [];
  let off = 0;
  for (const [name, content] of Object.entries(entries)) {
    const nm = Buffer.from(name), data = Buffer.from(content), crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, data); centrals.push(ch, nm);
    off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

const normName = (s) => {
  let n = String(s || '').trim();
  if (n.includes(',')) { const [last, first] = n.split(',').map((x) => x.trim()); n = `${first} ${last}`; }
  return n.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
};

/** Read a .psc buffer into a neutral structure. */
function parsePsc(buf) {
  const files = readZip(buf);
  const defRaw = files.get('match_def.json'), scoresRaw = files.get('match_scores.json');
  if (!defRaw) throw new Error('match_def.json not found — is this a PractiScore .psc export?');
  const def = JSON.parse(defRaw.toString('utf8'));
  const scores = scoresRaw ? JSON.parse(scoresRaw.toString('utf8')) : { match_scores: [] };

  const shooters = new Map();
  for (const s of def.match_shooters || []) {
    if (s.sh_del) continue;
    const uid = s.sh_uuid || s.sh_uid;
    shooters.set(uid, { uid, name: `${s.sh_fn || ''} ${s.sh_ln || ''}`.trim(), email: s.sh_eml || '' });
  }
  const stages = (def.match_stages || []).map((st) => ({ uuid: st.stage_uuid, number: st.stage_number, name: st.stage_name || `Stage ${st.stage_number}` }));
  const entries = [];
  for (const st of scores.match_scores || []) {
    for (const sc of st.stage_stagescores || []) {
      const sh = shooters.get(sc.shtr);
      if (!sh) continue;
      const times = (sc.str || []).map(Number).filter((n) => Number.isFinite(n));
      entries.push({
        stage_uuid: st.stage_uuid, shooter_uid: sc.shtr,
        raw: times.reduce((a, b) => a + b, 0), procedurals: Number(sc.proc) || 0,
        dnf: !!sc.dnf, shot: times.length > 0 && !sc.dnf,
      });
    }
  }
  return { matchId: def.match_id || '', matchName: def.match_name || 'PractiScore match', matchDate: def.match_date || '', stages, shooters: [...shooters.values()], entries };
}

/** RFC-4180-ish CSV parser. Returns array of rows (arrays of strings). */
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; }
    else cur += c;
  }
  row.push(cur); if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

function csvObjects(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
const pick = (o, keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== '') return o[k]; return ''; };

/** CSV cells beginning = + - @ are neutralised so exports don't run formulas in Excel. */
const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

function parseRosterCsv(text) {
  return csvObjects(text).map((o, i) => {
    let name = pick(o, ['name', 'full_name', 'member', 'cst_member_name']);
    if (!name) name = `${pick(o, ['first_name', 'first'])} ${pick(o, ['last_name', 'last'])}`.trim();
    const rawCwp = pick(o, ['cwp_exp', 'cwp', 'sc_cwp_exp', 'cwp_expiration', 'permit_exp']);
    const cwp_exp = normDate(rawCwp);
    // bad_cwp: a date that was filled in but couldn't be read, so the preview can say so instead of dropping it silently.
    return { line: i + 2, name, church: pick(o, ['church', 'team', 'team_name', 'org', 'organization', 'business']), email: pick(o, ['email', 'e_mail']).toLowerCase(), cwp_exp, bad_cwp: rawCwp && !cwp_exp ? rawCwp : undefined };
  });
}

/** Accepts 7/15/2029, 2029-07-15; returns ISO yyyy-mm-dd or '' */
function normDate(s) {
  s = String(s || '').trim();
  if (!s) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  let y, mo, d;
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s))) { mo = +m[1]; d = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
  else return '';
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return dt.toISOString().slice(0, 10);
}

/** Guess which board item a stage/course label is for. */
function guessItemKey(label, items) {
  const l = String(label || '').toLowerCase().replace(/\s*\+\s*/g, '+').replace(/\s+/g, ' ');
  if (/(^|[^a-z0-9])a2\+1($|[^a-z0-9])/.test(l)) return items.find((i) => i.key === 'a2p1')?.key || null;
  for (const it of items) {
    if (it.kind !== 'time') continue;
    const k = it.name.toLowerCase().replace(/\s+/g, ' ');
    if (k.length < 2) continue;
    if (new RegExp(`(^|[^a-z0-9+])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9+])`).test(l)) return it.key;
  }
  return null;
}

/** Results CSV: name[,email],course,raw_time[,procedurals][,points_down] */
function parseResultsCsv(text, items) {
  return csvObjects(text).map((o, i) => {
    const course = pick(o, ['course', 'stage', 'item', 'course_type']);
    return {
      line: i + 2, name: pick(o, ['name', 'shooter', 'competitor', 'member']), email: pick(o, ['email']).toLowerCase(),
      item_key: guessItemKey(course, items), course_label: course,
      raw: Number(pick(o, ['raw_time', 'raw', 'time'])) || null,
      procedurals: Number(pick(o, ['procedurals', 'proc', 'procs'])) || 0,
      points_down: Number(pick(o, ['points_down', 'pd', 'down'])) || 0,
      date: pick(o, ['date', 'match_date', 'recorded_at']),
    };
  });
}

/** Match an imported name/email to roster people. people: [{id,name,email}] */
function matchPerson(people, { name, email }) {
  if (email) {
    const e = people.filter((p) => p.email && p.email.toLowerCase() === email.toLowerCase());
    if (e.length === 1) return { person: e[0] };
  }
  const n = normName(name);
  if (!n) return { reason: 'No name' };
  const hits = people.filter((p) => normName(p.name) === n);
  if (hits.length === 1) return { person: hits[0] };
  if (hits.length > 1) return { reason: 'Several people share this name — add an email to disambiguate' };
  return { reason: 'No one on the roster has this name' };
}

module.exports = { readZip, writeZip, parsePsc, parseCsv, csvObjects, csvCell, parseRosterCsv, parseResultsCsv, guessItemKey, matchPerson, normName, normDate };
