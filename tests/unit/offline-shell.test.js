'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const shell = readFileSync(path.join(__dirname, '../../public/sw.js'), 'utf8');
test('the offline worker keeps range data for no-signal days but never billing, account actions or downloads', () => {
  const listeners = {};
  const network = Promise.resolve('network');
  vm.runInNewContext(shell, {
    self: { addEventListener(name, callback) { listeners[name] = callback; } },
    URL, location: { origin: 'https://example.invalid' }, fetch: () => network,
  });
  const run = (p, method = 'GET') => {
    let handled = false;
    listeners.fetch({ request: { method, url: 'https://example.invalid' + p }, respondWith() { handled = true; } });
    return handled;
  };
  // Range Entry needs these to open after a reload with no signal.
  assert.equal(run('/api/auth/me'), true);
  assert.equal(run('/api/admin/people'), true);
  assert.equal(run('/api/range/classes'), true);
  assert.equal(run('/js/main.js'), true);
  // Never kept on the tablet.
  assert.equal(run('/api/billing/config'), false);
  assert.equal(run('/api/stripe/webhook'), false);
  assert.equal(run('/api/auth/reset/abc'), false);
  assert.equal(run('/api/admin/export.csv'), false);
  assert.equal(run('/downloads/RangeLogixTimer.apk'), false);
  assert.equal(run('/js/main.js', 'POST'), false);
  assert.equal(run('/api/auth/me', 'POST'), false);
});test('activation removes old app caches without removing other caches', async () => {
  const listeners = {}, removed = [];
  vm.runInNewContext(shell, {
    self: { addEventListener(name, callback) { listeners[name] = callback; }, clients: { claim() {} } },
    caches: { keys: async () => ['cst-v13', 'cst-v14', 'rangelogix-v14', 'rangelogix-v15', 'rangelogix-v16', 'rangelogix-v17', 'rangelogix-v18', 'rangelogix-v19', 'rangelogix-v20', 'rangelogix-v21', 'unrelated'], delete: async (key) => removed.push(key) },
  });
  let work;
  listeners.activate({ waitUntil(p) { work = p; } });
  await work;
  assert.deepEqual(removed, ['cst-v13', 'cst-v14', 'rangelogix-v14', 'rangelogix-v15', 'rangelogix-v16', 'rangelogix-v17', 'rangelogix-v18', 'rangelogix-v19', 'rangelogix-v20']);
});
