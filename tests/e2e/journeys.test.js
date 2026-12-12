'use strict';
// END-USER JOURNEYS. Each test walks a real person's job end to end on a tablet-sized touch browser.
// Run: npm run test:uat   (writes test-results/uat-report.html with a screenshot for every step)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startE2E, tabletPage, signIn, TABLET_PORTRAIT, openRange, saveRun } = require('./helpers');
const { client } = require('../helpers');
const { journey } = require('./journey-kit');

let e2e;
before(async () => { e2e = await startE2E(); });
after(async () => { await e2e.close(); });

const adminApi = async () => { const c = client(e2e.base); await c.post('/api/auth/login', { email: 'admin@example.test', password: 'demo-password' }); return c; };
const signUp = async (page, name, email, code = '') => {
  await page.goto(e2e.base + '/#/signup');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password (8+ characters)').fill('journey-pass-1');
  if (code) await page.getByLabel('Organization join code').fill(code);
  await page.getByLabel(/I agree to the Terms of Use/).check();
  await page.getByRole('button', { name: 'Create account' }).tap();
  await page.getByRole('heading', { name }).waitFor();
};

journey(test, 'Range officer runs a range day', 'Volunteer range officer (not an admin) with a tablet at the line', async ({ step }) => {
  const inst = await tabletPage(e2e);
  await signIn(inst, e2e, 'instructor@example.test');
  const ro = await tabletPage(e2e);
  await signUp(ro, 'Robin Officer', 'robin@example.test');

  await inst.getByRole('link', { name: 'Open' }).first().tap();
  await inst.getByLabel('Staff email').fill('robin@example.test');
  await inst.getByLabel('Role').selectOption('officer');
  await inst.getByRole('button', { name: 'Add', exact: true }).tap();
  await inst.getByRole('cell', { name: 'robin@example.test' }).waitFor();
  await step(inst, 'The instructor adds Robin as a range officer on their session (Sessions > the session > Staff).');

  await ro.reload();
  await ro.getByRole('link', { name: 'Range Entry' }).waitFor();
  assert.ok(!(await ro.locator('.tabs a').allInnerTexts()).includes('Admin'), 'range officers do not see Admin');
  await ro.getByRole('link', { name: 'Range Entry' }).tap();
  await ro.getByRole('heading', { name: 'Log a run' }).waitFor();
  await step(ro, 'Robin sees Range Entry but not Admin.');

  for (const [who, course, raw, procs] of [['Casey', 'A2', '47.10', 1], ['Gray', 'A2+1', '58.30', 0]]) {
    await ro.getByLabel('Find shooter').fill(who.toLowerCase());
    await ro.locator('.picklist button').first().tap();
    await ro.getByRole('button', { name: course, exact: true }).tap();
    await ro.getByLabel('Raw time in seconds').fill(raw);
    for (let i = 0; i < procs; i++) await ro.getByRole('button', { name: '# Procedurals plus' }).tap();
    if (who === 'Casey') await step(ro, 'Casey’s A2 run: raw 47.10 with one procedural, so the final shows 50.10.');
    await saveRun(ro); // not signed up yet: Robin signs them up at the door
    await ro.locator('.toast', { hasText: new RegExp('^Saved ' + who) }).first().waitFor();
  }
  await step(ro, 'Both runs are in the session log, newest first.');

  const row = ro.locator('tbody tr', { hasText: 'Gray Sullivan' }).first();
  await row.getByRole('button', { name: 'Edit' }).tap();
  await ro.getByLabel('Raw time', { exact: true }).fill('57.30');
  await ro.getByRole('dialog').getByRole('button', { name: 'Save' }).tap();
  await ro.locator('tbody tr', { hasText: 'Gray Sullivan' }).first().getByText('57.30').first().waitFor();
  await step(ro, 'Robin fixes a typo in Gray’s time with Edit.');
});

journey(test, 'Participant forgets their password', 'Participant who cannot sign in, and the admin who helps', async ({ step }) => {
  const p = await tabletPage(e2e);
  await signUp(p, 'Fran Forgetful', 'fran@example.test');
  await p.getByRole('button', { name: 'Sign out' }).tap();
  await p.getByText('Forgot your password?').waitFor();
  await step(p, 'The sign-in page tells Fran who to ask for a reset link.');

  const admin = await tabletPage(e2e);
  await signIn(admin, e2e, 'admin@example.test');
  await admin.goto2('admin/users');
  await admin.getByRole('button', { name: 'Reset link for Fran Forgetful' }).tap();
  const url = await admin.getByRole('textbox', { name: 'Reset link' }).inputValue();
  assert.match(url, /#\/reset\/[A-Za-z0-9_-]{20,}$/);
  await step(admin, 'Admin creates a one-time reset link to text to Fran.');

  await p.goto(url);
  await p.getByRole('heading', { name: 'Choose a new password' }).waitFor();
  await p.getByLabel('New password (8+ characters)').fill('fresh-start-2026');
  await step(p, 'Fran opens the link and picks a new password.');
  await p.getByRole('button', { name: 'Save password' }).tap();
  await p.getByRole('heading', { name: 'Fran Forgetful' }).waitFor();
  await step(p, 'Fran is signed straight in to My Scores.');

  await p.goto(url);
  await p.getByText(/expired or was already used/).waitFor();
  await step(p, 'The same link does not work a second time.');
});

journey(test, 'Participant joins their church after signing up', 'New participant who skipped the join code', async ({ step }) => {
  const admin = await adminApi();
  const code = (await admin.get('/api/orgs')).json.orgs.find((o) => o.name === 'Grace Fellowship').join_code;
  const p = await tabletPage(e2e, TABLET_PORTRAIT);
  await signUp(p, 'Jamie Joiner', 'jamie@example.test');
  await p.getByText('not in one yet').waitFor();
  await step(p, 'My Scores shows Jamie has no church and no session yet, and how to join.');
  await p.getByText('Have an organization join code?').tap();
  await p.getByRole('main').getByLabel('Organization join code').fill(code);
  await p.getByRole('main').getByRole('button', { name: 'Join', exact: true }).tap();
  await p.locator('.where', { hasText: 'Grace Fellowship' }).waitFor();
  await p.locator('.where', { hasText: 'Sessions:' }).getByText(/session/).waitFor();
  await step(p, 'Jamie is on the Grace Fellowship roster, and in the session Grace Fellowship takes part in.');
});

journey(test, 'Participant reviews a past session', 'Returning participant comparing sessions', async ({ step }) => {
  const last = new Date().getUTCFullYear() - 1;
  const alex = e2e.db.prepare("SELECT id,org_id FROM people WHERE name='Alex Morgan'").get();
  const old = Number(e2e.db.prepare("INSERT INTO training_sessions (name,code,starts_on,ends_on) VALUES (?,?,?,?)").run(`${last} session`, 'SOLD001', `${last}-01-01`, `${last}-12-31`).lastInsertRowid);
  e2e.db.prepare('INSERT INTO session_orgs (session_id,org_id) VALUES (?,?)').run(old, alex.org_id);
  e2e.db.prepare("INSERT INTO results (person_id,item_key,value,source,recorded_at,session_id) VALUES (?,?,?,?,?,?)").run(alex.id, 'a2', 52.5, 'manual', `${last}-05-10 12:00:00`, old);
  const p = await tabletPage(e2e);
  await signIn(p, e2e, 'shooter@example.test');
  await p.getByRole('heading', { name: /Training progress/ }).waitFor();
  await step(p, 'Alex sees all of their sessions together by default.');
  await p.getByLabel('Session').selectOption({ label: `${last} session` });
  await p.getByRole('heading', { name: `Training progress · ${last} session` }).waitFor();
  assert.match(await p.locator('.card', { has: p.getByRole('heading', { name: 'A2', exact: true }) }).innerText(), /52\.50/);
  await step(p, `Picking the ${last} session shows its A2 of 52.50.`);
});

journey(test, 'Range tablet keeps working with no signal', 'Range officer when the indoor range Wi-Fi drops completely', async ({ step }) => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  await page.goto2('range');
  await page.getByRole('heading', { name: 'Log a run' }).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the service worker, which caches the app as it is used
  await page.getByRole('heading', { name: 'Log a run' }).waitFor();
  await page.waitForTimeout(500);

  await page.context().setOffline(true);
  await page.reload();
  await page.getByText(/^Offline — showing the last data/).waitFor();
  await page.getByRole('heading', { name: 'Log a run' }).waitFor();
  await step(page, 'With no connection at all, the app still opens from the tablet and says it is offline.');

  const change = page.getByRole('button', { name: 'Change shooter' }); // the next shooter may be auto-selected
  if (await change.count()) await change.tap();
  await page.getByLabel('Find shooter').fill('blake');
  await page.locator('.picklist button', { hasText: 'Blake Rivera' }).tap();
  await page.getByRole('button', { name: 'H3', exact: true }).tap();
  await page.getByLabel('Raw time in seconds').fill('66.6');
  await saveRun(page);
  await page.getByText('1 entry waiting to sync').waitFor();
  await step(page, 'A run logged offline waits on the tablet.');

  await page.context().setOffline(false);
  await page.getByText('waiting to sync').waitFor({ state: 'detached' });
  const admin = await adminApi();
  const blake = (await admin.get('/api/admin/people?q=blake')).json.people[0].id;
  assert.ok((await admin.get(`/api/people/${blake}`)).json.history.h3.some((r) => r.value === 66.6));
  await step(page, 'When the signal returns it uploads by itself.');
});

journey(test, 'Leader checks who needs to renew their permit', 'Church leader before a range day', async ({ step }) => {
  const soon = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  e2e.db.prepare("UPDATE people SET cwp_exp=? WHERE name='Indy Castellano'").run(soon);
  e2e.db.prepare("UPDATE people SET cwp_exp='2024-01-31' WHERE name='Morgan Ibarra'").run();
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'church@example.test');
  await page.locator('table.board td.cwp-expired').first().waitFor();
  await page.locator('table.board td.cwp-expiring').first().waitFor();
  await step(page, 'On the church scoreboard, the expired permit is red and the one expiring soon is amber.');
  await page.getByRole('link', { name: 'Roster' }).tap();
  await page.getByRole('row', { name: /Morgan Ibarra/ }).getByText('expired').waitFor();
  await page.getByRole('row', { name: /Indy Castellano/ }).getByText('expires soon').waitFor();
  await step(page, 'The roster shows the same warnings.');
});

journey(test, 'TV at the range shows the session board', 'Anyone walking past the range’s TV', async ({ step }) => {
  const tvContext = await e2e.browser.newContext({ viewport: { width: 1920, height: 1080 }, hasTouch: true });
  const tv = await tvContext.newPage();
  tv.goto2 = (r) => tv.goto(e2e.base + '/#/' + r);
  await signIn(tv, e2e, 'instructor@example.test');
  await tv.goto2('board');
  await tv.getByRole('link', { name: 'TV mode' }).click();
  // The normal board's table is still on screen for a moment, so wait for the TV page itself.
  await tv.locator('body.kiosk table.board').waitFor();
  assert.equal(await tv.locator('.topbar').isVisible(), false);
  assert.equal(await tv.locator('table.board td.name').filter({ hasText: /\S/ }).count() > 5, true);
  assert.equal(await tv.locator('table.board th', { hasText: 'SC CWP' }).count(), 0, 'no permit dates on a public screen');
  await step(tv, 'The TV shows the board full screen, no menus, no permit dates, refreshing every minute.');
  await tvContext.close();
});

journey(test, 'Participant deletes their account', 'Participant leaving the program', async ({ step }) => {
  const p = await tabletPage(e2e);
  await signUp(p, 'Lee Leaving', 'lee@example.test');
  await p.getByRole('button', { name: 'Lee' }).tap();
  await p.getByText('Delete my account').tap();
  await p.getByLabel('Password to confirm deletion').fill('journey-pass-1');
  await step(p, 'Lee opens Account > Delete my account and confirms with their password. The note explains records stay with the program.');
  await p.getByRole('button', { name: 'Delete', exact: true }).tap();
  await p.getByRole('heading', { name: 'Sign in' }).waitFor();
  const r = await client(e2e.base).post('/api/auth/login', { email: 'lee@example.test', password: 'journey-pass-1' });
  assert.equal(r.status, 401);
  await step(p, 'Lee is signed out and the login no longer works.');
});
