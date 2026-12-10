'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const shell = readFileSync(path.join(__dirname, '../../public/sw.js'), 'utf8');
test('the offline worker handles only explicitly public shell assets', () => {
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
  assert.equal(run('/api/auth/me'), false);
  assert.equal(run('/api/orgs/1'), false);
  assert.equal(run('/api/billing/config'), false);
  assert.equal(run('/js/main.js'), true);
  assert.equal(run('/js/main.js', 'POST'), false);
});
test('activation removes old app caches without removing other caches', async () => {
  const listeners = {}, removed = [];
  vm.runInNewContext(shell, {
    self: { addEventListener(name, callback) { listeners[name] = callback; }, clients: { claim() {} } },
    caches: { keys: async () => ['cst-v11', 'cst-v12', 'cst-v13', 'unrelated'], delete: async (key) => removed.push(key) },
  });
  let work;
  listeners.activate({ waitUntil(p) { work = p; } });
  await work;
  assert.deepEqual(removed, ['cst-v11', 'cst-v12']);
});
