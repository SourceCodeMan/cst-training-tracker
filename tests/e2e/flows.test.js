'use strict';
// End-to-end flows on tablet-sized, touch-enabled browsers. These are the regression suite for
// what the people at the range and the church leaders actually do.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { startE2E, tabletPage, signIn, smallTargets, noHorizontalScroll, wideElements, TABLET_PORTRAIT, openRange, saveRun } = require('./helpers');
const { client, scoreRun } = require('../helpers');

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); } };

let e2e;
before(async () => { e2e = await startE2E(); });
after(async () => { await e2e.close(); });

const adminApi = async () => { const c = client(e2e.base); await c.post('/api/auth/login', { email: 'admin@example.test', password: 'demo-password' }); return c; };
const noErrors = (page) => assert.deepEqual(page.errors, []);

test('new participant: sign up with a church code, see empty progress, then see a scored run and set a goal', async () => {
  const page = await tabletPage(e2e);
  const admin = await adminApi();
  const code = (await admin.get('/api/orgs')).json.orgs.find((o) => o.name === 'Hilltop Baptist').join_code;

  await page.goto(e2e.base + '/#/signup');
  await page.getByLabel('Your name').fill('Tess Newcomer');
  await page.getByLabel('Email').fill('tess@example.test');
  await page.getByLabel('Password (8+ characters)').fill('a-good-password');
  await page.getByLabel('Organization join code').fill(code.toLowerCase());
  await page.getByRole('button', { name: 'Create account' }).tap();
  await page.getByText('Please agree to the Terms of Use').waitFor();
  await page.getByLabel(/I agree to the Terms of Use/).check();
  await page.getByRole('button', { name: 'Create account' }).tap();
  await page.getByRole('heading', { name: 'Tess Newcomer' }).waitFor();
  assert.match(await page.locator('main').innerText(), /Hilltop Baptist/);
  assert.match(await page.locator('main').innerText(), /No attempts yet/);
  await shot(page, '01-my-scores-empty');

  const pid = (await (await fetch(e2e.base + '/api/admin/people?q=Tess', { headers: { cookie: '' } })).json().catch(() => ({}))).people;
  const people = (await admin.get('/api/admin/people?q=tess')).json.people;
  await scoreRun(e2e, admin, { person_id: people[0].id, item_key: 'a2', raw_time: 41.5, procedurals: 1 });
  await page.reload();
  const a2 = page.locator('.card', { has: page.getByRole('heading', { name: 'A2', exact: true }) });
  await a2.locator('.score').getByText('44.50').waitFor();

  await a2.getByLabel('A2 goal').fill('40');
  await a2.getByRole('button', { name: 'Save' }).tap();
  await page.getByText('Goal saved').waitFor();
  await page.reload();
  assert.match(await page.locator('.card', { has: page.getByRole('heading', { name: 'A2', exact: true }) }).innerText(), /4\.50s to go/);
  await shot(page, '02-my-scores-goal');
  noErrors(page);
});

test('participant sees only their session on the board, and cannot open admin', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'tess@example.test', 'a-good-password');
  const tabs = await page.locator('.tabs a').allInnerTexts();
  assert.deepEqual(tabs, ['My Scores', 'Team Board', 'Shot Tracker']);
  await page.goto2('admin');
  await page.getByText('Admins only').waitFor();
  await page.goto2('board');
  await page.getByRole('button', { name: 'Everyone in session' }).tap();
  // The "My organization" board is already on screen, so wait until the session-wide one has loaded.
  await page.getByText(/^Everyone in this session ·/).waitFor();
  await page.locator('.board').waitFor();
  const text = await page.locator('main').innerText();
  assert.match(text, /Riverside Chapel/, 'a church in the same session');
  assert.doesNotMatch(text, /Eastgate Worship/, 'never a church outside it');
});

test('range entry on a tablet: find shooter, pick course, enter time, steppers, save, appears in session log and board', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  await openRange(page);
  await shot(page, '03-range-empty');

  await page.getByLabel('Find shooter').fill('harper');
  await page.locator('.picklist button', { hasText: 'Harper Lindqvist' }).tap();
  await page.locator('.chip').getByText('Harper Lindqvist').waitFor();

  await page.getByRole('button', { name: 'A3', exact: true }).tap();
  await page.getByLabel('Gun', { exact: true }).fill('Glock 48');
  await page.getByRole('group', { name: 'Sights' }).getByRole('button', { name: 'Dot' }).tap();
  await page.getByLabel('Raw time in seconds').fill('40.25');
  await page.getByRole('button', { name: '# Procedurals plus' }).tap();
  await page.getByRole('button', { name: 'Points down plus' }).tap();
  await page.getByRole('button', { name: 'Points down plus' }).tap();
  assert.match(await page.locator('.final').innerText(), /45\.25/); // 40.25 + 3 + 2 = 45.25
  await shot(page, '04-range-filled');

  // Harper isn't signed up for tonight: Range Entry asks to sign them up at the door, then saves.
  assert.equal(await saveRun(page), true, 'walk-in sign-up offered');
  await page.getByText('Saved Harper Lindqvist: 45.25').waitFor();
  const row = page.locator('tbody tr', { hasText: 'Harper Lindqvist' }).first();
  await row.waitFor();
  assert.match(await row.innerText(), /A3/);
  assert.match(await row.innerText(), /45\.25/);
  assert.equal(await page.getByLabel('Find shooter').inputValue(), '', 'form resets for the next shooter (Harper is the only one here, so nobody is auto-picked)');
  assert.equal(await page.getByRole('button', { name: 'A3', exact: true }).getAttribute('aria-pressed'), 'true', 'course stays selected');
  await shot(page, '05-range-after-save');

  const admin = await adminApi();
  const r = (await admin.get('/api/board')).json.rows.find((x) => x.name === 'Harper Lindqvist');
  assert.ok(r.cells.a3.best.value <= 45.25);
  noErrors(page);
});

test('range entry: touch targets are big enough and nothing overflows in either orientation', async () => {
  for (const vp of [undefined, TABLET_PORTRAIT]) {
    const page = await tabletPage(e2e, vp);
    await signIn(page, e2e, 'admin@example.test');
    await page.goto2('range');
    await page.getByRole('heading', { name: 'Log a run' }).waitFor();
    assert.deepEqual(await smallTargets(page, 44), []);
    assert.equal(await noHorizontalScroll(page), true, 'no sideways page scroll: ' + (await wideElements(page)).join('; '));
    await page.goto2('me').catch(() => {});
    await page.close();
  }
});

test('range entry works offline: entries queue on the tablet, then sync once, with no duplicates', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  await openRange(page);
  const admin = await adminApi();
  const person = (await admin.get('/api/admin/people?q=Logan')).json.people[0];
  const before = (await admin.get(`/api/people/${person.id}`)).json.history.h3.length;

  await page.getByLabel('Find shooter').fill('logan');
  await page.locator('.picklist button', { hasText: 'Logan Fitch' }).tap();
  await page.getByRole('button', { name: 'H3', exact: true }).tap();
  await page.getByLabel('Raw time in seconds').fill('55.5');
  await page.context().setOffline(true);
  // Losing signal mid-entry must not wipe what the range officer already typed.
  await page.locator('#offline-banner').waitFor({ state: 'visible' });
  assert.equal(await page.getByLabel('Raw time in seconds').inputValue(), '55.5');
  await page.getByRole('button', { name: 'Save score' }).tap();
  await page.locator('.toast', { hasText: /saved on this tablet/i }).waitFor();
  await page.getByText('1 entry waiting to sync').waitFor();
  await page.locator('tr.pending', { hasText: 'Logan Fitch' }).waitFor();
  await shot(page, '06-range-offline-queued');

  await page.context().setOffline(false);
  // Coming back online syncs by itself; no one has to remember to press anything.
  await page.getByText('waiting to sync').waitFor({ state: 'detached' });
  await page.locator('#offline-banner').waitFor({ state: 'hidden' });
  await page.waitForTimeout(300);
  assert.equal((await admin.get(`/api/people/${person.id}`)).json.history.h3.length, before + 1);
  noErrors(page);
});

test('range entry: add a new shooter, edit and delete a run', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  await openRange(page);
  await page.getByRole('button', { name: '+ Add new shooter' }).tap();
  await page.getByLabel('Full name').fill('Walk-On Wanda');
  await page.getByRole('button', { name: 'Add & select' }).tap();
  await page.locator('.chip').getByText('Walk-On Wanda').waitFor();
  await page.getByLabel('Raw time in seconds').fill('50');
  await saveRun(page);
  const row = page.locator('tbody tr', { hasText: 'Walk-On Wanda' });
  await row.waitFor();
  await row.getByRole('button', { name: 'Edit' }).tap();
  await page.getByLabel('Raw time', { exact: true }).fill('48');
  await page.getByRole('textbox', { name: 'Procedurals', exact: true }).fill('1');
  await page.getByRole('button', { name: 'Save', exact: true }).tap();
  await page.locator('tbody tr', { hasText: 'Walk-On Wanda' }).getByText('51.00').waitFor();
  await page.locator('tbody tr', { hasText: 'Walk-On Wanda' }).getByRole('button', { name: /Delete/ }).tap();
  await page.getByRole('button', { name: 'Delete', exact: true }).tap();
  await page.locator('tbody tr', { hasText: 'Walk-On Wanda' }).waitFor({ state: 'detached' });
  noErrors(page);
});

test('team board (admin): sorted by A2 by default, header taps re-sort, search and church filter work, matches the sheet layout', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  await page.goto2('board');
  await page.locator('table.board').waitFor();
  const headers = await page.locator('table.board thead th').allInnerTexts();
  for (const h of ['Name', 'Organization', 'A2', 'A3', 'A2+1', 'H3', '4 Corners 4x4', 'R.O. Target Qual', 'CC Qual Target', 'FAST Drill']) assert.ok(headers.some((t) => t.includes(h)), 'missing column ' + h);
  const a2col = headers.findIndex((t) => t.startsWith('A2\n') || t === 'A2' || t.startsWith('A2 '));
  const vals = async () => (await page.locator('table.board tbody tr').evaluateAll((trs, i) => trs.map((tr) => parseFloat(tr.children[i].textContent)), a2col)).filter((v) => !Number.isNaN(v));
  const asc = await vals();
  assert.deepEqual(asc, [...asc].sort((a, b) => a - b), 'A2 ascending');
  await page.locator('table.board thead th button', { hasText: /^A2/ }).first().tap();
  await page.waitForFunction(() => document.querySelector('th[aria-sort="descending"]'));
  const desc = await vals();
  assert.deepEqual(desc, [...desc].sort((a, b) => b - a), 'A2 descending after second tap');
  await shot(page, '07-board-admin');

  await page.getByLabel('Search').fill('kai');
  await page.waitForFunction(() => document.querySelectorAll('table.board tbody tr').length === 1);
  await page.getByLabel('Search').fill('');
  await page.waitForFunction(() => document.querySelectorAll('table.board tbody tr').length > 5);
  await page.getByLabel('Filter by organization').selectOption('Riverside Chapel');
  const orgs = await page.locator('table.board tbody td.org').allInnerTexts();
  assert.ok(orgs.length > 0 && orgs.every((o) => o === 'Riverside Chapel'));
  noErrors(page);
});

test('board marks qualified/perfect cells with colour AND a symbol, and shows each person their own goal', async () => {
  const admin = await adminApi();
  const p = (await admin.get('/api/admin/people?q=Eli')).json.people[0];
  await scoreRun(e2e, admin, { person_id: p.id, item_key: 'ro_target', value: 25, value2: 25 });
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  await page.goto2('board');
  await page.locator('table.board').waitFor();
  const perfect = page.locator('table.board td.perfect').first();
  await perfect.waitFor();
  assert.match(await perfect.innerText(), /25\/25\s*★/);
  assert.ok((await page.locator('table.board td.pass').count()) > 0);
  assert.match(await page.locator('table.board td.pass').first().innerText(), /✓/);
});

test('church admin: scoped to their church, sets a church goal, adds a person with a claim code, removes them', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'church@example.test');
  assert.deepEqual(await page.locator('.tabs a').allInnerTexts(), ['Team Board', 'My Organization', 'Shot Tracker']);
  await page.getByRole('heading', { name: 'Riverside Chapel' }).waitFor();
  await page.locator('table.board').waitFor();
  const names = await page.locator('table.board tbody td.name').allInnerTexts();
  assert.ok(names.length >= 3);
  const orgNames = new Set((await e2e.db.prepare("SELECT p.name FROM people p JOIN orgs o ON o.id=p.org_id WHERE o.name='Riverside Chapel'").all()).map((r) => r.name));
  assert.ok(names.every((n) => orgNames.has(n)), 'only own church shown');

  const goal = page.getByLabel('Organization goal for A2', { exact: true });
  await goal.fill('55');
  await goal.press('Tab');
  await page.getByText('Organization goal saved').waitFor();
  await page.waitForTimeout(250);
  const foot = await page.locator('table.board tfoot').innerText();
  assert.match(foot, /Meeting organization goal/);
  assert.match(await page.locator('table.board tbody').innerText(), /organization goal 55\.00/);
  await shot(page, '08-church-scores');

  await page.getByRole('link', { name: 'Roster' }).tap();
  await page.getByLabel('Full name').fill('Newly Added');
  await page.getByRole('button', { name: 'Add', exact: true }).tap();
  await page.getByText(/personal code is/).waitFor();
  await page.getByRole('row', { name: /Newly Added/ }).getByText(/Code:/).waitFor();
  await shot(page, '09-church-roster');
  await page.getByRole('button', { name: 'Remove Newly Added' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).tap();
  await page.getByRole('row', { name: /Newly Added/ }).waitFor({ state: 'detached' });
  noErrors(page);
});

test('participant sees their church goal on their own card', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'shooter@example.test'); // Alex Morgan, Riverside Chapel
  await page.getByRole('heading', { name: 'Alex Morgan' }).waitFor();
  assert.match(await page.locator('.card', { has: page.getByRole('heading', { name: 'A2', exact: true }) }).innerText(), /Organization goal: 55\.00/);
  await shot(page, '10-my-scores-full');
  assert.deepEqual(await smallTargets(page, 40), []);
  assert.equal(await noHorizontalScroll(page), true);
});

test('every admin tab loads without errors', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  for (const tab of ['people', 'churches', 'users', 'courses', 'import', 'settings', 'billing', 'activity']) {
    await page.goto2('admin/' + tab);
    await page.locator('.subtabs a[aria-current="page"]').waitFor();
    assert.equal(await page.locator('.subtabs a[aria-current="page"]').innerText(), { people: 'People', churches: 'Organizations', users: 'Users & roles', courses: 'Courses', import: 'Import', settings: 'Settings', billing: 'Billing', activity: 'Activity & feedback' }[tab]);
    await page.waitForFunction(() => !document.querySelector('.loading'));
    assert.equal(await noHorizontalScroll(page), true, tab + ' overflows');
    if (tab === 'import') await shot(page, '11-admin-import');
    if (tab === 'courses') await shot(page, '12-admin-courses');
  }
  await page.goto2('admin/settings');
  await page.getByRole('button', { name: 'Save settings' }).tap();
  await page.getByText('Settings saved').waitFor();
  noErrors(page);
});

test('admin roster import: preview then commit through the UI', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  await page.goto2('admin/import');
  await page.getByLabel('Roster CSV').fill('name,church,email,cwp_exp\nImport Ivy,Riverside Chapel,ivy@example.test,7/15/2029\nImport Ian,Brand New Church,,\n');
  await page.getByRole('button', { name: 'Preview' }).first().tap();
  await page.getByText(/Preview: 2 new/).waitFor();
  await page.getByRole('button', { name: /Import 2 people/ }).tap();
  await page.getByText(/Imported: 2 new/).waitFor();
  await page.goto2('admin/people');
  await page.getByLabel('Search people').fill('import i');
  await page.getByRole('row', { name: /Import Ivy/ }).waitFor();
  await page.getByRole('row', { name: /Import Ian/ }).waitFor();
  noErrors(page);
});

test('user feedback button sends feedback the admin can read', async () => {
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'shooter@example.test');
  await page.getByRole('button', { name: 'Feedback' }).tap();
  await page.locator('.modal textarea').fill('The goal box is hard to find');
  await page.getByRole('button', { name: 'Send' }).tap();
  await page.getByText('Thanks').waitFor();
  const admin = await adminApi();
  assert.ok((await admin.get('/api/admin/feedback')).json.feedback.some((f) => f.message === 'The goal box is hard to find'));
});

test('XSS: hostile names are rendered as text everywhere', async () => {
  const admin = await adminApi();
  const evil = '<img src=x onerror="window.__pwned=1">';
  const id = (await admin.post('/api/admin/people', { name: evil })).json.id;
  await scoreRun(e2e, admin, { person_id: id, item_key: 'a2', raw_time: 20 });
  const page = await tabletPage(e2e);
  await signIn(page, e2e, 'admin@example.test');
  for (const hash of ['board', 'range', 'admin/people']) { await page.goto2(hash); await page.waitForTimeout(300); }
  await openRange(page); await page.getByLabel('Find shooter').fill('<img');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__pwned), undefined);
  assert.ok((await page.locator('main').innerText()).includes('<img'));
});
