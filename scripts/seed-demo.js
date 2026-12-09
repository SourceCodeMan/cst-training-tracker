'use strict';
// Fictional demo data shaped like the posted sheet. Safe to run on a throwaway DB.
//   npm run demo   (loads this into ./data-demo once, then starts the site)
const path = require('node:path');
const { openDb } = require('../src/db');
const { hashPassword } = require('../src/auth');
const { computeFinal } = require('../src/scoring');
const { randomCode } = require('../src/http');

function seedDemo(db) {
  const orgs = ['Riverside Chapel', 'Hilltop Baptist', 'Grace Fellowship', 'Eastgate Worship'].map((n) => Number(db.prepare('INSERT INTO orgs (name,join_code) VALUES (?,?)').run(n, randomCode(6)).lastInsertRowid));
  const names = ['Alex Morgan', 'Blake Rivera', 'Casey Nguyen', 'Dana Whitfield', 'Eli Park', 'Frankie Oduya', 'Gray Sullivan', 'Harper Lindqvist', 'Indy Castellano', 'Jordan Pruitt', 'Kai Bellamy', 'Logan Fitch', 'Morgan Ibarra', 'Nico Hargrove'];
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const ins = db.prepare('INSERT INTO people (org_id,name,email,cwp_exp,claim_code) VALUES (?,?,?,?,?)');
  const res = db.prepare('INSERT INTO results (person_id,item_key,value,value2,raw_time,procedurals,points_down,gun,sights,source) VALUES (?,?,?,?,?,?,?,?,?,?)');
  names.forEach((n, i) => {
    const pid = Number(ins.run(i % 5 === 4 ? null : orgs[i % 4], n, `${n.split(' ')[0].toLowerCase()}@example.test`, `${2027 + (i % 4)}-0${1 + (i % 9)}-15`, randomCode(8)).lastInsertRowid);
    if (i % 7 !== 6) res.run(pid, 'ro_attend', 1, null, null, null, null, null, null, 'seed');
    if (i % 7 !== 6) { const a = 25 - (rnd() < 0.3 ? 1 : 0); res.run(pid, 'ro_target', a, Math.floor(15 + rnd() * 10), null, null, null, null, null, 'seed'); }
    if (rnd() < 0.8) res.run(pid, 'four_corners', Math.round((14 + rnd() * 26) * 100) / 100, null, null, null, null, null, null, 'seed');
    for (const [k, base, span] of [['a2', 36, 34], ['a3', 52, 40], ['a2p1', 55, 40], ['h3', 62, 45]]) {
      if (k !== 'a2' && rnd() < 0.45) continue;
      if (k === 'a2' && i % 7 === 6) continue;
      const raw = Math.round((base + rnd() * span) * 100) / 100, proc = rnd() < 0.2 ? 1 : 0, pd = rnd() < 0.3 ? 1 : 0;
      res.run(pid, k, computeFinal(raw, proc, pd), null, raw, proc, pd, 'Glock 48', rnd() < 0.5 ? 'Dot' : 'Irons', 'seed');
    }
    if (rnd() < 0.6) res.run(pid, 'cc_qual', 25 - Math.floor(rnd() * 3), Math.floor(14 + rnd() * 11), null, null, null, null, null, 'seed');
    if (rnd() < 0.35) res.run(pid, 'fast', Math.round((5 + rnd() * 9) * 100) / 100, null, null, null, null, null, null, 'seed');
  });
  const user = (email, name, admin) => Number(db.prepare('INSERT INTO users (email,name,password_hash,is_admin) VALUES (?,?,?,?)').run(email, name, hashPassword('demo-password'), admin ? 1 : 0).lastInsertRowid);
  const uChurch = user('church@example.test', 'Pat Pastor', false); db.prepare('INSERT INTO org_admins (org_id,user_id) VALUES (?,?)').run(orgs[0], uChurch);
  const uShooter = user('shooter@example.test', 'Alex Morgan', false);
  db.prepare('UPDATE people SET user_id=? WHERE name=?').run(uShooter, 'Alex Morgan');
  user('admin@example.test', 'Program Admin', true);
  db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('board_visibility','members')").run();
  return { orgs };
}
module.exports = { seedDemo };

if (require.main === module) {
  const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data-demo');
  require('node:fs').mkdirSync(dir, { recursive: true });
  const db = openDb(path.join(dir, 'cst.db'));
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n) { console.log('Demo data is already loaded in', dir); process.exit(0); }
  seedDemo(db);
  console.log('Demo data loaded. Logins (password "demo-password"): admin@example.test, church@example.test, shooter@example.test');
}
