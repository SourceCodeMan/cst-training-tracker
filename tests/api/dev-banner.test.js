'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../../src/db');
const { createApp } = require('../../src/app');

async function shell(devBanner, path = '/') {
  const app = createApp({ db: openDb(':memory:'), devBanner });
  const server = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    return { status: r.status, html: await r.text() };
  } finally { await new Promise((r) => server.close(r)); }
}

test('dev banner is shown on the page shell when turned on', async () => {
  for (const p of ['/', '/index.html']) {
    const { status, html } = await shell(true, p);
    assert.equal(status, 200);
    assert.match(html, /<div class="dev-banner">Site under development<\/div>/);
    assert.match(html, /<div id="app">/);
  }
});

test('dev banner is absent when turned off', async () => {
  const { status, html } = await shell(false);
  assert.equal(status, 200);
  assert.doesNotMatch(html, /dev-banner/);
});
