'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { openDb } = require('../../src/db');
const { createApp } = require('../../src/app');

test('organization billing can be retried after a temporary payment-provider error', { timeout: 30000 }, async (t) => {
  const db = openDb(':memory:');
  db.exec('DELETE FROM items');
  let base, attempts = 0;
  const app = createApp({ db, stripe: {
    enabled: true, live: false, tiers: ['team'],
    async checkout() {
      if (++attempts === 1) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        throw new Error('Simulated payment provider outage');
      }
      return { url: base + '/healthz' };
    },
  }, sheetReader: {} });
  const server = await new Promise((resolve, reject) => {
    const handle = app.listen(0, '127.0.0.1', () => resolve(handle));
    handle.on('error', reject);
  });
  t.after(() => new Promise((resolve) => server.close(() => { db.close(); resolve(); })));
  base = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try { browser = await chromium.launch(); }
  catch (e) {
    if (!/Executable doesn't exist/i.test(e.message)) throw e;
    browser = await chromium.launch({ channel: 'chrome' });
  }
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true, serviceWorkers: 'block' });
  await context.route('**/*', (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(base + '/#/signup');
  await page.locator('input[name=role][value=leader]').check();
  await page.locator('input[name=name]').fill('QA Leader');
  await page.locator('input[name=email]').fill('leader@example.invalid');
  await page.locator('input[name=password]').fill('fictional-password-01');
  await page.locator('input[name=org_name]').fill('Harbor Test Organization');
  await page.locator('input[name=accept_terms]').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).tap();
  const choose = page.getByRole('button', { name: 'Choose Team (up to 100)', exact: true });
  await choose.tap();
  await page.getByText('Something went wrong', { exact: true }).waitFor({ state: 'visible' });
  assert.equal(await choose.isEnabled(), true, 'checkout is retryable without reloading');
  await Promise.all([page.waitForURL(base + '/healthz'), choose.tap()]);
  assert.equal(attempts, 2);
  assert.deepEqual(pageErrors, []);
});
