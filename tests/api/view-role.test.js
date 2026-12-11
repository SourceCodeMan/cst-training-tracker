'use strict';
// Tom (Dec 2026): someone with several roles picks the one they are acting in ("Viewing as").
// It is remembered on the account and changes only what the app shows, never what they may do.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, loginAdmin } = require('../helpers');

let s, admin;
before(async () => { s = await startServer(); admin = await loginAdmin(s.base); });
after(() => s.close());
const me = async (c) => (await c.get('/api/auth/me')).json.user;

test('the chosen role is saved on the account and comes back with /me', async () => {
  assert.equal((await me(admin)).viewRole, null, 'nothing chosen means everything they hold');
  await admin.post('/api/auth/participant');
  const r = await admin.post('/api/auth/view-role', { role: 'shooter' });
  assert.equal(r.status, 200);
  const u = await me(admin);
  assert.equal(u.viewRole, 'shooter');
  assert.equal(u.roles.admin, true, 'roles held are unchanged');
  assert.equal(u.roles.participant, true);
});

test('viewing as a shooter does not take away admin permissions', async () => {
  await admin.post('/api/auth/view-role', { role: 'shooter' });
  assert.equal((await admin.get('/api/admin/users')).status, 200);
});

test('an unknown role is refused, and empty clears the choice', async () => {
  assert.equal((await admin.post('/api/auth/view-role', { role: 'superuser' })).status, 400);
  assert.equal((await admin.post('/api/auth/view-role', { role: '' })).status, 200);
  assert.equal((await me(admin)).viewRole, null);
});
