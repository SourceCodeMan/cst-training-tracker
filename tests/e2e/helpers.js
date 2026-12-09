'use strict';
const { chromium } = require('playwright');
const { startServer } = require('../helpers');
const { seedDemo } = require('../../scripts/seed-demo');
const { hashPassword } = require('../../src/auth');

const TABLET_LANDSCAPE = { width: 1180, height: 820 };
const TABLET_PORTRAIT = { width: 820, height: 1180 };

async function startE2E() {
  const srv = await startServer();
  seedDemo(srv.db);
  srv.db.prepare("UPDATE settings SET value='private' WHERE key='board_visibility'").run();
  const browser = await chromium.launch();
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

module.exports = { startE2E, tabletPage, signIn, smallTargets, noHorizontalScroll, TABLET_LANDSCAPE, TABLET_PORTRAIT };
