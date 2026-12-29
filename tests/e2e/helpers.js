'use strict';
const { chromium } = require('playwright');
const { startServer } = require('../helpers');
const { seedDemo } = require('../../scripts/seed-demo');
const { hashPassword } = require('../../src/auth');

const TABLET_LANDSCAPE = { width: 1180, height: 820 };
const TABLET_PORTRAIT = { width: 820, height: 1180 };

/** An all-day class today in every session, as on a real range night. Nobody is signed up yet. */
function addTodaysClasses(db) {
  const d = new Date(), ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  for (const x of db.prepare('SELECT id FROM training_sessions').all()) db.prepare("INSERT INTO classes (session_id,title,on_date,start_time,end_time) VALUES (?,'Range night',?,'00:00','23:59')").run(x.id, ymd);
}

/** Open Range Entry with no shooter selected (it auto-selects the next checked-in shooter). */
async function openRange(page) {
  await page.goto2('range');
  await page.getByRole('heading', { name: 'Log a run' }).waitFor();
  const change = page.getByRole('button', { name: 'Change shooter' });
  if (await change.count()) await change.tap();
  await page.getByLabel('Find shooter').waitFor();
}

/** Tap Save; if the shooter isn't signed up for tonight, confirm the at-the-door sign-up. */
async function saveRun(page) {
  // A "Saved" toast from the previous shooter can still be on screen (toasts last ~3s), so only a new one counts.
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => { t.dataset.seen = '1'; }));
  await page.getByRole('button', { name: 'Save score' }).tap();
  const walkIn = page.getByRole('button', { name: 'Sign up, check in & save' });
  const saved = page.locator('.toast:not([data-seen])', { hasText: /^Saved|saved on this tablet/i });
  await Promise.race([walkIn.waitFor(), saved.first().waitFor()]);
  if (await walkIn.count()) { await walkIn.tap(); return true; }
  return false;
}

/** Playwright's bundled Chromium if it is installed, else the machine's own Chrome. */
async function launchBrowser() {
  try { return await chromium.launch(); } catch (e) {
    if (!/Executable doesn't exist|executable/i.test(e.message)) throw e;
    return chromium.launch({ channel: 'chrome' });
  }
}

async function startE2E() {
  const srv = await startServer();
  seedDemo(srv.db);
  addTodaysClasses(srv.db);
  const browser = await launchBrowser();
  return { ...srv, browser, async close() { await browser.close(); await srv.close(); } };
}

/** A fresh tablet-sized, touch-enabled browser context + page that records console/page errors. */
async function tabletPage(e2e, viewport = TABLET_LANDSCAPE) {
  const context = await e2e.browser.newContext({ viewport, hasTouch: true, isMobile: false, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) page.errors.push('console: ' + m.text()); });
  page.goto2 = (hash) => page.goto(e2e.base + '/#/' + hash);
  return page;
}

async function signIn(page, e2e, email, password = 'demo-password') {
  await page.goto(e2e.base + '/#/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).tap();
  // The sign-in page has a current tab too, so wait for something only a signed-in page has.
  await page.waitForSelector('.userbox');
  await page.waitForSelector('.tabs a[aria-current="page"]');
}

/** Minimum size of every visible interactive control, to catch regressions in touch targets. */
async function smallTargets(page, min = 40) {
  return page.evaluate((min) => {
    const bad = [];
    for (const el of document.querySelectorAll('main button, main input:not([type=checkbox]):not([type=radio]):not([type=file]), main select, main textarea, .tabs a')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < min) bad.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || el.placeholder || '').trim().slice(0, 30)}" is ${Math.round(r.height)}px tall`);
    }
    return bad;
  }, min);
}

const noHorizontalScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

/** The elements that stick out past the right edge of the window, to say what causes a sideways scroll. */
const wideElements = (page) => page.evaluate(() => {
  const w = window.innerWidth, out = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.right <= w + 1) continue;
    if ([...el.children].some((c) => c.getBoundingClientRect().right > w + 1)) continue; // report the innermost
    const name = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : '');
    out.push(`${name} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}" right=${Math.round(r.right)} (window ${w}, page ${document.documentElement.scrollWidth})`);
    if (out.length >= 10) break;
  }
  return out;
});

module.exports = { launchBrowser, addTodaysClasses, openRange, saveRun, startE2E, tabletPage, signIn, smallTargets, noHorizontalScroll, wideElements, TABLET_LANDSCAPE, TABLET_PORTRAIT };
