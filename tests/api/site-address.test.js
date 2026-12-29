'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../../src/db');
const { createApp } = require('../../src/app');

async function withApp(opts, fn) {
  const server = await new Promise((res) => { const s = createApp({ db: openDb(':memory:'), ...opts }).listen(0, '127.0.0.1', () => res(s)); });
  const get = (path, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path, headers }, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: b })); }).on('error', reject);
  });
  try { await fn(get); } finally { await new Promise((r) => server.close(r)); }
}

test('live site: http and www go to the one https address; health checks and local use are untouched', async () => {
  await withApp({ secureCookies: true }, async (get) => {
    const plain = await get('/app?x=1', { host: 'rangelogix.com', 'x-forwarded-proto': 'http' });
    assert.equal(plain.status, 308);
    assert.equal(plain.headers.location, 'https://rangelogix.com/app?x=1');
    const www = await get('/', { host: 'www.rangelogix.com', 'x-forwarded-proto': 'https' });
    assert.equal(www.headers.location, 'https://rangelogix.com/');
    const ok = await get('/', { host: 'rangelogix.com', 'x-forwarded-proto': 'https' });
    assert.equal(ok.status, 200);
    assert.match(ok.headers['strict-transport-security'], /max-age/);
    assert.equal((await get('/healthz')).status, 200);
  });
  await withApp({}, async (get) => assert.equal((await get('/', { 'x-forwarded-proto': 'http' })).status, 200));
});

test('screens are always checked for a newer copy, with or without the development banner', async () => {
  for (const devBanner of [true, false]) await withApp({ devBanner }, async (get) => {
    for (const p of ['/', '/js/main.js', '/styles.css', '/sw.js']) {
      const r = await get(p);
      assert.equal(r.status, 200);
      assert.equal(r.headers['cache-control'], 'private, no-cache', p);
    }
    const etag = (await get('/js/main.js')).headers.etag;
    assert.equal((await get('/js/main.js', { 'if-none-match': etag })).status, 304);
  });
});

test('typed addresses without the # open the right page; unknown ones get a page with a way home', async () => {
  await withApp({}, async (get) => {
    assert.equal((await get('/signup')).headers.location, '/#/signup');
    assert.equal((await get('/Privacy')).headers.location, '/#/privacy');
    assert.equal((await get('/app')).status, 200);
    const lost = await get('/nothing-here', { accept: 'text/html' });
    assert.equal(lost.status, 404);
    assert.match(lost.body, /Go to the home page/);
    assert.equal((await get('/api/nothing')).headers['content-type'].includes('json'), true);
  });
});

test('a full class can sign up from the same Wi-Fi within the hour', async () => {
  const { startServer, signup } = require('../helpers');
  const srv = await startServer();
  try { for (let i = 0; i < 40; i++) await signup(srv.base, 'Shooter ' + i, `s${i}@example.test`); } finally { await srv.close(); }
});
