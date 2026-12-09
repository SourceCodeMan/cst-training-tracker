'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, signup, loginAdmin } = require('../helpers');

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

test('signup creates an account, a participant profile and a session', async () => {
  const c = await signup(s.base, 'Pat Example', 'pat@example.com');
  const me = await c.get('/api/auth/me');
  assert.equal(me.json.user.email, 'pat@example.com');
  assert.equal(me.json.user.roles.participant, true);
  assert.equal(me.json.user.roles.admin, false);
});

test('signup validates input and rejects duplicates', async () => {
  const c = client(s.base);
  assert.equal((await c.post('/api/auth/signup', { accept_terms: true, name: '', email: 'x@example.com', password: 'password-123' })).status, 400);
  assert.equal((await c.post('/api/auth/signup', { accept_terms: true, name: 'X', email: 'not-an-email', password: 'password-123' })).status, 400);
  assert.equal((await c.post('/api/auth/signup', { accept_terms: true, name: 'X', email: 'x@example.com', password: 'short' })).status, 400);
  await signup(s.base, 'Dup', 'dup@example.com');
  const again = await c.post('/api/auth/signup', { accept_terms: true, name: 'Dup2', email: 'DUP@example.com', password: 'password-123' });
  assert.equal(again.status, 400, 'email is case-insensitive unique');
});

test('login: wrong password fails, right password works, logout ends the session', async () => {
  await signup(s.base, 'Lo Gin', 'login@example.com');
  const c = client(s.base);
  assert.equal((await c.post('/api/auth/login', { email: 'login@example.com', password: 'nope-nope-1' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email: 'nobody@example.com', password: 'nope-nope-1' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email: 'LOGIN@example.com', password: 'password-123' })).status, 200);
  assert.ok((await c.get('/api/auth/me')).json.user);
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/auth/me')).json.user, null);
});

test('login is rate limited', async () => {
  const c = client(s.base);
  let last;
  for (let i = 0; i < 12; i++) last = await c.post('/api/auth/login', { email: 'brute@example.com', password: 'wrong-wrong-1' });
  assert.equal(last.status, 429);
  s.app.locals.ctx.loginLimiter.reset();
});

test('join code puts a new participant in the church; claim code links a roster entry', async () => {
  const admin = await loginAdmin(s.base);
  const org = (await admin.post('/api/admin/orgs', { name: 'Join Church' })).json;
  const orgs = (await admin.get('/api/orgs')).json.orgs;
  const code = orgs.find((o) => o.id === org.id).join_code;
  const c = await signup(s.base, 'Joiner', 'joiner@example.com', { code });
  assert.equal((await c.get('/api/auth/me')).json.user.person.org.name, 'Join Church');

  const pid = (await admin.post('/api/admin/people', { name: 'Roster Rita', org_id: org.id })).json.id;
  const claim = s.db.prepare('SELECT claim_code FROM people WHERE id=?').get(pid).claim_code;
  const c2 = await signup(s.base, 'Rita Real', 'rita@example.com', { code: claim.toLowerCase() });
  assert.equal((await c2.get('/api/auth/me')).json.user.person.id, pid, 'linked to the existing roster entry');
  // a claim code cannot be reused
  const r = await client(s.base).post('/api/auth/signup', { accept_terms: true, name: 'Thief', email: 'thief@example.com', password: 'password-123', code: claim });
  assert.equal(r.status, 400);
  assert.equal((await client(s.base).post('/api/auth/signup', { accept_terms: true, name: 'Bad', email: 'bad@example.com', password: 'password-123', code: 'ZZZZZZ' })).status, 400);
});

test('state-changing requests must be JSON and same-origin', async () => {
  const c = client(s.base);
  const r1 = await c.call('POST', '/api/auth/login', 'email=a&password=b', { raw: true, headers: { 'Content-Type': 'text/plain' } });
  assert.equal(r1.status, 415);
  const r2 = await c.call('POST', '/api/auth/login', { email: 'a@b.co', password: 'x' }, { headers: { Origin: 'https://evil.example' } });
  assert.equal(r2.status, 403);
});

test('password change signs out other sessions', async () => {
  const a = await signup(s.base, 'Pw User', 'pw@example.com');
  const b = client(s.base); await b.post('/api/auth/login', { email: 'pw@example.com', password: 'password-123' });
  assert.equal((await a.post('/api/auth/password', { current: 'wrong', next: 'new-password-1' })).status, 400);
  assert.equal((await a.post('/api/auth/password', { current: 'password-123', next: 'new-password-1' })).status, 200);
  assert.ok((await a.get('/api/auth/me')).json.user, 'current session survives');
  assert.equal((await b.get('/api/auth/me')).json.user, null, 'other session is signed out');
  assert.equal((await client(s.base).post('/api/auth/login', { email: 'pw@example.com', password: 'new-password-1' })).status, 200);
});

test('security headers present and passwords are never returned', async () => {
  const c = await signup(s.base, 'Hdr', 'hdr@example.com');
  const r = await c.get('/api/auth/me');
  assert.ok(r.headers.get('content-security-policy'));
  assert.ok(!/password|scrypt/i.test(r.text));
});

test('many successful logins are never rate limited (shared church wifi)', async () => {
  await signup(s.base, 'Busy', 'busy@example.com');
  for (let i = 0; i < 15; i++) assert.equal((await client(s.base).post('/api/auth/login', { email: 'busy@example.com', password: 'password-123' })).status, 200);
});

test('sign-up needs the Terms accepted, and records when and which version', async () => {
  const c = client(s.base);
  const no = await c.post('/api/auth/signup', { name: 'Nia', email: 'nia@example.com', password: 'password-123' });
  assert.equal(no.status, 400); assert.match(no.json.error, /Terms of Use/);
  assert.equal((await c.post('/api/auth/signup', { accept_terms: true, name: 'Nia', email: 'nia@example.com', password: 'password-123' })).status, 201);
  const u = s.db.prepare("SELECT terms_accepted_at, terms_version FROM users WHERE email='nia@example.com'").get();
  assert.ok(u.terms_accepted_at); assert.equal(u.terms_version, require('../../src/db').TERMS_VERSION);
});
