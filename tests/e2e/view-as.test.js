'use strict';
// "Viewing as": someone with several roles picks the one they are acting in. Every account also has
// "My practice", the individual side (Shot Tracker, saved targets), with no class, session or roster needed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startE2E, tabletPage, signIn } = require('./helpers');

let e2e;
before(async () => { e2e = await startE2E(); });
after(() => e2e.close());

const tabs = (page) => page.locator('.tabs a').allTextContents();

test('admin switches to My practice without joining anything, and it is remembered', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  const sel = page.locator('.topbar select.view-as');
  assert.equal(await sel.inputValue(), 'admin');
  assert.deepEqual(await sel.locator('option').allTextContents(), ['Admin', 'My practice']);
  assert.ok((await tabs(page)).includes('Admin'));

  await sel.selectOption('shooter');
  await page.waitForURL(/#\/tracker$/);
  await page.getByRole('heading', { name: /Shot Tracker/ }).waitFor();
  const t = await tabs(page);
  assert.deepEqual(t, ['Shot Tracker'], 'only the personal side: ' + t.join(','));

  // An admin-only page goes to My practice instead of an error.
  await page.goto2('admin');
  await page.waitForURL(/#\/tracker$/);

  // Remembered on the account: a fresh sign-in on another device opens in My practice.
  const other = await tabletPage(e2e);
  await signIn(other, e2e, 'admin@example.test');
  assert.equal(await other.locator('.topbar select.view-as').inputValue(), 'shooter');
  assert.ok(!(await tabs(other)).includes('Admin'));

  await sel.selectOption('admin');
  await page.waitForFunction(() => [...document.querySelectorAll('.tabs a')].some((a) => a.textContent === 'Admin'));
  assert.deepEqual(page.errors, []);
});

test('an instructor gets All my roles, Instructor and My practice', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'instructor@example.test');
  const sel = page.locator('.topbar select.view-as');
  assert.deepEqual(await sel.locator('option').allTextContents(), ['All my roles', 'Instructor', 'My practice']);
  await sel.selectOption('shooter');
  await page.waitForURL(/#\/tracker$/);
  assert.ok(!(await tabs(page)).includes('Sessions'));
});

test('a plain shooter already has My practice and sees no switcher', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'shooter@example.test');
  assert.equal(await page.locator('select.view-as').count(), 0);
  const t = await tabs(page);
  assert.ok(t.includes('My Scores') && t.includes('Shot Tracker'), t.join(','));
});
