'use strict';
// A shared range tablet: someone signs out while the Wi-Fi is down. The tablet must forget their data
// right away, keep any runs still waiting to sync, and end the server session once the signal is back.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startE2E, tabletPage, signIn, openRange, saveRun } = require('./helpers');

let e2e;
before(async () => { e2e = await startE2E(); });
after(async () => { await e2e.close(); });

test('signing out with no signal clears the tablet and finishes signing out when the signal returns', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  await page.goto2('range');
  await page.getByRole('heading', { name: 'Log a run' }).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // controlled by the service worker from here on
  await page.getByRole('heading', { name: 'Log a run' }).waitFor();
  await page.waitForTimeout(500);

  // Offline: log a run, then sign out.
  await page.context().setOffline(true);
  await openRange(page);
  await page.getByLabel('Find shooter').fill('blake');
  await page.locator('.picklist button', { hasText: 'Blake Rivera' }).tap();
  await page.getByRole('button', { name: 'H3', exact: true }).tap();
  await page.getByLabel('Raw time in seconds').fill('71.2');
  await saveRun(page);
  await page.getByText('1 entry waiting to sync').waitFor();

  await page.getByRole('button', { name: 'Sign out' }).tap();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  const local = await page.evaluate(async () => {
    const apiEntries = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) if (new URL(r.url).pathname.startsWith('/api/')) apiEntries.push(r.url);
    return { me: localStorage.getItem('cst_me_v1'), pending: localStorage.getItem('cst_logout_pending'), queue: JSON.parse(localStorage.getItem('cst_range_queue_v1') || '[]').length, apiEntries };
  });
  assert.equal(local.me, null, 'the signed-in account is not left on the tablet');
  assert.deepEqual(local.apiEntries, [], 'no saved people or scores are left on the tablet');
  assert.equal(local.pending, '1');
  assert.equal(local.queue, 1, 'the unsynced run is kept');

  // Still offline, a reload must not bring the previous user back.
  await page.reload();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();

  // Signal returns: the server session ends, so a reload still shows the sign-in page.
  await page.context().setOffline(false);
  await page.reload();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('cst_logout_pending')), null);
  const me = await page.evaluate(() => fetch('/api/auth/me').then((r) => r.json()));
  assert.equal(me.user, null);

  // The next person signs in and the waiting run syncs under their login.
  await signIn(page, e2e, 'admin@example.test');
  await page.goto2('range');
  await page.getByRole('heading', { name: 'Log a run' }).waitFor();
  await page.getByText('waiting to sync').waitFor({ state: 'detached' });
  const blake = e2e.db.prepare("SELECT id FROM people WHERE name='Blake Rivera'").get().id;
  const count = () => e2e.db.prepare('SELECT COUNT(*) c FROM results WHERE person_id=? AND value=71.2').get(blake).c;
  for (let i = 0; i < 50 && count() === 0; i++) await page.waitForTimeout(100); // the upload may still be in flight
  assert.equal(count(), 1, 'the run synced exactly once');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('cst_range_queue_v1') || '[]').length), 0);
  assert.deepEqual(page.errors.filter((e) => !/offline|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)), []);
});
