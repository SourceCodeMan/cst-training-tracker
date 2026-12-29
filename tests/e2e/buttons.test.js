'use strict';
// EVERY BUTTON, EVERY ROLE.
// For each kind of user, open every page they can reach and press every button, link, checkbox and
// menu on it, one at a time, each from a fresh page load. A press passes when:
//   - no JavaScript error or console error appears,
//   - the server answers nothing with a 5xx,
//   - and it has a visible effect (the page changes, a dialog opens, it navigates, or it calls the server).
// Dialogs are cancelled, confirmations answered "Cancel", so nothing is deleted. A full table of every
// press goes to test-results/button-sweep.html.
//
// Run: npm run test:buttons
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startE2E, tabletPage, signIn } = require('./helpers');
const { client } = require('../helpers');

let e2e;
const REPORT = process.env.SWEEP_REPORT || 'button-sweep'; // set it when running roles in parallel, so reports don't overwrite each other
const results = []; // { role, page, control, outcome, detail }
const ROOT = path.join(__dirname, '..', '..');

// Controls that end the session or need a real file are covered by their own tests instead.
const SKIP = [/^Sign out$/i];
// Rows of the same kind (e.g. an "Edit" on each run) run the same code: press the first two of each.
const PER_LABEL = 2;

const ymd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

before(async () => {
  e2e = await startE2E();
  const admin = client(e2e.base);
  await admin.post('/api/auth/login', { email: 'admin@example.test', password: 'demo-password' });
  // An Independent shooter and a range officer, next to the demo's admin, church leader and church shooter.
  const ind = client(e2e.base);
  await ind.post('/api/auth/signup', { accept_terms: true, name: 'Ivy Independent', email: 'independent@example.test', password: 'demo-password' });
  await ind.post('/api/auth/participant');
  // The demo already has a range officer (ro@example.test) on the instructor's session.
  // Tonight's class in that session: two Riverside people signed up, one already checked in, so every class button shows.
  const riverside = e2e.db.prepare("SELECT id FROM orgs WHERE name='Riverside Chapel'").get().id;
  const sess = e2e.db.prepare('SELECT session_id FROM session_orgs WHERE org_id=?').get(riverside).session_id;
  const cls = e2e.db.prepare("SELECT id FROM classes WHERE session_id=? AND on_date=?").get(sess, ymd()).id;
  const ppl = e2e.db.prepare('SELECT id FROM people WHERE org_id=? ORDER BY id LIMIT 3').all(riverside);
  e2e.db.prepare('INSERT INTO class_attendance (class_id,on_date,person_id) VALUES (?,?,?)').run(cls, ymd(), ppl[1].id);
  e2e.db.prepare("INSERT INTO class_attendance (class_id,on_date,person_id,checked_in_at) VALUES (?,?,?,strftime('%Y-%m-%dT%H:%M:%f','now'))").run(cls, ymd(), ppl[2].id);

});

after(async () => {
  writeReport();
  await e2e.close();
});

/** Every pressable thing on the page, in document order, with a label a person would recognise. */
async function inventory(page) {
  return page.evaluate(() => {
    const sel = 'header button, header a[href], main button, main a[href], main summary, main input[type=checkbox], main input[type=file], main select';
    const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return (r.width > 0 && r.height > 0 && cs.visibility !== 'hidden') || (el.type === 'file'); };
    return [...document.querySelectorAll(sel)].map((el, i) => {
      const label = (el.getAttribute('aria-label') || (el.tagName === 'SELECT' ? '' : el.innerText) || el.title || el.value || el.getAttribute('href') || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      return { i, label: label.replace(/ [▲▼]/g, ''), tag: el.tagName.toLowerCase(), type: el.type || '', href: el.getAttribute('href') || '', disabled: !!el.disabled, visible: vis(el), current: el.getAttribute('aria-current') === 'page' };
    });
  });
}

async function settle(page) {
  await page.waitForLoadState('domcontentloaded');
  await page.locator('main').waitFor();
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(250);
}

async function closeDialogs(page) {
  for (let n = 0; n < 3; n++) {
    const bg = page.locator('.modal-bg').last();
    if (!(await bg.count())) return;
    const btn = bg.getByRole('button', { name: /^(Cancel|Close)$/ }).first();
    if (await btn.count()) await btn.click(); else await page.evaluate(() => document.querySelector('.modal-bg')?.remove());
    await page.waitForTimeout(100);
  }
}

/** Press control #i on a freshly loaded `hash` and judge it. */
async function press(page, hash, ctrl) {
  await page.goto('about:blank'); // a real reload: going to the same #/address would keep the old page
  await page.goto(e2e.base + '/#/' + hash);
  await settle(page);
  const now = await inventory(page);
  const target = now.find((c) => c.i === ctrl.i && c.label === ctrl.label) || now.find((c) => c.label === ctrl.label && c.tag === ctrl.tag);
  if (!target) return { outcome: 'skipped', detail: 'not on the page after reload' };
  if (target.disabled) return { outcome: 'pass', detail: 'disabled here (as designed)' };
  if (target.current) return { outcome: 'pass', detail: 'tab for the page already open' };
  // A link to another site (c6ellc.com, stripe.com, ...): opening it would only test that site's speed.
  if (/^https?:\/\//.test(target.href) && !target.href.startsWith(e2e.base)) return { outcome: 'pass', detail: 'link to another site: ' + target.href };
  // Mail and phone links are checked, not clicked: clicking hands them to the computer's mail app (Outlook pops up).
  if (/^(mailto|tel|sms):/i.test(target.href)) {
    const [scheme, rest] = [target.href.split(':')[0].toLowerCase(), decodeURIComponent(target.href.slice(target.href.indexOf(':') + 1).split('?')[0])];
    const ok = scheme === 'mailto' ? /^[^\s@,]+@[^\s@,]+\.[a-z]{2,}$/i.test(rest) : /^\+?[0-9 ().-]{7,}$/.test(rest);
    return ok ? { outcome: 'pass', detail: scheme + ' link is well formed (not opened): ' + rest } : { outcome: 'fail', detail: 'broken ' + scheme + ' link: ' + target.href };
  }
  page.errors.length = 0;
  const server5xx = [], calls = [];
  const onResp = (r) => { if (r.url().includes('/api/')) { calls.push(`${r.request().method()} ${new URL(r.url()).pathname} ${r.status()}`); if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); } };
  page.on('response', onResp);
  let download = null, chooser = false;
  const onDl = (d) => { download = d.suggestedFilename(); };
  const onFc = () => { chooser = true; };
  page.on('download', onDl); page.on('filechooser', onFc);
  await page.evaluate((i) => {
    const sel = 'header button, header a[href], main button, main a[href], main summary, main input[type=checkbox], main input[type=file], main select';
    document.querySelectorAll('[data-sweep]').forEach((el) => el.removeAttribute('data-sweep'));
    const el = document.querySelectorAll(sel)[i];
    el.setAttribute('data-sweep', 'target');
    const closed = el.tagName !== 'SUMMARY' && el.closest('details:not([open])'); if (closed) closed.open = true; // e.g. History rows
    window.__printed = false; window.print = () => { window.__printed = true; };
  }, target.i);
  await page.evaluate(() => { window.__mut = 0; window.__obs = new MutationObserver((m) => { window.__mut += m.length; }); window.__obs.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); });
  const before = page.url();
  const loc = page.locator('[data-sweep="target"]');
  try {
    if (target.tag === 'select') {
      const opts = await loc.locator('option').evaluateAll((os) => os.map((o) => o.value));
      const cur = await loc.inputValue();
      const other = opts.find((v) => v !== cur);
      if (other === undefined) return { outcome: 'pass', detail: 'only one choice' };
      await loc.selectOption(other);
    } else if (target.type === 'file') {
      const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null), loc.evaluate((el) => el.click())]);
      chooser = !!fc;
    } else {
      await loc.scrollIntoViewIfNeeded();
      await loc.click({ timeout: 4000 });
    }
  } catch (err) {
    page.off('response', onResp); page.off('download', onDl); page.off('filechooser', onFc);
    return { outcome: 'fail', detail: 'could not press: ' + err.message.split('\n')[0] };
  }
  await page.waitForTimeout(500);
  const dialog = await page.locator('.modal-bg').count();
  const dialogTitle = dialog ? (await page.locator('.modal-bg h2').last().innerText().catch(() => '')) : '';
  const toastText = await page.locator('.toast').allInnerTexts().catch(() => []);
  const mut = await page.evaluate(() => window.__mut || 0).catch(() => 1); // navigation wipes the counter: that's an effect
  const printed = await page.evaluate(() => window.__printed).catch(() => false);
  await closeDialogs(page);
  page.off('response', onResp); page.off('download', onDl); page.off('filechooser', onFc);
  const navigated = page.url() !== before;
  const notes = [];
  if (navigated) notes.push('opens ' + page.url().replace(e2e.base + '/', ''));
  if (dialog) notes.push(`dialog "${dialogTitle}"`);
  if (download) notes.push('downloads ' + download);
  if (chooser) notes.push('opens file picker');
  if (printed) notes.push('opens the print dialog');
  if (toastText.length) notes.push('says "' + toastText.join(' / ').slice(0, 90) + '"');
  if (calls.length) notes.push(calls.slice(0, 3).join(', '));
  if (page.errors.length) return { outcome: 'fail', detail: page.errors.join(' | ') };
  if (server5xx.length) return { outcome: 'fail', detail: 'server error ' + server5xx.join(', ') };
  if (!navigated && !dialog && !download && !chooser && !printed && !calls.length && !mut) {
    if (target.tag === 'select') return { outcome: 'pass', detail: 'choice is used by the button next to it' };
    return { outcome: 'no-effect', detail: 'nothing visible happened' };
  }
  return { outcome: 'pass', detail: notes.join('; ') || 'page updated' };
}

/** Press everything on each page for one role. */
async function sweep(role, email, pages) {
  const page = await tabletPage(e2e);
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  if (email) await signIn(page, e2e, email);
  for (const hash of pages) {
    await page.goto(e2e.base + '/#/' + hash);
    await settle(page);
    const all = (await inventory(page)).filter((c) => c.visible || c.type === 'file');
    const seen = new Map();
    for (const c of all) {
      if (SKIP.some((re) => re.test(c.label))) { results.push({ role, page: hash, control: c.label, outcome: 'skipped', detail: 'covered by its own test' }); continue; }
      const key = c.tag + '|' + (c.href.startsWith('#/person/') ? '#/person/*' : c.label);
      seen.set(key, (seen.get(key) || 0) + 1);
      if (seen.get(key) > PER_LABEL) continue;
      const r = await press(page, hash, c);
      results.push({ role, page: hash, control: (c.tag === 'select' ? 'menu: ' : c.type === 'checkbox' ? 'checkbox: ' : '') + (c.label || c.href || c.tag), ...r });
    }
  }
  await page.context().close();
}

const failures = (role) => results.filter((r) => r.role === role && r.outcome === 'fail');
const check = (role) => assert.deepEqual(failures(role).map((r) => `${r.page} > ${r.control}: ${r.detail}`), []);
const ids = () => ({ riverside: e2e.db.prepare("SELECT id FROM orgs WHERE name='Riverside Chapel'").get().id, alex: e2e.db.prepare("SELECT id FROM people WHERE name='Alex Morgan'").get().id });

// First, before the admin sweep has pressed every role checkbox on Users & roles.
test('each role is kept out of pages that are not theirs', async () => {
  const cases = [
    ['shooter@example.test', 'admin', /Admins only/], ['shooter@example.test', 'range', /Range officers only/],
    ['independent@example.test', 'admin', /Admins only/], ['ro@example.test', 'admin', /Admins only/],
    ['church@example.test', 'admin', /Admins only/], ['instructor@example.test', 'admin', /Admins only/],
    ['shooter@example.test', 'sessions', /Sessions are run by instructors/],
  ];
  for (const [email, hash, re] of cases) {
    const page = await tabletPage(e2e);
    await signIn(page, e2e, email);
    await page.goto(e2e.base + '/#/' + hash); await settle(page);
    // A hash-only change re-renders on 'hashchange'; give the new page a moment to replace the old one.
    await page.locator('main').getByText(re).first().waitFor({ timeout: 5000 }).catch(() => {});
    const text = await page.locator('main').innerText();
    results.push({ role: email, page: hash, control: '(page access)', outcome: re.test(text) ? 'pass' : 'fail', detail: re.test(text) ? 'blocked as expected' : 'NOT blocked: ' + text.slice(0, 80) });
    assert.match(text, re, `${email} on ${hash}`);
    await page.context().close();
  }
  // Signed out: private pages send you to sign in.
  const page = await tabletPage(e2e);
  for (const hash of ['me', 'range', 'admin', 'church/1']) {
    await page.goto(e2e.base + '/#/' + hash); await settle(page);
    assert.match(page.url(), /#\/login$/, hash);
  }
  await page.context().close();
});

test('signed-out visitor: every button', async () => {
  await sweep('Visitor (signed out)', null, ['home', 'pricing', 'login', 'signup', 'privacy', 'terms', 'disclaimer']);
  check('Visitor (signed out)');
});

test('church shooter: every button', async () => {
  await sweep('Shooter (church member)', 'shooter@example.test', ['me', 'board']);
  check('Shooter (church member)');
});

test('independent shooter: every button', async () => {
  await sweep('Shooter (independent)', 'independent@example.test', ['me', 'board']);
  check('Shooter (independent)');
});

test('church leader: every button', async () => {
  const { riverside, alex } = ids();
  await sweep('Church leader', 'church@example.test', ['board', ...['scores', 'roster', 'sessions', 'settings'].map((t) => `church/${riverside}/${t}`), `person/${alex}`]);
  check('Church leader');
});

test('instructor: every button', async () => {
  const sess = e2e.db.prepare("SELECT id FROM training_sessions WHERE owner_user_id=(SELECT id FROM users WHERE email='instructor@example.test')").get().id;
  await sweep('Instructor', 'instructor@example.test', ['sessions', `sessions/${sess}`, 'board', 'range']);
  check('Instructor');
});

test('range officer: every button', async () => {
  // The instructor's sweep above presses "Remove" on this officer too, so give the role back.
  e2e.db.prepare("INSERT OR IGNORE INTO session_staff (session_id,user_id,role) SELECT s.id,u.id,'officer' FROM training_sessions s, users u WHERE u.email='ro@example.test' AND s.owner_user_id=(SELECT id FROM users WHERE email='instructor@example.test')").run();
  await sweep('Range officer', 'ro@example.test', ['range', 'board', 'me']);
  check('Range officer');
});

test('program admin: every button', async () => {
  const { riverside, alex } = ids();
  await sweep('Program admin', 'admin@example.test', ['range', 'board', `person/${alex}`, `church/${riverside}/scores`, `church/${riverside}/sessions`, 'sessions',
    ...['people', 'churches', 'users', 'courses', 'import', 'settings', 'billing', 'activity'].map((t) => `admin/${t}`), 'kiosk']);
  check('Program admin');
});

test('sign out works for every signed-in role', async () => {
  for (const email of ['shooter@example.test', 'independent@example.test', 'church@example.test', 'instructor@example.test', 'ro@example.test', 'admin@example.test']) {
    const page = await tabletPage(e2e);
    await signIn(page, e2e, email);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/#\/(home|login)$/);
    results.push({ role: email, page: '(header)', control: 'Sign out', outcome: 'pass', detail: 'back to ' + page.url().split('#/')[1] });
    await page.context().close();
  }
});

function writeReport() {
  const dir = path.join(ROOT, 'test-results'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${REPORT}.json`), JSON.stringify(results, null, 2));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const count = (o) => results.filter((r) => r.outcome === o).length;
  const roles = [...new Set(results.map((r) => r.role))];
  const html = `<!doctype html><meta charset="utf-8"><title>Button sweep</title>
<style>body{font:15px system-ui;margin:2rem;color:#1d2430}table{border-collapse:collapse;width:100%;margin-bottom:2rem}td,th{border-bottom:1px solid #e3e7ee;padding:.35rem .5rem;text-align:left;vertical-align:top}th{background:#f4f6fa}
.pass{color:#17663a}.fail{color:#b3261e;font-weight:700}.no-effect{color:#8a5a00;font-weight:700}.skipped{color:#6b7280}</style>
<h1>Every button, every role</h1>
<p>${results.length} presses: <b class="pass">${count('pass')} passed</b>, <b class="fail">${count('fail')} failed</b>, <b class="no-effect">${count('no-effect')} did nothing</b>, ${count('skipped')} skipped. Generated ${new Date().toLocaleString()}.</p>
${roles.map((role) => `<h2>${esc(role)}</h2><table><tr><th>Page</th><th>Button</th><th>Result</th><th>What happened</th></tr>
${results.filter((r) => r.role === role).map((r) => `<tr><td>${esc(r.page)}</td><td>${esc(r.control)}</td><td class="${r.outcome}">${r.outcome}</td><td>${esc(r.detail)}</td></tr>`).join('')}</table>`).join('')}`;
  fs.writeFileSync(path.join(dir, `${REPORT}.html`), html);
}
