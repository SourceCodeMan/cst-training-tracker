'use strict';
const { DatabaseSync } = require('node:sqlite');

// Ordered, append-only migrations. Never edit a shipped migration; add a new one.
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE orgs (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    join_code TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE org_admins (
    org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (org_id, user_id)
  );
  -- A roster entry. May exist before the person has an account (user_id NULL).
  CREATE TABLE people (
    id INTEGER PRIMARY KEY,
    user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    org_id INTEGER REFERENCES orgs(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    email TEXT COLLATE NOCASE,
    cwp_exp TEXT,
    claim_code TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX people_org ON people(org_id);
  CREATE INDEX people_email ON people(email);
  -- Columns on the board. kind: time (lower better) | pair (on-target/A-zone, higher better)
  --                            | check (done/not done)
  CREATE TABLE items (
    id INTEGER PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK (kind IN ('time','pair','check')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    pass_value REAL,
    pass_value2 REAL,
    perfect_value REAL,
    perfect_value2 REAL,
    range_course INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );
  -- Every recorded attempt. The board shows the best per person/item.
  CREATE TABLE results (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL REFERENCES items(key) ON UPDATE CASCADE,
    value REAL,
    value2 REAL,
    raw_time REAL,
    procedurals INTEGER,
    points_down INTEGER,
    gun TEXT,
    sights TEXT,
    qualified INTEGER,
    source TEXT NOT NULL DEFAULT 'manual',
    source_ref TEXT,
    client_id TEXT UNIQUE,
    note TEXT,
    recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX results_person ON results(person_id, item_key);
  CREATE UNIQUE INDEX results_source_ref ON results(source, source_ref) WHERE source_ref IS NOT NULL;
  CREATE TABLE person_goals (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL REFERENCES items(key) ON UPDATE CASCADE,
    value REAL, value2 REAL,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (person_id, item_key)
  );
  CREATE TABLE org_goals (
    org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL REFERENCES items(key) ON UPDATE CASCADE,
    value REAL, value2 REAL,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (org_id, item_key)
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  -- Billing seam. Owner can be an org (per-church) or a user (per-person); nothing is
  -- charged yet. See docs/BILLING.md.
  CREATE TABLE billing_accounts (
    id INTEGER PRIMARY KEY,
    owner_type TEXT NOT NULL CHECK (owner_type IN ('org','user')),
    owner_id INTEGER NOT NULL,
    plan TEXT NOT NULL DEFAULT 'trial',
    status TEXT NOT NULL DEFAULT 'trialing',
    seat_limit INTEGER,
    provider TEXT,
    provider_customer_id TEXT,
    current_period_end TEXT,
    UNIQUE (owner_type, owner_id)
  );
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    user_id INTEGER,
    action TEXT NOT NULL,
    detail TEXT,
    at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE feedback (
    id INTEGER PRIMARY KEY,
    user_id INTEGER,
    page TEXT,
    message TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // v2: range-officer role, password reset links.
  `
  ALTER TABLE users ADD COLUMN is_scorer INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE INDEX results_recorded ON results(recorded_at);
  `,
  // v3: optional church logo (small PNG/JPEG/WebP, re-encoded in the browser before upload).
  `
  ALTER TABLE orgs ADD COLUMN logo BLOB;
  ALTER TABLE orgs ADD COLUMN logo_type TEXT;
  ALTER TABLE orgs ADD COLUMN logo_updated TEXT;
  `,
  // v4: class schedule and check-in. A class repeats weekly (weekday 0=Sun..6) or happens once (on_date).
  // Times are local wall-clock "HH:MM". Attendance is per class per date.
  `
  CREATE TABLE classes (
    id INTEGER PRIMARY KEY,
    org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    weekday INTEGER CHECK (weekday BETWEEN 0 AND 6),
    on_date TEXT,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK ((weekday IS NULL) <> (on_date IS NULL))
  );
  CREATE INDEX classes_org ON classes(org_id);
  CREATE TABLE class_attendance (
    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    on_date TEXT NOT NULL,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    signed_up_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now')),
    checked_in_at TEXT,
    checked_in_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    PRIMARY KEY (class_id, on_date, person_id)
  );
  `,
  // v5: keep history. People and churches are archived, not deleted; a hard delete is only allowed
  // for a record with no history, or one archived more than RETENTION_YEARS ago. Range runs remember their class.
  `
  ALTER TABLE people ADD COLUMN archived_at TEXT;
  ALTER TABLE orgs ADD COLUMN archived_at TEXT;
  ALTER TABLE results ADD COLUMN class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL;
  UPDATE people SET archived_at=datetime('now') WHERE active=0;
  `,
  // v6: Stripe webhook events already applied (Stripe can send the same event more than once).
  `
  CREATE TABLE stripe_events (id TEXT PRIMARY KEY, type TEXT NOT NULL, received_at TEXT NOT NULL DEFAULT (datetime('now')));
  `,
  // v7: self-serve roles. A church's instructor code lets someone sign up as a range officer;
  // it is separate from the join code that members use, and only leaders can see it.
  `
  ALTER TABLE orgs ADD COLUMN instructor_code TEXT;
  UPDATE orgs SET instructor_code = 'I' || substr(hex(randomblob(4)), 1, 6) WHERE instructor_code IS NULL;
  CREATE TRIGGER orgs_instructor_code AFTER INSERT ON orgs WHEN NEW.instructor_code IS NULL
  BEGIN UPDATE orgs SET instructor_code = 'I' || substr(hex(randomblob(4)), 1, 6) WHERE id = NEW.id; END;
  `,
];
const RETENTION_YEARS = 5;

const DEFAULT_ITEMS = [
  // key, name, detail, kind, range_course, pass1, pass2, perfect1, perfect2
  ['ro_attend', 'Range Orientation', 'Range Orientation Course completed', 'check', 0],
  ['ro_target', 'R.O. Target Qual', 'Load 5 shots, 15 sec, on target / A-zone, 9′ 15′ 21′ 36′ 45′, 25 rds', 'pair', 0, 25, null, 25, 25],
  ['four_corners', '4 Corners 4x4', '4 Corners 4x4 qual course', 'time', 0],
  ['a2', 'A2', 'Active Shooter Action Course, 2 shots body per position, 20 rds', 'time', 1],
  ['a3', 'A3', 'Active Shooter Action Course, 3 shots body per position, 30 rds', 'time', 1],
  ['a2p1', 'A2+1', 'Active Shooter Action Course, 2 body + 1 head per position, 30 rds', 'time', 1],
  ['h3', 'H3', 'Active Shooter Action Course, 3 shots head per position, 30 rds', 'time', 1],
  ['cc_qual', 'CC Qual Target', 'CC qual target score (on target / A-zone), 30 rds', 'pair', 0, 25, null, 25, 25],
  ['fast', 'FAST Drill', 'Concealed: 2 head, reload, 4 body, 25 rds', 'time', 0],
];

const DEFAULT_SETTINGS = {
  board_visibility: 'private', // private | members | public
  procedural_seconds: '3',
  points_down_seconds: '1',
  program_name: 'Safety Team Training Program',
  cwp_warning_days: '60',
};

function openDb(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  migrate(db);
  seedDefaults(db);
  return db;
}

function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (v INTEGER NOT NULL)');
  const row = db.prepare('SELECT v FROM schema_version').get();
  let v = row ? row.v : 0;
  if (!row) db.prepare('INSERT INTO schema_version (v) VALUES (0)').run();
  for (; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.prepare('UPDATE schema_version SET v = ?').run(v + 1);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
}

function seedDefaults(db) {
  const hasItems = db.prepare('SELECT COUNT(*) c FROM items').get().c;
  if (!hasItems) {
    const ins = db.prepare(`INSERT INTO items (key,name,detail,kind,sort_order,range_course,pass_value,pass_value2,perfect_value,perfect_value2)
      VALUES (?,?,?,?,?,?,?,?,?,?)`);
    DEFAULT_ITEMS.forEach((it, i) => ins.run(it[0], it[1], it[2], it[3], i, it[4], it[5] ?? null, it[6] ?? null, it[7] ?? null, it[8] ?? null));
  }
  const setIns = db.prepare('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) setIns.run(k, v);
  // The app is for businesses too: databases still on the old default name move to the new one.
  // A name an admin typed in Settings is left alone.
  db.prepare("UPDATE settings SET value=? WHERE key='program_name' AND value='Church Safety Team Training Program'").run(DEFAULT_SETTINGS.program_name);
}

// Run fn inside a transaction.
function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { openDb, tx, MIGRATIONS, RETENTION_YEARS };
