'use strict';
// The live shot tracker's hole finder, fed synthetic target frames.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const W = 240, H = 180;
let seed = 7;
const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

/** A paper target: light paper, a dark scoring ring and a center dot, sensor noise, optional holes/shift/brightness. */
function frame({ holes = [], dx = 0, dy = 0, bright = 0, noise = 3 } = {}) {
  const g = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const X = x - dx, Y = y - dy;
    const d = Math.hypot(X - W / 2, Y - H / 2);
    let v = 205;
    if (Math.abs(d - 50) < 2 || d < 8) v = 40;
    for (const hl of holes) if (Math.hypot(X - hl.x, Y - hl.y) <= hl.r) v = v > 120 ? 25 : 230; // dark hole in paper, light tear in black
    v += bright + (rand() - 0.5) * 2 * noise;
    g[y * W + x] = Math.max(0, Math.min(255, Math.round(v)));
  }
  return g;
}

async function load() { return import('../../public/js/shotdetect.mjs'); }

function run(det, frames) {
  const shots = []; let relocked = 0; let last, lastRelock;
  for (const f of frames) { last = det.push(f); shots.push(...last.shots); if (last.relocked) { relocked++; lastRelock = last.relocked; } }
  return { shots, relocked, last, lastRelock };
}
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('settles, then finds each new hole once, numbered in order', async () => {
  const { ShotDetector } = await load();
  const det = new ShotDetector(W, H);
  const a = { x: 60, y: 60, r: 3 }, b = { x: 150, y: 110, r: 3 }, c = { x: 122, y: 90, r: 2.5 };
  const { shots, last } = run(det, [
    ...times(12, () => frame()),
    ...times(10, () => frame({ holes: [a] })),
    ...times(10, () => frame({ holes: [a, b] })),
    ...times(10, () => frame({ holes: [a, b, c] })),
  ]);
  assert.equal(last.state, 'tracking');
  assert.equal(shots.length, 3);
  for (const [s, want] of [[shots[0], a], [shots[1], b], [shots[2], c]]) {
    assert.ok(Math.hypot(s.x - want.x, s.y - want.y) < 1.5, `shot at ${s.x},${s.y} should be near ${want.x},${want.y}`);
  }
});

test('a hole inside the black is found too (light tear on dark)', async () => {
  const { ShotDetector } = await load();
  const det = new ShotDetector(W, H);
  const { shots } = run(det, [...times(10, () => frame()), ...times(6, () => frame({ holes: [{ x: W / 2, y: H / 2, r: 3 }] }))]);
  assert.equal(shots.length, 1);
});

test('steady noise, a one-pixel wobble and slow light changes give no false shots', async () => {
  const { ShotDetector } = await load();
  const det = new ShotDetector(W, H);
  const { shots } = run(det, [
    ...times(10, () => frame()),
    ...times(30, (i) => frame({ dx: i % 3 === 0 ? 1 : 0, dy: i % 5 === 0 ? -1 : 0, noise: 5 })),
    ...times(60, (i) => frame({ bright: Math.round(i / 3) })), // a cloud clearing, 20 levels over 60 frames
  ]);
  assert.deepEqual(shots, []);
});

test('a hole that flickers for one frame (a fly, a spark) is not a shot', async () => {
  const { ShotDetector } = await load();
  const det = new ShotDetector(W, H);
  const { shots } = run(det, [...times(10, () => frame()), frame({ holes: [{ x: 70, y: 70, r: 3 }] }), ...times(10, () => frame())]);
  assert.deepEqual(shots, []);
});

test('a bump re-locks on the new view and keeps going', async () => {
  const { ShotDetector } = await load();
  const det = new ShotDetector(W, H);
  const a = { x: 60, y: 60, r: 3 }, b = { x: 160, y: 120, r: 3 };
  const res = run(det, [
    ...times(10, () => frame()),
    ...times(6, () => frame({ holes: [a] })),
    ...times(20, () => frame({ holes: [a], dx: 12, dy: 8 })), // phone knocked: whole picture moved
    ...times(6, () => frame({ holes: [a, b], dx: 12, dy: 8 })),
  ]);
  assert.equal(res.relocked, 1);
  assert.deepEqual(res.lastRelock, { dx: 12, dy: 8, matched: true }, 'tells the caller how far the view moved, to move the markers');
  assert.equal(res.shots.length, 2, 'the old hole is not counted again after re-locking');
});

test('a mask limits where shots are looked for', async () => {
  const { ShotDetector } = await load();
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) mask[y * W + x] = 1; // left half only
  const det = new ShotDetector(W, H, { mask });
  const { shots } = run(det, [...times(10, () => frame()), ...times(6, () => frame({ holes: [{ x: 200, y: 50, r: 3 }] })), ...times(6, () => frame({ holes: [{ x: 200, y: 50, r: 3 }, { x: 40, y: 50, r: 3 }] }))]);
  assert.equal(shots.length, 1);
  assert.ok(shots[0].x < W / 2);
});

test('extreme spread', async () => {
  const { extremeSpread } = await load();
  assert.equal(extremeSpread([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 1, y: 1 }]), 5);
  assert.equal(extremeSpread([{ x: 1, y: 1 }]), 0);
});
