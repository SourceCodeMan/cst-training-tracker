'use strict';
// Forgot password by email, session invitations, and layouts that broke on phones and small laptops.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startE2E, tabletPage, signIn, noHorizontalScroll, wideElements } = require('./helpers');
const { signup } = require('../helpers');
const { makeMailer } = require('../../src/mailer');

const PHONE = { width: 390, height: 844 };
let e2e; const sent = [];
before(async () => {
  e2e = await startE2E();
  e2e.app.locals.ctx.mailer = makeMailer({ MAIL_PROVIDER: 'resend', MAIL_FROM: 'no-reply@example.test', APP_URL: e2e.base, RESEND_API_KEY: 'k' },
    async (_url, o) => { sent.push(JSON.parse(o.body)); return new Response('{}'); });
});
after(() => e2e.close());

test('forgot password on a phone: ask, open the emailed link, choose a password, signed in', async () => {
  await signup(e2e.base, 'Fay Forgot', 'fay@example.test');
  const p = await tabletPage(e2e, PHONE);
  await p.goto2('login');
  await p.getByRole('link', { name: 'Forgot your password?' }).tap();
  await p.getByRole('heading', { name: 'Forgot your password?' }).waitFor(); // both pages have an Email box
  await p.getByLabel('Email').fill('fay@example.test');
  await p.getByRole('button', { name: 'Email me a link' }).tap();
  await p.getByRole('heading', { name: 'Check your email' }).waitFor();
  assert.ok(await noHorizontalScroll(p));
  assert.equal(sent.length, 1);
  const link = sent[0].text.match(/http\S+/)[0];
  await p.goto(link);
  await p.getByLabel('New password (8+ characters)').fill('fresh-start-2027');
  await p.getByRole('button', { name: 'Save password' }).tap();
  await p.getByRole('heading', { name: 'Fay Forgot' }).waitFor();
  await p.goto(link);
  await p.getByRole('link', { name: 'Send me a new link' }).waitFor();
  assert.deepEqual(p.errors, []);
});

test('an instructor invites an organization; its leader accepts it on a phone', async () => {
  const lead = await signup(e2e.base, 'Lia Lead', 'lia@example.test', { role: 'leader', org_name: 'Invitee Org' });
  const org = (await lead.get('/api/orgs')).json.orgs[0].id;
  const inst = await signup(e2e.base, 'Ivo Instr', 'ivo@example.test', { role: 'instructor', business_name: 'Ivo Range' });
  const sid = (await inst.post('/api/sessions', { name: 'Undated session' })).json.id;

  const ip = await tabletPage(e2e, PHONE);
  await signIn(ip, e2e, 'ivo@example.test', 'password-123');
  await ip.goto2('sessions/' + sid);
  await ip.getByLabel('Search organizations').fill('invitee');
  assert.ok(!/^null$/m.test(await ip.locator('main').innerText()), 'a session with no dates does not print "null"');
  await ip.getByRole('button', { name: 'Find' }).tap();
  await ip.getByRole('button', { name: 'Add Invitee Org' }).tap();
  await ip.getByRole('button', { name: 'Cancel invitation for Invitee Org' }).waitFor();

  const lp = await tabletPage(e2e, PHONE);
  await signIn(lp, e2e, 'lia@example.test', 'password-123');
  await lp.goto2('church/' + org);
  await lp.getByText('Ivo Range invited Invitee Org').waitFor();
  assert.ok(await noHorizontalScroll(lp));
  await lp.getByRole('button', { name: 'Accept Undated session' }).tap();
  await lp.getByText('Ivo Range invited Invitee Org').waitFor({ state: 'detached' });
  assert.ok((await inst.get('/api/sessions/' + sid)).json.orgs.some((o) => o.name === 'Invitee Org'));
  assert.deepEqual([...ip.errors, ...lp.errors], []);
});

test('a leader invites someone with an account to the roster; they accept on a phone', async () => {
  const lead = await signup(e2e.base, 'Rae Roster', 'rae@example.test', { role: 'leader', org_name: 'Roster Org' });
  const org = (await lead.get('/api/orgs')).json.orgs[0].id;
  await signup(e2e.base, 'Joe Joiner', 'joe@example.test');
  const lp = await tabletPage(e2e, PHONE);
  await signIn(lp, e2e, 'rae@example.test', 'password-123');
  await lp.goto2(`church/${org}/roster`);
  await lp.getByLabel('Full name').fill('Joe'); await lp.getByLabel('Email').fill('joe@example.test');
  await lp.getByRole('button', { name: 'Add', exact: true }).tap();
  await lp.getByRole('button', { name: 'Cancel invitation for joe@example.test' }).waitFor();
  await lp.getByRole('heading', { name: 'Roster (1)' }).waitFor();
  assert.ok(await noHorizontalScroll(lp));

  const jp = await tabletPage(e2e, PHONE);
  await signIn(jp, e2e, 'joe@example.test', 'password-123');
  await jp.getByText('Roster Org wants to add you to its roster').waitFor();
  assert.ok(await noHorizontalScroll(jp));
  if (process.env.SHOT_DIR) { await jp.screenshot({ path: `${process.env.SHOT_DIR}/roster-invite.png` }); await lp.screenshot({ path: `${process.env.SHOT_DIR}/roster-waiting.png` }); }
  await jp.getByRole('button', { name: 'Accept Roster Org' }).tap();
  await jp.getByText('wants to add you').waitFor({ state: 'detached' });
  assert.deepEqual((await lead.get('/api/orgs/' + org)).json.roster.map((x) => x.name), ['Joe Joiner', 'Rae Roster']);
  assert.deepEqual([...lp.errors, ...jp.errors], []);
});

test('a walk-in added at Range Entry joins the session of the class being run', async () => {
  const inst = await signup(e2e.base, 'Two Sessions', 'two@example.test', { role: 'instructor' });
  const tonight = (await inst.post('/api/sessions', { name: 'Tonight' })).json.id;
  await inst.post('/api/sessions', { name: 'Newer, no class' });
  const d = new Date(), ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await inst.post(`/api/sessions/${tonight}/classes`, { title: 'Tonight class', on_date: ymd, start_time: '00:00', end_time: '23:59' });
  const p = await tabletPage(e2e, PHONE);
  await signIn(p, e2e, 'two@example.test', 'password-123');
  await p.goto2('range');
  await p.getByRole('heading', { name: 'Log a run' }).waitFor();
  assert.ok(await noHorizontalScroll(p), 'Range Entry fits a phone');
  await p.getByRole('button', { name: '+ Add new shooter' }).tap();
  await p.getByLabel('Full name').fill('Wally Walkin');
  await p.getByRole('button', { name: 'Add & select' }).tap();
  await p.getByRole('button', { name: 'Change shooter' }).waitFor();
  assert.deepEqual((await inst.get('/api/sessions/' + tonight)).json.people.map((x) => x.name), ['Wally Walkin']);
});

test('a score course is edited as on target / A-zone, not as a time', async () => {
  const p = await tabletPage(e2e);
  await signIn(p, e2e, 'admin@example.test');
  await p.goto2('range');
  const row = p.locator('tbody tr', { hasText: 'CC Qual Target' }).first();
  await row.getByRole('button', { name: 'Edit' }).tap();
  await p.getByLabel('On target').fill('24'); await p.getByLabel('A-zone').fill('19');
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).tap();
  await p.locator('tbody tr', { hasText: 'CC Qual Target' }).getByText('24/19').first().waitFor();
});

test('the program admin can see every tab on a tablet and a small laptop', async () => {
  for (const viewport of [{ width: 1180, height: 820 }, { width: 1280, height: 900 }]) {
    const p = await tabletPage(e2e, viewport);
    await signIn(p, e2e, 'admin@example.test');
    await p.goto2('range');
    await p.getByRole('heading', { name: 'Log a run' }).waitFor();
    assert.ok(await p.evaluate(() => { const t = document.querySelector('.tabs'); return t.scrollWidth <= t.clientWidth + 1; }), `${viewport.width}px header`);
    assert.ok(!/\bnull\b/.test(await p.locator('main').innerText()), 'no missing names on Range Entry');
    if (process.env.SHOT_DIR) await p.screenshot({ path: `${process.env.SHOT_DIR}/admin-${viewport.width}.png` });
  }
});

const SMALL = { width: 360, height: 740 };
/** Phones differ in font width, so check the layout with a wide one. */
const WIDE_FONT = () => addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '* { font-family: Verdana, "DejaVu Sans" !important; }'; document.head.append(s); });

test('small phone, signed out: "Create account" is fully on screen', async () => {
  const p = await tabletPage(e2e, SMALL);
  await p.addInitScript(WIDE_FONT);
  await p.goto2('home');
  const box = await p.locator('.tabs').getByRole('link', { name: 'Create account' }).boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= SMALL.width, JSON.stringify(box));
  assert.ok(await noHorizontalScroll(p));
});

test('a new instructor’s empty Team Board points to creating a session', async () => {
  await signup(e2e.base, 'Nia New', 'nia@example.test', { role: 'instructor' });
  const p = await tabletPage(e2e, SMALL);
  await signIn(p, e2e, 'nia@example.test', 'password-123');
  await p.goto2('board');
  await p.getByRole('link', { name: 'Create a session' }).tap();
  await p.getByRole('heading', { name: 'New session' }).waitFor();
  assert.deepEqual(p.errors, []);
});

test('small phone: no staff screen scrolls sideways', async () => {
  const p = await tabletPage(e2e, SMALL);
  await p.addInitScript(WIDE_FONT);
  await signIn(p, e2e, 'admin@example.test');
  const sid = e2e.db.prepare('SELECT id FROM training_sessions ORDER BY id').get().id;
  const routes = ['sessions', 'sessions/' + sid, 'range', 'board', ...['people', 'churches', 'users', 'courses', 'import', 'settings', 'billing', 'activity'].map((t) => 'admin/' + t),
    ...['', '/roster', '/sessions', '/settings'].map((t) => 'church/1' + t)];
  const wide = [];
  for (const r of routes) {
    await p.goto2(r);
    await p.locator('main .loading').waitFor({ state: 'detached' });
    if (!await noHorizontalScroll(p)) wide.push(`${r}: ${(await wideElements(p)).filter((x) => !x.startsWith('a "')).join('; ')}`);
  }
  assert.deepEqual(wide, []);
  assert.deepEqual(p.errors, []);
});
