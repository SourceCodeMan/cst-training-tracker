'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { createRequire } = require('node:module');
const appRoot = process.env.CST_APP_ROOT ? path.resolve(process.env.CST_APP_ROOT) : path.resolve(__dirname, '../..');
const requireApp = createRequire(path.join(appRoot, 'package.json'));
const { chromium } = requireApp('playwright');
const { openDb } = requireApp('./src/db');
const { createApp } = requireApp('./src/app');
const { ensureAdmin } = requireApp('./src/bootstrap');
const { randomCode } = requireApp('./src/http');
const pass = 'fictional-password-01';
const org = 'Harbor QA Team';
const leaderName = 'Morgan QA Leader';
const memberName = 'Casey QA Member';
const instructorName = 'Riley QA Instructor';
const leaderEmail = 'morgan@example.invalid';
const memberEmail = 'casey@example.invalid';
const instructorEmail = 'riley@example.invalid';
const adminEmail = 'admin@example.invalid';

test('CST administrative journeys on a tablet, with disposable local data', { timeout: 90000 }, async (t) => {
  const db = openDb(':memory:');
  const adminId = ensureAdmin(db, adminEmail, pass);
  // No activities, results or goals. A fixture profile prevents default navigation to Range Entry.
  db.exec('DELETE FROM items');
  db.prepare('INSERT INTO people (user_id,name,email,claim_code) VALUES (?,?,?,?)')
    .run(adminId, 'QA Program Admin', adminEmail, randomCode(8));
  const rejectExternal = new Proxy({}, { get: (_, name) => () => {
    throw new Error('Unexpected integration call: ' + String(name));
  } });
  const app = createApp({ db, stripe: { enabled: false }, sheetReader: rejectExternal });
  const server = await new Promise((resolve, reject) => {
    const handle = app.listen(0, '127.0.0.1', () => resolve(handle));
    handle.on('error', reject);
  });
  t.after(() => new Promise((resolve) => server.close(() => { db.close(); resolve(); })));
  const base = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try { browser = await chromium.launch(); }
  catch (error) {
    if (!/Executable doesn't exist/i.test(error.message)) throw error;
    browser = await chromium.launch({ channel: 'chrome' });
  }
  t.after(async () => browser.close());
  const tabs = (p) => p.getByRole('navigation', { name: 'Main' });
  const heading = (p, name) => p.getByRole('heading', { name, exact: true });
  const control = (p, name) => p.getByRole('button', { name, exact: true });
  const link = (p, name) => p.getByRole('link', { name, exact: true });
  async function page(st, portrait = false) {
    const ctx = await browser.newContext({
      viewport: portrait ? { width: 820, height: 1180 } : { width: 1180, height: 820 },
      hasTouch: true, serviceWorkers: 'block',
    });
    st.after(async () => ctx.close());
    await ctx.route('**/*', (route) => new URL(route.request().url()).origin === base
      ? route.continue() : route.abort());
    const p = await ctx.newPage();
    p.setDefaultTimeout(6000);
    p.errors = [];
    p.on('pageerror', (e) => p.errors.push(e.message));
    return p;
  }
  async function signup(p, name, email, { role, newOrg, code, verifyTerms = false } = {}) {
    await p.goto(base + '/#/signup');
    await heading(p, 'Create your account').waitFor({ state: 'visible' });
    if (role) await p.locator('input[name=role][value=' + role + ']').check();
    await p.locator('input[name=name]').fill(name);
    await p.locator('input[name=email]').fill(email);
    await p.locator('input[name=password]').fill(pass);
    if (newOrg) await p.locator('input[name=org_name]').fill(newOrg);
    if (code) await p.locator('input[name=code]').fill(code);
    if (verifyTerms) {
      await control(p,'Create account').tap();
      await p.getByRole('alert').filter({ hasText: /please agree/i }).waitFor({ state: 'visible' });
    }
    await p.locator('input[name=accept_terms]').check();
    await control(p,'Create account').tap();
    await control(p,'Sign out').waitFor({ state: 'visible' });
  }
  async function signout(p) {
    await control(p, 'Sign out').tap();
    await heading(p, 'Sign in').waitFor({ state: 'visible' });
  }
  async function signin(p, email) {
    await p.goto(base + '/#/login');
    await p.getByText('Forgot your password? Ask the program admin for a reset link.', { exact: true }).waitFor({ state: 'visible' });
    await p.getByLabel('Email', { exact: true }).fill(email);
    await p.getByLabel('Password', { exact: true }).fill(pass);
    await control(p,'Sign in').tap();
    await control(p,'Sign out').waitFor({ state: 'visible' });
  }
  async function portraitFits(p) {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'page should fit the tablet');
  }

  let joinCode;
  await t.test('organization leader signup, settings, roster editing and re-login', async (st) => {
    const p = await page(st, true);
    await signup(p, leaderName, leaderEmail, { role: 'leader', newOrg: org });
    await heading(p, 'Join code').waitFor({ state: 'visible' });
    joinCode = (await p.locator('.card').filter({ has: heading(p, 'Join code') }).locator('strong').innerText()).trim();
    assert.match(joinCode, /^[A-Z0-9]{6}$/);
    await p.getByLabel('Organization name', { exact: true }).fill(org + ' Updated');
    await control(p,'Save').tap();
    await heading(p, org + ' Updated').waitFor({ state: 'visible' });
    await link(p,'Roster').tap();
    await heading(p,'Roster (1)').waitFor({ state: 'visible' });
    await p.getByLabel('Full name').fill('Sam QA Roster');
    await p.getByLabel('Email', { exact: true }).fill('sam@example.invalid');
    await control(p,'Add').tap();
    await link(p,'Sam QA Roster').waitFor({ state: 'visible' });
    await p.reload();
    await link(p,'Sam QA Roster').waitFor({ state: 'visible' });
    await portraitFits(p);
    await signout(p);
    await signin(p, leaderEmail);
    await tabs(p).getByRole('link', { name: 'My Organization' }).waitFor({ state: 'visible' });
    assert.equal(await tabs(p).getByRole('link', { name: 'Admin', exact: true }).count(), 0);
    assert.deepEqual(p.errors, []);
  });

  await t.test('participant joins with organization code, reopens account and signs out', async (st) => {
    assert.ok(joinCode, 'organization settings must expose join code');
    const p = await page(st, true);
    await signup(p, memberName, memberEmail, { code: joinCode, verifyTerms: true });
    await heading(p, memberName).waitFor({ state: 'visible' });
    await p.getByText(org + ' Updated', { exact: true }).first().waitFor({ state: 'visible' });
    assert.equal(await tabs(p).getByRole('link', { name: 'Admin', exact: true }).count(), 0);
    assert.equal(await tabs(p).getByRole('link', { name: 'My Organization', exact: true }).count(), 0);
    await signout(p);
    await signin(p, memberEmail);
    await heading(p, memberName).waitFor({ state: 'visible' });
    await portraitFits(p);
    assert.deepEqual(p.errors, []);
  });

  await t.test('instructor signup, lands on the right section, signs out and reopens', async (st) => {
    const p = await page(st);
    await signup(p, instructorName, instructorEmail, { role: 'instructor' });
    await p.waitForURL('**/#/sessions');
    await heading(p,'Sessions').waitFor({ state: 'visible' });
    await p.getByText('No sessions yet. Create your first one below.', { exact: true }).waitFor({ state: 'visible' });
    assert.equal(await tabs(p).getByRole('link', { name: 'Admin', exact: true }).count(), 0);
    await signout(p);
    await signin(p, instructorEmail);
    await heading(p,'Sessions').waitFor({ state: 'visible' });
    assert.equal(await tabs(p).getByRole('link', { name: 'Sessions', exact: true }).getAttribute('aria-current'), 'page');
    await portraitFits(p);
    assert.deepEqual(p.errors, []);
  });

  await t.test('program admin opens Users & roles and sees saved fictional accounts', async (st) => {
    const p = await page(st);
    await signin(p, adminEmail);
    await tabs(p).getByRole('link', { name: 'Admin', exact: true }).tap();
    await link(p,'Users & roles').tap();
    for (const email of [leaderEmail,memberEmail,instructorEmail]) {
      await p.getByRole('cell', { name: email, exact: true }).waitFor({ state: 'visible' });
    }
    await control(p,'Reset link for ' + memberName).tap();
    await heading(p, 'Reset link for ' + memberName).waitFor({ state: 'visible' });
    const reset = new URL(await p.getByLabel('Reset link', { exact: true }).inputValue());
    assert.equal(reset.origin, base);
    assert.match(reset.hash, /^#\/reset\//);
    await control(p,'Close').tap();
    await signout(p);
    assert.deepEqual(p.errors, []);
  });

  await t.test('sole organization leader cannot delete their login without a replacement', async (st) => {
    const p = await page(st);
    await signin(p, leaderEmail);
    await control(p, 'Morgan').tap();
    await p.getByText('Delete my account', { exact: true }).tap();
    await p.getByLabel('Password to confirm deletion', { exact: true }).fill(pass);
    const submitted = p.waitForResponse((r) => r.url() === base + '/api/auth/delete-account' && r.request().method() === 'POST');
    await control(p, 'Delete').tap();
    assert.equal((await submitted).status(), 400);
    await p.getByRole('alert').filter({ hasText: /assign another organization admin/i }).waitFor({ state: 'visible' });
    await control(p, 'Sign out').waitFor({ state: 'visible' });
    assert.deepEqual(p.errors, []);
  });

  await t.test('program admin cannot delete a sole leader; assigning a replacement allows account deletion', async (st) => {
    const p = await page(st);
    const o = db.prepare('SELECT id FROM orgs WHERE name=?').get(org + ' Updated');
    assert.ok(o);
    const u = db.prepare('SELECT id FROM users WHERE email=?').get(leaderEmail);
    await signin(p, adminEmail);
    await tabs(p).getByRole('link', { name: 'Admin', exact: true }).tap();
    await link(p, 'Users & roles').tap();
    const leaderRow = p.getByRole('row').filter({ has: p.getByRole('cell', { name: leaderEmail, exact: true }) });
    async function attemptDelete() {
      await control(leaderRow, 'Delete account ' + leaderName).tap();
      const submitted = p.waitForResponse((r) => r.url() === base + '/api/admin/users/' + u.id && r.request().method() === 'DELETE');
      await control(p, 'Delete').tap();
      return (await submitted).status();
    }
    assert.equal(await attemptDelete(), 400);
    await p.getByText(/assign another organization admin/i).waitFor({ state: 'visible' });
    const memberRow = p.getByRole('row').filter({ has: p.getByRole('cell', { name: memberEmail, exact: true }) });
    await memberRow.getByLabel('Organization for ' + memberName).selectOption(String(o.id));
    await control(memberRow, 'Make organization admin').tap();
    await memberRow.getByRole('cell', { name: org + ' Updated', exact: true }).waitFor({ state: 'visible' });
    assert.equal(await attemptDelete(), 200);
    await leaderRow.waitFor({ state: 'hidden' });
    const replacement = db.prepare('SELECT u.email FROM org_admins a JOIN users u ON a.user_id=u.id WHERE a.org_id=?').all(o.id);
    assert.deepEqual(replacement.map((r) => r.email), [memberEmail]);
    const retained = db.prepare('SELECT user_id,org_id FROM people WHERE email=?').get(leaderEmail);
    assert.equal(retained.user_id, null);
    assert.equal(retained.org_id, o.id);
    assert.deepEqual(p.errors, []);
  });
});
