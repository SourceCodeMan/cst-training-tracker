'use strict';
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { ensureAdmin } = require('../src/bootstrap');

/** Start the real app on an ephemeral port with a fresh in-memory DB. */
async function startServer() {
  const db = openDb(':memory:');
  ensureAdmin(db, 'admin@example.com', 'admin-password-1');
  const app = createApp({ db });
  const server = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { db, app, server, base, close: () => new Promise((r) => server.close(r)) };
}

/** Fetch client with its own cookie jar (one per simulated browser). */
function client(base) {
  let cookie = '';
  async function call(method, path, body, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (body !== undefined && !opts.raw) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : (opts.raw ? body : JSON.stringify(body)) });
    for (const sc of res.headers.getSetCookie?.() || []) {
      const [pair] = sc.split(';');
      cookie = /=\s*$/.test(pair) ? '' : pair;
    }
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b = {}) => call('PUT', p, b), patch: (p, b = {}) => call('PATCH', p, b), del: (p) => call('DELETE', p), call };
}

async function signup(base, name, email, extra = {}) {
  const c = client(base);
  const r = await c.post('/api/auth/signup', { name, email, password: 'password-123', ...extra });
  if (r.status !== 201) throw new Error('signup failed: ' + r.text);
  return c;
}
async function loginAdmin(base) {
  const c = client(base);
  const r = await c.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-password-1' });
  if (r.status !== 200) throw new Error('admin login failed: ' + r.text);
  return c;
}
module.exports = { startServer, client, signup, loginAdmin };
