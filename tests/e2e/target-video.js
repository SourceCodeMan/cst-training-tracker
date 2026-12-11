'use strict';
// Synthetic camera feed for the Shot Tracker tests (Chrome's --use-file-for-fake-video-capture).
const fs = require('node:fs');

const W = 480, H = 360, FPS = 8, FRAMES = 96;
const HOLES = [{ x: 180, y: 140, r: 3.5, from: 40 }, { x: 300, y: 230, r: 3.5, from: 64 }];

/** Y4M (4:2:0) the fake camera loops. Holes appear at their frame and vanish when the loop restarts. */
function writeTargetVideo(file) {
  let seed = 11; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const fd = fs.openSync(file, 'w');
  fs.writeSync(fd, `YUV4MPEG2 W${W} H${H} F${FPS}:1 Ip A1:1 C420jpeg\n`);
  const uv = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  for (let f = 0; f < FRAMES; f++) {
    const y = Buffer.alloc(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const d = Math.hypot(i - W / 2, j - H / 2);
      let v = d > 150 ? 90 : 210; // paper on a darker backstop
      if (Math.abs(d - 60) < 2 || Math.abs(d - 110) < 2 || d < 10) v = 40;
      for (const hl of HOLES) if (f >= hl.from && Math.hypot(i - hl.x, j - hl.y) <= hl.r) v = 25;
      y[j * W + i] = Math.max(0, Math.min(255, Math.round(v + (rand() - 0.5) * 6)));
    }
    fs.writeSync(fd, 'FRAME\n'); fs.writeSync(fd, y); fs.writeSync(fd, uv);
  }
  fs.closeSync(fd);
}

module.exports = { writeTargetVideo, W, H, FPS, FRAMES, HOLES };
