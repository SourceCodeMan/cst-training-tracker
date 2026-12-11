'use strict';
// The RangeLogix Timer app download page (/app) and the APK it links to.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer } = require('../helpers');

let s;
before(async () => { s = await startServer(); });
after(async () => { await s?.close?.(); });

test('the download page is public and links to the app', async () => {
  const res = await fetch(s.base + '/app');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  const html = await res.text();
  assert.match(html, /href="\/downloads\/RangeLogixTimer\.apk"/);
  assert.match(html, /Fire tablet/);
  assert.match(html, /Android phone or tablet/);
});

test('the APK downloads as an Android package and matches the checksum on the page', async () => {
  const res = await fetch(s.base + '/downloads/RangeLogixTimer.apk');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/vnd.android.package-archive');
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.subarray(0, 2).toString(), 'PK'); // an APK is a zip
  const sha = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const page = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'app.html'), 'utf8');
  assert.ok(page.includes(sha), 'app.html shows the SHA-256 of the APK it serves');
});
