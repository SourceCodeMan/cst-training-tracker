// Finds new bullet holes on a paper target in a steady camera feed.
//
// How it works, frame by frame (grayscale, a few hundred pixels wide):
//  1. Settle: wait until the picture stops moving, then average a few frames into a reference image.
//  2. Each new frame is lined up with the reference (the phone can shift a pixel or two on a tripod),
//     corrected for overall brightness, and compared. Pixels that changed a lot form blobs.
//  3. A blob the size of a bullet hole that stays put for a few frames is a new shot. Its patch is copied
//     into the reference so the same hole is never counted twice.
//  4. Slow changes (clouds, the sun moving) are folded into the reference a little each frame.
//  5. A big change (the phone was bumped, someone walked in front, the target was changed) pauses
//     detection; once the picture is steady again the reference is taken afresh and the caller is told,
//     so the shooter can check for a shot that landed meanwhile.
//
// Pure JavaScript with no DOM, so it runs in the browser and in Node tests alike.

/** RGBA pixels (from a canvas) to 8-bit gray. */
export function toGray(rgba, w, h, out = new Uint8Array(w * h)) {
  for (let i = 0, j = 0; j < w * h; i += 4, j++) out[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  return out;
}

export const DEFAULTS = {
  settleFrames: 8,        // steady frames needed before taking the reference
  motionLimit: 4,         // mean frame-to-frame change (gray levels) that still counts as steady
  minThreshold: 22,       // a pixel must change at least this much to be part of a hole
  noiseFactor: 4,         // ...or this many times the measured sensor noise, if that is higher
  minArea: 6,             // hole size limits, in processing pixels
  maxArea: 900,
  confirmFrames: 3,       // a hole must be seen in this many frames in a row
  maxChangedShare: 0.04,  // more of the picture than this changing at once is a disturbance, not a shot
  maxShift: 3,            // camera wobble we line up, in pixels
  driftRate: 0.04,        // how fast slow lighting changes are folded into the reference
  minSpacing: 0.6,        // a new hole closer than this many radii to a known one is the same hole growing
};

export class ShotDetector {
  constructor(width, height, opts = {}) {
    this.w = width; this.h = height;
    this.o = { ...DEFAULTS, ...opts };
    this.mask = opts.mask || null; // optional Uint8Array, 1 = watch this pixel
    this.reset();
  }

  /** Forget the reference (shots already found are kept by the caller). */
  reset() {
    const n = this.w * this.h;
    this.ref = null;
    this.acc = new Float32Array(n);
    this.accCount = 0;
    this.prev = null;
    this.steady = 0;
    this.noise = 0;
    this.cands = [];
    this.holes = [];  // holes found since this detector was made: {x, y, r}
    this.state = 'settling';
    this.diff = new Int16Array(n);
    this.bin = new Uint8Array(n);
    this.label = new Int32Array(n);
  }

  /** Tell the detector about holes it should not report (e.g. ones added by hand). */
  addKnownHole(x, y, r = 3) { this.holes.push({ x, y, r }); }

  setMask(mask) { this.mask = mask; this.reset(); }

  /** Mean absolute difference between two gray frames, sampled on a grid. */
  _motion(a, b) {
    let s = 0, n = 0;
    for (let y = 0; y < this.h; y += 3) for (let x = 0; x < this.w; x += 3) { const i = y * this.w + x; s += Math.abs(a[i] - b[i]); n++; }
    return n ? s / n : 0;
  }

  /** Integer shift (dx, dy) that best lines the frame up with the reference, plus the brightness offset. */
  _align(g) {
    const { w, h, ref } = this, m = this.o.maxShift;
    let best = { dx: 0, dy: 0, cost: Infinity, offset: 0 };
    for (let dy = -m; dy <= m; dy++) for (let dx = -m; dx <= m; dx++) {
      let s = 0, d = 0, n = 0;
      for (let y = m + 2; y < h - m - 2; y += 4) for (let x = m + 2; x < w - m - 2; x += 4) {
        const v = g[(y + dy) * w + x + dx] - ref[y * w + x];
        d += v; s += Math.abs(v); n++;
      }
      // Remove the average brightness change before judging the fit.
      const off = d / n, cost = s / n - Math.abs(off) * 0.5 + (Math.abs(dx) + Math.abs(dy)) * 0.05;
      if (cost < best.cost) best = { dx, dy, cost, offset: off };
    }
    return best;
  }

  /**
   * Feed one gray frame. Returns
   *   { state: 'settling' | 'tracking' | 'disturbed', shots: [{x, y, r, area}], relocked: bool, motion }
   * x and y are in processing pixels.
   */
  push(g) {
    const o = this.o, out = { state: this.state, shots: [], relocked: false, motion: 0 };
    const hadPrev = !!this.prev;
    const motion = hadPrev ? this._motion(g, this.prev) : 0;
    out.motion = motion;
    if (!hadPrev) this.prev = new Uint8Array(g.length);
    this.prev.set(g);

    if (this.state !== 'tracking') {
      if (!hadPrev || motion > o.motionLimit) { this.steady = 0; this.accCount = 0; this.acc.fill(0); } // still moving: start over
      else this.noise = this.noise ? this.noise * 0.8 + motion * 0.2 : motion;
      for (let i = 0; i < g.length; i++) this.acc[i] += g[i];
      this.accCount++;
      this.steady++;
      if (this.steady >= o.settleFrames) {
        const old = this.ref;
        this.ref = new Float32Array(g.length);
        for (let i = 0; i < g.length; i++) this.ref[i] = this.acc[i] / this.accCount;
        if (this.state === 'disturbed') {
          // Where did the old view go? Move the known holes with it so they are not found again.
          const m = old ? this._matchShift(old, this.ref) : null;
          out.relocked = m || { dx: 0, dy: 0, matched: false };
          if (m && m.matched) for (const k of this.holes) { k.x += m.dx; k.y += m.dy; }
        }
        this.state = 'tracking';
        this.cands = [];
      }
      out.state = this.state;
      return out;
    }

    // Tracking. A shake from recoil or a gust: skip this frame.
    if (motion > o.motionLimit * 3) { this.cands = []; out.state = 'tracking'; this._shaky = (this._shaky || 0) + 1; if (this._shaky > 20) this._disturb(); out.state = this.state; return out; }
    this._shaky = 0;

    const { w, h, ref, diff, bin } = this;
    const al = this._align(g);
    const thr = Math.max(o.minThreshold, this.noise * o.noiseFactor);
    let changed = 0, watched = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const sx = x + al.dx, sy = y + al.dy;
      if (sx < 0 || sy < 0 || sx >= w || sy >= h || (this.mask && !this.mask[i])) { bin[i] = 0; diff[i] = 0; continue; }
      const v = g[sy * w + sx] - al.offset - ref[i];
      diff[i] = v;
      watched++;
      if (Math.abs(v) >= thr) { bin[i] = 1; changed++; }
      else {
        bin[i] = 0;
        if (Math.abs(v) < thr * 0.5) ref[i] += v * o.driftRate; // slow lighting drift
      }
    }
    if (watched && changed / watched > o.maxChangedShare) {
      this._bigChange = (this._bigChange || 0) + 1;
      this.cands = [];
      if (this._bigChange > 6) this._disturb();
      out.state = this.state;
      return out;
    }
    this._bigChange = 0;

    const blobs = this._blobs();
    // Match blobs to candidates from earlier frames.
    const next = [];
    for (const b of blobs) {
      if (this.holes.some((k) => Math.hypot(k.x - b.x, k.y - b.y) < Math.max(2, k.r * o.minSpacing + b.r * 0.5))) continue;
      const c = this.cands.find((k) => Math.hypot(k.x - b.x, k.y - b.y) < Math.max(3, b.r));
      const seen = c ? c.seen + 1 : 1;
      if (seen >= o.confirmFrames) {
        const shot = { x: b.x, y: b.y, r: b.r, area: b.area };
        out.shots.push(shot);
        this.holes.push(shot);
        this._absorb(b, g, al);
      } else next.push({ ...b, seen });
    }
    this.cands = next;
    out.state = this.state;
    return out;
  }

  /** Copy the new hole's patch into the reference so it is never reported again. */
  _absorb(b, g, al) {
    const { w, h, ref } = this, pad = 3;
    for (let y = Math.max(0, b.y0 - pad); y <= Math.min(h - 1, b.y1 + pad); y++) {
      for (let x = Math.max(0, b.x0 - pad); x <= Math.min(w - 1, b.x1 + pad); x++) {
        const sx = Math.min(w - 1, Math.max(0, x + al.dx)), sy = Math.min(h - 1, Math.max(0, y + al.dy));
        ref[y * w + x] = g[sy * w + sx] - al.offset;
      }
    }
  }

  /** Best shift (up to a tenth of the picture) from the old reference to the new one. */
  _matchShift(a, b) {
    const { w, h } = this, R = Math.max(4, Math.round(Math.min(w, h) / 10));
    const cost = (dx, dy, step) => {
      let s = 0, d = 0, n = 0;
      for (let y = R; y < h - R; y += step) for (let x = R; x < w - R; x += step) { const v = b[(y + dy) * w + x + dx] - a[y * w + x]; d += v; s += Math.abs(v); n++; }
      return n ? s / n - Math.abs(d / n) : Infinity;
    };
    let best = { dx: 0, dy: 0, c: Infinity };
    for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) { const c = cost(dx, dy, 6); if (c < best.c) best = { dx, dy, c }; }
    const coarse = best;
    best = { ...coarse, c: Infinity };
    for (let dy = coarse.dy - 1; dy <= coarse.dy + 1; dy++) for (let dx = coarse.dx - 1; dx <= coarse.dx + 1; dx++) {
      if (Math.abs(dx) > R || Math.abs(dy) > R) continue;
      const c = cost(dx, dy, 3); if (c < best.c) best = { dx, dy, c };
    }
    return { dx: best.dx, dy: best.dy, matched: best.c < Math.max(8, this.noise * 3) };
  }

  _disturb() {
    this.state = 'disturbed';
    this.steady = 0; this.accCount = 0; this.acc.fill(0);
    this.cands = []; this._bigChange = 0; this._shaky = 0;
  }

  /** Connected groups of changed pixels that look like a hole. */
  _blobs() {
    const { w, h, bin, label, o } = this;
    label.fill(0);
    const out = [], stack = [];
    let id = 0;
    for (let i = 0; i < w * h; i++) {
      if (!bin[i] || label[i]) continue;
      id++;
      let area = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      stack.push(i); label[i] = id;
      while (stack.length) {
        const j = stack.pop(), x = j % w, y = (j - x) / w;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (area > o.maxArea * 4) continue; // far too big; stop growing, it will be rejected
        if (x > 0 && bin[j - 1] && !label[j - 1]) { label[j - 1] = id; stack.push(j - 1); }
        if (x < w - 1 && bin[j + 1] && !label[j + 1]) { label[j + 1] = id; stack.push(j + 1); }
        if (y > 0 && bin[j - w] && !label[j - w]) { label[j - w] = id; stack.push(j - w); }
        if (y < h - 1 && bin[j + w] && !label[j + w]) { label[j + w] = id; stack.push(j + w); }
      }
      if (area < o.minArea || area > o.maxArea) continue;
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (Math.max(bw, bh) > 3 * Math.min(bw, bh)) continue;   // a line (a wire, a shadow edge), not a hole
      if (area < 0.3 * bw * bh) continue;                      // too ragged
      out.push({ x: sx / area, y: sy / area, r: Math.sqrt(area / Math.PI), area, x0, y0, x1, y1 });
    }
    return out;
  }
}

/** Extreme spread of a group: the widest distance between any two shots (same units as the points). */
export function extremeSpread(points) {
  let best = 0;
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) best = Math.max(best, Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y));
  return best;
}
