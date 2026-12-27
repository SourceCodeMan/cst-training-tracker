'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, signup, loginAdmin } = require('../helpers');
const { makeMailer } = require('../../src/mailer');

/** The real mailer with the network call captured. */
function fakeMail(status = 200) {
  const sent = [];
  const env = { MAIL_PROVIDER: 'resend', MAIL_FROM: 'no-reply@example.com', APP_URL: 'https://app.example.com/', RESEND_API_KEY: 'test-key' };
  const mailer = makeMailer(env, async (url, o) => { sent.push({ url, headers: o.headers, body: JSON.parse(o.body) }); return new Response('{}', { status }); });
  return { sent, mailer };
}
async function start(mailer) { const s = await startServer(); if (mailer) s.app.locals.ctx.mailer = mailer; return s; }
const tokenIn = (m) => m.body.text.match(/#\/reset\/([\w-]+)/)[1];

test('with no email service the page is told so, and nothing is sent', async () => {
  const s = await start();
  const c = client(s.base);
  assert.equal((await c.get('/api/auth/me')).json.emailReset, false);
  assert.equal((await c.post('/api/auth/forgot', { email: 'x@example.com' })).status, 503);
  await s.close();
});

test('forgot password: emailed link works once, signs out other devices and cancels other links', async () => {
  const { sent, mailer } = fakeMail(); const s = await start(mailer);
  const fran = await signup(s.base, 'Fran <b>', 'fran@example.com');
  const c = client(s.base);
  assert.equal((await c.get('/api/auth/me')).json.emailReset, true);
  const known = await c.call('POST', '/api/auth/forgot', { email: ' FRAN@example.com ' }, { headers: { 'X-Forwarded-Host': 'evil.example' } });
  const unknown = await c.post('/api/auth/forgot', { email: 'nobody@example.com' });
  assert.deepEqual([known.status, known.text], [unknown.status, unknown.text], 'the answer does not reveal accounts');
  assert.equal((await c.post('/api/auth/forgot', { email: 'nope' })).status, 400);
  await c.post('/api/auth/forgot', { email: 'fran@example.com' });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].body.to, ['fran@example.com']);
  assert.match(sent[0].body.text, /https:\/\/app\.example\.com\/#\/reset\/[\w-]{32}\n/);
  assert.ok(!sent[0].body.html.includes('<b>'), 'names are escaped');
  const [t1, t2] = sent.map(tokenIn);
  const row = s.db.prepare('SELECT expires_at FROM password_resets LIMIT 1').get();
  const mins = (Date.parse(row.expires_at) - Date.now()) / 6e4; assert.ok(mins > 58 && mins <= 60, 'one hour');
  assert.equal((await c.post('/api/auth/reset', { token: t1, password: 'new-password-1' })).status, 200);
  assert.equal((await fran.get('/api/auth/me')).json.user, null, 'other devices are signed out');
  for (const t of [t1, t2]) assert.equal((await c.post('/api/auth/reset', { token: t, password: 'new-password-2' })).status, 400);
  assert.equal((await client(s.base).post('/api/auth/login', { email: 'fran@example.com', password: 'new-password-1' })).status, 200);
  await s.close();
});

test('a request does not cancel an admin link; changing the password cancels every link', async () => {
  const { mailer } = fakeMail(); const s = await start(mailer);
  const admin = await loginAdmin(s.base), gil = await signup(s.base, 'Gil', 'gil@example.com');
  const id = (await gil.get('/api/auth/me')).json.user.id;
  const token = (await admin.post(`/api/admin/users/${id}/reset-link`)).json.path.split('/reset/')[1];
  await client(s.base).post('/api/auth/forgot', { email: 'gil@example.com' });
  assert.equal((await gil.get('/api/auth/reset/' + token)).status, 200);
  await gil.post('/api/auth/password', { current: 'password-123', next: 'password-456' });
  assert.equal((await gil.get('/api/auth/reset/' + token)).status, 400);
  await s.close();
});

test('limits: three emails an hour per address, ten requests per network; a provider failure is not shown', async () => {
  const { sent, mailer } = fakeMail(500); const s = await start(mailer);
  await signup(s.base, 'Hal', 'hal@example.com');
  const c = client(s.base); const err = console.error; const logged = []; console.error = (...a) => logged.push(a.join(' '));
  try { for (let i = 0; i < 10; i++) assert.equal((await c.post('/api/auth/forgot', { email: 'hal@example.com' })).status, 200); await new Promise((r) => setTimeout(r, 50)); } finally { console.error = err; }
  assert.equal(sent.length, 3); assert.equal(logged.length, 3);
  assert.ok(!logged.join().includes(tokenIn(sent[0])), 'links are not logged');
  assert.equal((await c.post('/api/auth/forgot', { email: 'hal@example.com' })).status, 429);
  await s.close();
});

test('mailer: Cloudflare request shape, and off when a setting is missing', async () => {
  let got; const env = { MAIL_PROVIDER: 'cloudflare', MAIL_FROM: 'no-reply@example.com', APP_URL: 'https://a.example', CLOUDFLARE_ACCOUNT_ID: 'acc', CLOUDFLARE_EMAIL_TOKEN: 'tok' };
  await makeMailer(env, async (url, o) => { got = { url, o }; return new Response('{}'); }).sendPasswordReset({ to: 'x@example.com', name: 'X', token: 't', programName: 'RangeLogix' });
  assert.equal(got.url, 'https://api.cloudflare.com/client/v4/accounts/acc/email/sending/send');
  assert.deepEqual(JSON.parse(got.o.body).from, { address: 'no-reply@example.com', name: 'RangeLogix' });
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(makeMailer({ ...env, APP_URL: '' }).enabled, false); assert.equal(makeMailer({ MAIL_PROVIDER: 'other' }).enabled, false); } finally { console.warn = warn; }
  assert.equal(makeMailer({}).enabled, false);
});

test('odd cookies and links get a clean answer, and archived names explain themselves', async () => {
  const s = await start(); const c = client(s.base);
  assert.equal((await c.call('GET', '/api/auth/me', undefined, { headers: { Cookie: 'other=%E0%A4%A' } })).status, 200);
  assert.equal((await c.get('/api/auth/reset/%E0%A4%A')).status, 400);
  const admin = await loginAdmin(s.base); const id = (await admin.post('/api/admin/orgs', { name: 'Old Org' })).json.id;
  await admin.post(`/api/orgs/${id}/people`, { name: 'P' }); await admin.del('/api/admin/orgs/' + id);
  const r = await c.post('/api/auth/signup', { accept_terms: true, name: 'N', email: 'n@example.com', password: 'password-123', role: 'leader', org_name: 'old org' });
  assert.equal(r.status, 400); assert.match(r.json.error, /archived/);
  await s.close();
});
