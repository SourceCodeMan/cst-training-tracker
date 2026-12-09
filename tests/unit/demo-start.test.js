'use strict';
// Guards the first thing a new person runs after cloning: `npm run demo` on an empty checkout.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

async function startDemo(dir, port) {
  const child = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', '..', 'scripts', 'demo.js')], { env: { ...process.env, DATA_DIR: dir, PORT: String(port) } });
  let out = '';
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('demo did not start:\n' + out)), 15000);
    const on = (d) => { out += d; if (out.includes('listening on')) { clearTimeout(t); resolve(); } };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('exit', (c) => { clearTimeout(t); reject(new Error(`demo exited ${c}:\n${out}`)); });
  });
  return child;
}

test('npm run demo works from a fresh clone, twice, and the demo logins work', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cst-demo-')), 'not-created-yet');
  for (const port of [39411, 39412]) { // second start must not re-seed or crash
    const child = await startDemo(dir, port);
    try {
      const r = await fetch(`http://localhost:${port}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://localhost:${port}` }, body: JSON.stringify({ email: 'admin@example.test', password: 'demo-password' }) });
      assert.equal(r.status, 200, await r.text());
      const page = await fetch(`http://localhost:${port}/`);
      assert.match(await page.text(), /<!DOCTYPE html>/i);
    } finally { child.removeAllListeners('exit'); child.kill(); }
  }
});
