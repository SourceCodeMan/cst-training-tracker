'use strict';
// "Viewing as": an admin who is also a shooter switches to Shooter and gets a shooter's app, then back.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startE2E, tabletPage, signIn } = require('./helpers');

let e2e;
before(async () => { e2e = await startE2E(); });
after(() => e2e.close());

const tabs = (page) => page.locator('.tabs a').allTextContents();

test('admin switches to Shooter, sees only shooter pages, and it is remembered', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  // Admin only holds one role: no switcher yet.
  assert.equal(await page.locator('select.view-as').count(), 0);
  // Become a participant too, from the account dialog.
  await page.locator('.userbox button', { hasText: 'Program' }).click();
  await page.getByRole('button', { name: 'Add me as a participant' }).click();
  await page.waitForURL(/#\/me/);

  const sel = page.locator('.topbar select.view-as');
  await sel.waitFor();
  assert.equal(await sel.inputValue(), 'admin');
  assert.ok((await tabs(page)).includes('Admin'));

  await sel.selectOption('shooter');
  await page.waitForURL(/#\/me$/);
  await page.waitForFunction(() => ![...document.querySelectorAll('.tabs a')].some((a) => a.textContent === 'Admin'));
  const t = await tabs(page);
  assert.ok(t.includes('My Scores') && t.includes('Shot Tracker'), t.join(','));
  for (const hidden of ['Admin', 'Range Entry', 'Sessions']) assert.ok(!t.includes(hidden), hidden + ' hidden as a shooter');

  // An admin-only page goes to the shooter's home instead of an error.
  await page.goto2('admin');
  await page.waitForURL(/#\/me$/);

  // Remembered on the account: a fresh sign-in on another device opens as a shooter.
  const other = await tabletPage(e2e);
  await signIn(other, e2e, 'admin@example.test');
  assert.equal(await other.locator('.topbar select.view-as').inputValue(), 'shooter');
  assert.ok(!(await tabs(other)).includes('Admin'));

  // Back to Admin.
  await sel.selectOption('admin');
  await page.waitForFunction(() => [...document.querySelectorAll('.tabs a')].some((a) => a.textContent === 'Admin'));
  assert.deepEqual(page.errors, []);
});

test('a plain shooter with one role sees no switcher', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'shooter@example.test');
  assert.equal(await page.locator('select.view-as').count(), 0);
});
