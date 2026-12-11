'use strict';
// Shot Tracker end to end, with Chrome's fake camera playing a synthetic target video:
// paper with rings, sensor noise, and two holes that appear a few seconds apart.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer } = require('../helpers');
const { seedDemo } = require('../../scripts/seed-demo');

const { writeTargetVideo, W, H, HOLES } = require('./target-video');

let srv, browser, video;
before(async () => {
  video = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rl-tracker-')), 'target.y4m');
  writeTargetVideo(video);
  srv = await startServer();
  seedDemo(srv.db);
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`];
  try { browser = await chromium.launch({ args }); } catch { browser = await chromium.launch({ channel: 'chrome', args }); }
});
after(async () => { await browser?.close(); await srv?.close(); fs.rmSync(path.dirname(video), { recursive: true, force: true }); });

test('live tracking numbers each new hole, then the photo is checked and saved', async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, permissions: ['camera'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(srv.base + '/#/login');
  await page.getByLabel('Email').fill('shooter@example.test');
  await page.getByLabel('Password').fill('demo-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Shot Tracker' }).click();
  await page.getByRole('heading', { name: /Shot Tracker/ }).waitFor();

  await page.getByRole('button', { name: 'Start live tracking' }).click();
  await page.getByText('Zoom in on the target, then press Start tracking').waitFor();
  await page.getByRole('button', { name: 'Start tracking' }).click();
  // Both holes show up within one loop of the video (12 s), and nothing else does.
  await page.locator('.tl-count', { hasText: /^2$/ }).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(13_000); // a full loop more: holes vanishing and reappearing are not new shots
  assert.equal(await page.locator('.tl-count').textContent(), '2');

  // A missed shot, tapped in by hand, and undone.
  const box = await page.locator('.tl-view').boundingBox();
  await page.mouse.click(box.x + box.width * 0.1, box.y + box.height / 2);
  await page.locator('.tl-count', { hasText: /^3$/ }).waitFor();
  await page.getByRole('button', { name: 'Undo last' }).click();
  await page.locator('.tl-count', { hasText: /^2$/ }).waitFor();

  await page.getByRole('button', { name: 'Photo & finish' }).click();
  await page.getByRole('heading', { name: 'Check your target' }).waitFor();
  await page.getByText('2 shots').waitFor();
  await page.getByLabel('Distance').fill('10 yd');
  await page.getByRole('button', { name: 'Save target' }).click();
  await page.getByRole('button', { name: 'Save changes' }).waitFor();

  const id = Number(page.url().split('/').pop());
  const saved = await page.evaluate(async (id) => (await (await fetch('/api/tracker/' + id)).json()).session, id);
  assert.equal(saved.distance, '10 yd');
  assert.ok(saved.photo.startsWith('data:image/jpeg;base64,'));
  assert.equal(saved.shots.length, 2);
  const got = saved.shots.map((s) => ({ x: s.x * W, y: s.y * H })).sort((a, b) => a.x - b.x);
  HOLES.forEach((hl, i) => assert.ok(Math.hypot(got[i].x - hl.x, got[i].y - hl.y) < 4, `shot ${i + 1} at ${got[i].x.toFixed(1)},${got[i].y.toFixed(1)} should be on the hole at ${hl.x},${hl.y}`));
  assert.ok(saved.shots.every((s) => s.t != null), 'detected shots carry a time');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Close (live) and Discard (photo review) ask first, and their confirm dialogs are on top and work', async () => {
  const context = await browser.newContext({ viewport: { width: 360, height: 780 }, hasTouch: true, permissions: ['camera'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(srv.base + '/#/login');
  await page.getByLabel('Email').fill('shooter@example.test');
  await page.getByLabel('Password').fill('demo-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Shot Tracker' }).click();

  const startWithOneShot = async () => {
    await page.getByRole('button', { name: 'Start live tracking' }).click();
    await page.getByRole('button', { name: 'Start tracking' }).click();
    const box = await page.locator('.tl-view').boundingBox();
    await page.mouse.click(box.x + box.width * 0.1, box.y + box.height / 2);
    await page.locator('.tl-count', { hasText: /^1$/ }).waitFor();
  };
  const confirmVisible = async (label) => {
    const btn = page.locator('.modal-bg').getByRole('button', { name: label, exact: true });
    await btn.waitFor();
    // On top of the full-screen tracker, not hidden behind it.
    const onTop = await btn.evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
    assert.ok(onTop, label + ' confirm button is on top');
    return btn;
  };

  // Live screen: Close with a shot asks, Cancel keeps tracking, Close ends it.
  await startWithOneShot();
  await page.locator('.tl-top').getByRole('button', { name: /Close/ }).click();
  await page.locator('.modal-bg').getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await page.locator('.tracker-live').count(), 1, 'still tracking after Cancel');
  await page.locator('.tl-top').getByRole('button', { name: /Close/ }).click();
  await (await confirmVisible('Close')).click();
  await page.locator('.tracker-live').waitFor({ state: 'detached' });

  // Review screen: Discard asks, then closes it.
  await startWithOneShot();
  await page.getByRole('button', { name: 'Photo & finish' }).click();
  await page.getByRole('heading', { name: 'Check your target' }).waitFor();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await (await confirmVisible('Discard')).click();
  await page.locator('.tracker-review').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Start live tracking' }).click({ trial: true }); // page usable again
  assert.deepEqual(errors, []);
  await context.close();
});
