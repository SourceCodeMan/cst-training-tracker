'use strict';
// Accessibility regression: axe-core scan of every main screen. Fails on "serious" or "critical"
// issues (missing labels, unreadable contrast, broken ARIA). Range staff may be in glare or gloves;
// participants may use screen readers or large text.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { startE2E, signIn } = require('./helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
let e2e;
before(async () => { e2e = await startE2E(); });
after(async () => { await e2e.close(); });

async function scan(page) {
  await page.waitForFunction(() => !document.querySelector('.loading'));
  await page.waitForTimeout(200);
  await page.evaluate(AXE);
  const res = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  return res.violations.filter((v) => ['serious', 'critical'].includes(v.impact))
    .map((v) => `${v.id} (${v.impact}): ${v.help} — e.g. ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
}

const SCREENS = [
  ['signed out', null, ['login', 'signup']],
  ['participant', 'shooter@example.test', ['me']],
  ['church leader', 'church@example.test', ['church']],
  ['admin', 'admin@example.test', ['board', 'range', 'admin/people', 'admin/users', 'admin/courses', 'admin/import', 'admin/settings', 'admin/billing']],
];

for (const [who, email, hashes] of SCREENS) {
  test(`no serious accessibility problems: ${who}`, async () => {
    const context = await e2e.browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    const page = await context.newPage();
    if (email) await signIn(page, e2e, email);
    const problems = {};
    for (const hsh of hashes) {
      await page.goto(`${e2e.base}/#/${hsh}`);
      await page.locator('main').waitFor();
      const v = await scan(page);
      if (v.length) problems[hsh] = v;
    }
    await context.close();
    assert.deepEqual(problems, {});
  });
}
