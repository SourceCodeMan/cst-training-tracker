'use strict';
// Who can see and do what, by session (Tom, Dec 2026).
//
//  Program admin   everything.
//  Instructor      runs the sessions they own (their delegates and co-instructors too): every church, person and
//                  score in those sessions, and nothing outside them.
//  Range officer   helps run a session: Range Entry for that session's classes and people.
//  Church leader   their own church in full; other churches and people only in sessions the church is
//                  enrolled in, and only those sessions' scores.
//  Shooter         their own scores; other people only in sessions they are in, and only those sessions' scores.
//
// A person is "in" a session when their church is enrolled in it, or when they enrolled on their own.

/** Session ids where the user is on staff. role: 'instructor' (owner or co-instructor) or 'any' (officers too). */
function staffSessionIds(db, user, role = 'any') {
  if (!user) return [];
  if (user.is_admin) return db.prepare('SELECT id FROM training_sessions').all().map((r) => r.id);
  const rows = db.prepare(`SELECT id FROM training_sessions WHERE owner_user_id=?
      OR owner_user_id IN (SELECT instructor_user_id FROM instructor_delegates WHERE user_id=?)
    UNION SELECT session_id FROM session_staff WHERE user_id=? ${role === 'instructor' ? "AND role='instructor'" : ''}`).all(user.id, user.id, user.id);
  return rows.map((r) => r.id);
}

/** Sessions a church is enrolled in. */
const orgSessionIds = (db, orgId) => db.prepare('SELECT session_id FROM session_orgs WHERE org_id=?').all(orgId).map((r) => r.session_id);

/** Sessions a person is in: through their church, or on their own. */
function personSessionIds(db, personId) {
  return db.prepare(`SELECT so.session_id AS id FROM people p JOIN session_orgs so ON so.org_id=p.org_id WHERE p.id=?
    UNION SELECT session_id FROM session_people WHERE person_id=?`).all(personId, personId).map((r) => r.id);
}

/** Every session whose board the user may see. */
function visibleSessionIds(db, user) {
  if (!user) return [];
  if (user.is_admin) return staffSessionIds(db, user);
  const ids = new Set(staffSessionIds(db, user));
  for (const o of user.orgAdminOf || []) orgSessionIds(db, o.id).forEach((id) => ids.add(id));
  if (user.person) personSessionIds(db, user.person.id).forEach((id) => ids.add(id));
  return [...ids];
}

const canSeeSession = (db, user, sessionId) => visibleSessionIds(db, user).includes(Number(sessionId));
const canRunSession = (db, user, sessionId) => staffSessionIds(db, user, 'instructor').includes(Number(sessionId));
const canScoreSession = (db, user, sessionId) => staffSessionIds(db, user, 'any').includes(Number(sessionId));

/** Is this person in the session? */
function inSession(db, personId, sessionId) {
  return !!db.prepare(`SELECT 1 FROM people p JOIN session_orgs so ON so.org_id=p.org_id WHERE p.id=? AND so.session_id=?
    UNION SELECT 1 FROM session_people WHERE person_id=? AND session_id=?`).get(personId, sessionId, personId, sessionId);
}

/** People ids in the session (active, church not archived). */
function sessionPeopleIds(db, sessionId) {
  return db.prepare(`SELECT p.id FROM people p LEFT JOIN orgs o ON o.id=p.org_id
    WHERE p.active=1 AND p.archived_at IS NULL AND o.archived_at IS NULL
      AND (p.org_id IN (SELECT org_id FROM session_orgs WHERE session_id=?) OR p.id IN (SELECT person_id FROM session_people WHERE session_id=?))`)
    .all(sessionId, sessionId).map((r) => r.id);
}

/**
 * Which of a person's scores the user may see: 'all', a list of session ids, or null for none.
 * Their own scores, their church's leaders and the program admin see everything; staff see their sessions;
 * anyone else sees only sessions they share with the person.
 */
function scoreScope(db, user, person) {
  if (!user) return null;
  if (user.is_admin || person.user_id === user.id) return 'all';
  if (person.org_id != null && (user.orgAdminOf || []).some((o) => o.id === person.org_id)) return 'all';
  const theirs = new Set(personSessionIds(db, person.id));
  const shared = visibleSessionIds(db, user).filter((id) => theirs.has(id));
  return shared.length ? shared : null;
}

/** May the user open this person's page (scores, goals)? Editing is stricter: see canEditPerson. */
const canViewPerson = (db, user, person) => scoreScope(db, user, person) != null;
/** The person, their church's leaders, the program admin, and instructors of a session they are in. */
function canEditPerson(db, user, person) {
  if (!user) return false;
  if (user.is_admin || person.user_id === user.id) return true;
  if (person.org_id != null && (user.orgAdminOf || []).some((o) => o.id === person.org_id)) return true;
  const theirs = new Set(personSessionIds(db, person.id));
  return staffSessionIds(db, user, 'instructor').some((id) => theirs.has(id));
}
/** Permit (SC CWP) dates are sensitive: the person, their church's leaders, the admin, and their instructors. */
const canSeePermit = canEditPerson;

module.exports = {
  staffSessionIds, orgSessionIds, personSessionIds, visibleSessionIds, canSeeSession, canRunSession, canScoreSession,
  inSession, sessionPeopleIds, scoreScope, canViewPerson, canEditPerson, canSeePermit,
};
