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
  // v8: instructors and sessions (Tom, Dec 2026).
  //  - An instructor (often a business) runs sessions, e.g. "2027 session". Each session has a code that
  //    churches (and independent shooters) use to enroll. Classes belong to a session; so does every score.
  //  - Who sees what follows the sessions: see src/realm.js.
  //  - Existing data moves into one session per year ("2026 session"), owned by the program (no owner),
  //    with every church enrolled, so nothing disappears. Existing range officers help run those sessions.
  //  - classes.org_id becomes optional, which needs a table rebuild (run with foreign keys off).
  { fkOff: true, sql: `
  ALTER TABLE users ADD COLUMN is_instructor INTEGER NOT NULL DEFAULT 0;
  -- Room for a paid individual plan (personal range tracking, watch data). Not used yet: joining a session stays free.
  ALTER TABLE users ADD COLUMN individual_plan TEXT;
  ALTER TABLE users ADD COLUMN business_name TEXT;
  CREATE TABLE training_sessions (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    code TEXT NOT NULL UNIQUE,
    starts_on TEXT,
    ends_on TEXT,
    archived_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  -- Helpers who run a session with its owner. role: instructor (co-instructor) | officer (range officer).
  CREATE TABLE session_staff (
    session_id INTEGER NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'officer' CHECK (role IN ('instructor','officer')),
    PRIMARY KEY (session_id, user_id)
  );
  CREATE TABLE session_orgs (
    session_id INTEGER NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
    org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (session_id, org_id)
  );
  CREATE INDEX session_orgs_org ON session_orgs(org_id);
  -- Shooters enrolled on their own (independents, or someone whose church isn't in the session).
  CREATE TABLE session_people (
    session_id INTEGER NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (session_id, person_id)
  );
  CREATE INDEX session_people_person ON session_people(person_id);
  -- An instructor's delegate has the instructor's powers in all of that instructor's sessions.
  CREATE TABLE instructor_delegates (
    instructor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (instructor_user_id, user_id)
  );
  ALTER TABLE results ADD COLUMN session_id INTEGER REFERENCES training_sessions(id) ON DELETE SET NULL;
  CREATE INDEX results_session ON results(session_id);

  -- One session per year that has data (and this year, if there is anything at all).
  INSERT INTO training_sessions (name, code, starts_on, ends_on)
    SELECT y || ' session', 'S' || substr(hex(randomblob(4)), 1, 6), y || '-01-01', y || '-12-31' FROM (
      SELECT DISTINCT substr(recorded_at, 1, 4) AS y FROM results
      UNION SELECT strftime('%Y', 'now') WHERE EXISTS (SELECT 1 FROM orgs) OR EXISTS (SELECT 1 FROM people)
    ) ORDER BY y;
  INSERT INTO session_orgs (session_id, org_id) SELECT s.id, o.id FROM training_sessions s, orgs o;
  INSERT OR IGNORE INTO session_people (session_id, person_id)
    SELECT DISTINCT s.id, r.person_id FROM results r JOIN people p ON p.id = r.person_id
      JOIN training_sessions s ON s.starts_on = substr(r.recorded_at, 1, 4) || '-01-01' WHERE p.org_id IS NULL;
  INSERT OR IGNORE INTO session_people (session_id, person_id)
    SELECT s.id, p.id FROM people p, training_sessions s WHERE p.org_id IS NULL AND s.starts_on = strftime('%Y', 'now') || '-01-01';
  UPDATE results SET session_id = (SELECT id FROM training_sessions s WHERE s.starts_on = substr(results.recorded_at, 1, 4) || '-01-01');
  INSERT OR IGNORE INTO session_staff (session_id, user_id, role) SELECT s.id, u.id, 'officer' FROM users u, training_sessions s WHERE u.is_scorer = 1;

  CREATE TABLE classes_new (
    id INTEGER PRIMARY KEY,
    session_id INTEGER REFERENCES training_sessions(id) ON DELETE CASCADE,
    org_id INTEGER REFERENCES orgs(id) ON DELETE SET NULL,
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
  INSERT INTO classes_new (id, session_id, org_id, title, weekday, on_date, start_time, end_time, active, created_by, created_at)
    SELECT c.id, (SELECT id FROM training_sessions ORDER BY starts_on DESC LIMIT 1), c.org_id, c.title, c.weekday, c.on_date, c.start_time, c.end_time, c.active, c.created_by, c.created_at FROM classes c;
  DROP TABLE classes;
  ALTER TABLE classes_new RENAME TO classes;
  CREATE INDEX classes_session ON classes(session_id);
  ` },
  // v9: record when each account accepted the Terms of Use and Privacy Policy, and which version.
  `ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;
   ALTER TABLE users ADD COLUMN terms_version TEXT;`,
  // v10: Shot Tracker (personal). A target session from the phone camera: numbered shots (x, y as 0..1 of the
  // photo), the still photo (JPEG data URL) and a few notes. Belongs to the account and goes with it.
  `
  CREATE TABLE target_sessions (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    distance TEXT,
    gun TEXT,
    notes TEXT,
    shots TEXT NOT NULL DEFAULT '[]',
    photo TEXT,
    photo_w INTEGER,
    photo_h INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT
  );
  CREATE INDEX target_sessions_user ON target_sessions(user_id, created_at);
  `,
  // v11: the role someone with several roles is acting in right now ("Viewing as"). Changes what the app shows,
  // never what they may do. NULL = everything they hold.
  `ALTER TABLE users ADD COLUMN view_role TEXT;`,
  // v12: an instructor invites an organization (or an individual) to a session; nothing is shared until its
  // leader (or that person) accepts. Joining with the session code, or being added by the program admin, needs no invitation.
  `
  CREATE TABLE session_invites (
    id INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
    org_id INTEGER REFERENCES orgs(id) ON DELETE CASCADE,
    person_id INTEGER REFERENCES people(id) ON DELETE CASCADE,
    invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK ((org_id IS NULL) <> (person_id IS NULL)),
    UNIQUE (session_id, org_id),
    UNIQUE (session_id, person_id)
  );
  `,
  // v13: an organization's leader asks someone who has an account to join the roster; they are added when they accept.
  // `email` is what the leader typed, so the waiting list shows the leader nothing new about the person.
  `
  CREATE TABLE roster_invites (
    id INTEGER PRIMARY KEY,
    org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (org_id, person_id)
  );
  `,
];
// Bump when the Terms of Use or Privacy Policy change in a way people must accept again.
const TERMS_VERSION = '2026-12-09-draft';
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
  program_name: 'RangeLogix',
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
    const m = MIGRATIONS[v];
    const sql = typeof m === 'string' ? m : m.sql;
    // A table rebuild must run with foreign keys off (dropping the old table would otherwise cascade).
    if (m.fkOff) db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      if (m.fkOff && db.prepare('PRAGMA foreign_key_check').all().length) throw new Error(`Migration ${v + 1} left broken references`);
      db.prepare('UPDATE schema_version SET v = ?').run(v + 1);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; } finally { if (m.fkOff) db.exec('PRAGMA foreign_keys = ON'); }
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
  // The app is now RangeLogix: databases still on an earlier default name move to the new one.
  // A name an admin typed in Settings is left alone.
  db.prepare("UPDATE settings SET value=? WHERE key='program_name' AND value IN ('Church Safety Team Training Program','Safety Team Training Program')").run(DEFAULT_SETTINGS.program_name);
}

// Run fn inside a transaction.
function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { openDb, tx, MIGRATIONS, RETENTION_YEARS, TERMS_VERSION };
