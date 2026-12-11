// Shot Tracker (personal): phone on a tripod, camera zoomed on the target, each new hole marked and numbered
// as it appears. Finish with a still photo to check, correct and save. Detection runs on the phone
// (../shotdetect.mjs); nothing is uploaded until the shooter saves.
import { h, toast, confirmDialog, fmtWhen } from '../util.js';
import * as A from '../api.js';
import { navigate } from '../main.js';
import { ShotDetector, toGray } from '../shotdetect.mjs';

const PROC_LONG = 640;           // processing image, longest side (pixels)
const PROC_EVERY_MS = 70;        // about 14 checks a second
const PHOTO_LONG = 1600;         // saved photo, longest side
const SENS = {
  high: { label: 'High (.22, far targets)', minThreshold: 16, minArea: 4 },
  normal: { label: 'Normal', minThreshold: 22, minArea: 6 },
  low: { label: 'Low (busy background, wind)', minThreshold: 32, minArea: 12 },
};

export async function trackerPage(el, [id]) {
  if (id) return savedSession(el, Number(id));
  const { sessions } = await A.get('/tracker');
  const fileIn = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, 'aria-label': 'Target photo', onchange: () => fileIn.files[0] && fromPhotoFile(fileIn.files[0]) });
  el.append(
    h('div', { class: 'card tracker-intro' },
      h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start' },
        h('div', null, h('h1', null, 'Shot Tracker ', h('span', { class: 'badge' }, 'Preview')),
          h('p', { style: 'margin:.2rem 0 0' }, 'Set your phone on a tripod, zoom in on your target, and each new hole is marked on screen and numbered as it lands. Finish with a photo to check, fix and save the group.'))),
      h('div', { class: 'row', style: 'margin-top:1rem' },
        h('button', { class: 'btn big', onclick: () => openLive() }, 'Start live tracking'),
        h('button', { class: 'btn secondary', onclick: () => fileIn.click() }, 'Mark up a target photo'), fileIn),
      tipsBlock()),
    h('h2', null, `Saved targets (${sessions.length})`),
    sessions.length ? h('div', { class: 'cards' }, sessions.map(savedCard)) : h('p', { class: 'muted' }, 'Nothing saved yet.'));
}

function tipsBlock() {
  return h('details', { class: 'tips', style: 'margin-top:1rem' }, h('summary', null, 'What works, and what doesn’t'),
    h('ul', { class: 'small' },
      h('li', null, h('strong', null, 'Keep the phone still. '), 'A tripod or a bag rest. Hand-held won’t work. If it gets bumped, tracking pauses, re-locks and moves the markers with the picture; check for a shot that landed meanwhile.'),
      h('li', null, h('strong', null, 'Fill the screen with the target. '), 'Use the camera zoom first (sharper), then digital zoom. Draw a watch area around the paper so flags, grass and the next lane are ignored.'),
      h('li', null, h('strong', null, 'Distance. '), 'Phone cameras see 9 mm and bigger holes on light paper well to about 10–15 yards, further with a phone telephoto lens. Small calibers, far targets, dark paper and holes inside black are harder: use High sensitivity, or a spotting scope adapter.'),
      h('li', null, h('strong', null, 'Light. '), 'Even daylight is best. Moving shade, low sun and heat shimmer cause misses or false marks. Indoor ranges with a lit target work well.'),
      h('li', null, h('strong', null, 'It cannot tell '), 'a second bullet through the same hole, and it does not know which lane fired. Tap the picture to add a missed shot; use Undo for a false one, and fix everything on the photo at the end.')));
}

function savedCard(s) {
  return h('a', { class: 'card tracker-saved', href: '#/tracker/' + s.id },
    h('h3', null, s.title), h('div', { class: 'muted small' }, fmtWhen(s.created_at), s.distance ? ' · ' + s.distance : '', s.gun ? ' · ' + s.gun : ''),
    h('div', { class: 'score', style: 'margin:.4rem 0 0' }, String(s.shot_count), h('span', { class: 'muted small', style: 'font-weight:400' }, s.shot_count === 1 ? ' shot' : ' shots')));
}

// ---------------------------------------------------------------- live camera

let live = null; // only one at a time
window.addEventListener('hashchange', () => { if (live && !live.keepOnNav) live.close(); });

async function openLive(resume) {
  if (live) live.close();
  const L = live = {
    phase: 'frame', shots: resume ? resume.shots.slice() : [], dz: resume ? resume.dz : 1, area: resume ? resume.area : null, sens: resume ? resume.sens : 'normal',
    paused: false, areaMode: false, flash: null, status: '', lastProc: 0, t0: 0, raf: 0, stream: null, track: null, wake: null, dpr: Math.min(2, window.devicePixelRatio || 1),
  };
  const video = h('video', { playsinline: true, muted: true, autoplay: true, 'aria-hidden': 'true', class: 'tl-video' });
  video.muted = true;
  const view = h('canvas', { class: 'tl-view', role: 'img', 'aria-label': 'Live camera view of the target with numbered shot markers' });
  const statusEl = h('div', { class: 'tl-status', role: 'status', 'aria-live': 'polite' }, 'Starting camera…');
  const countEl = h('div', { class: 'tl-count', 'aria-label': 'Shots' }, '0');
  const controls = h('div', { class: 'tl-controls' });
  const root = h('div', { class: 'tracker-live', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Live shot tracker' },
    h('div', { class: 'tl-top' }, h('button', { class: 'btn light small', onclick: () => closeAsk() }, '✕ Close'), statusEl, countEl),
    h('div', { class: 'tl-stage' }, video, view), controls);
  document.body.append(root);
  document.body.classList.add('tl-open');

  L.close = () => {
    cancelAnimationFrame(L.raf);
    if (L.stream) L.stream.getTracks().forEach((t) => t.stop());
    if (L.wake) L.wake.release().catch(() => {});
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('resize', sizeView); if (sizeObs) sizeObs.disconnect();
    root.remove(); document.body.classList.remove('tl-open');
    if (live === L) live = null;
  };
  const closeAsk = async () => { if (!L.shots.length || await confirmDialog(`Close without saving ${L.shots.length} shot${L.shots.length > 1 ? 's' : ''}?`, 'Close')) L.close(); };
  const onVis = () => { if (document.visibilityState === 'visible' && L.phase === 'track') keepAwake(L); };
  document.addEventListener('visibilitychange', onVis);

  // Camera
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser can’t use the camera here. Open RangeLogix in Chrome or Safari over https.');
    await startStream(L, video, resume && resume.deviceId);
  } catch (e) {
    statusEl.textContent = '';
    controls.replaceChildren(h('div', { class: 'tl-error' }, h('p', null, cameraError(e)), h('button', { class: 'btn', onclick: () => L.close() }, 'Close')));
    return;
  }

  function sizeView() {
    const r = view.getBoundingClientRect();
    view.width = Math.max(1, Math.round(r.width * L.dpr)); view.height = Math.max(1, Math.round(r.height * L.dpr));
  }
  // Follow the view's real size, not just the window's: the controls appear after the camera starts, and a
  // foldable can fold or unfold mid-session. A stale canvas size stretches the picture out of shape.
  const sizeObs = typeof ResizeObserver === 'function' ? new ResizeObserver(sizeView) : null;
  if (sizeObs) sizeObs.observe(view);
  window.addEventListener('resize', sizeView);
  sizeView();

  const crop = () => {
    const vw = video.videoWidth, vh = video.videoHeight, cw = vw / L.dz, ch = vh / L.dz;
    return { sx: (vw - cw) / 2, sy: (vh - ch) / 2, cw, ch };
  };
  const fit = () => {
    const c = crop(), s = Math.min(view.width / c.cw, view.height / c.ch), dw = c.cw * s, dh = c.ch * s;
    return { ox: (view.width - dw) / 2, oy: (view.height - dh) / 2, dw, dh };
  };
  const toNorm = (ev) => {
    const r = view.getBoundingClientRect(), f = fit();
    return { x: ((ev.clientX - r.left) * L.dpr - f.ox) / f.dw, y: ((ev.clientY - r.top) * L.dpr - f.oy) / f.dh };
  };

  // Drawing
  const ctx = view.getContext('2d');
  function draw() {
    L.raf = requestAnimationFrame(draw);
    if (!video.videoWidth) return;
    const c = crop(), f = fit();
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, view.width, view.height);
    ctx.drawImage(video, c.sx, c.sy, c.cw, c.ch, f.ox, f.oy, f.dw, f.dh);
    if (L.area) {
      const a = L.area, x = f.ox + a.x0 * f.dw, y = f.oy + a.y0 * f.dh, w = (a.x1 - a.x0) * f.dw, hh = (a.y1 - a.y0) * f.dh;
      ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.beginPath(); ctx.rect(f.ox, f.oy, f.dw, f.dh); ctx.rect(x, y, w, hh); ctx.fill('evenodd');
      ctx.setLineDash([10 * L.dpr, 6 * L.dpr]); ctx.strokeStyle = '#FFBC78'; ctx.lineWidth = 2 * L.dpr; ctx.strokeRect(x, y, w, hh); ctx.restore();
    }
    drawMarkers(ctx, L.shots, f, L.dpr, L.flash);
    if (L.phase === 'track' && !L.paused) process(c);
  }

  // Detection
  let det = null, pc = null, pctx = null, pw = 0, ph = 0;
  function makeDetector() {
    const c = crop(), k = PROC_LONG / Math.max(c.cw, c.ch);
    pw = Math.max(32, Math.round(c.cw * Math.min(1, k))); ph = Math.max(32, Math.round(c.ch * Math.min(1, k)));
    pc = document.createElement('canvas'); pc.width = pw; pc.height = ph;
    pctx = pc.getContext('2d', { willReadFrequently: true });
    let mask = null;
    if (L.area) {
      mask = new Uint8Array(pw * ph);
      const x0 = Math.floor(L.area.x0 * pw), x1 = Math.ceil(L.area.x1 * pw), y0 = Math.floor(L.area.y0 * ph), y1 = Math.ceil(L.area.y1 * ph);
      for (let y = Math.max(0, y0); y < Math.min(ph, y1); y++) mask.fill(1, y * pw + Math.max(0, x0), y * pw + Math.min(pw, x1));
    }
    const s = SENS[L.sens] || SENS.normal;
    det = new ShotDetector(pw, ph, { mask, minThreshold: s.minThreshold, minArea: s.minArea });
    for (const s2 of L.shots) det.addKnownHole(s2.x * pw, s2.y * ph, 3);
  }
  let gray = null;
  function process(c) {
    const now = performance.now();
    if (now - L.lastProc < PROC_EVERY_MS) return;
    L.lastProc = now;
    pctx.drawImage(video, c.sx, c.sy, c.cw, c.ch, 0, 0, pw, ph);
    const img = pctx.getImageData(0, 0, pw, ph);
    gray = toGray(img.data, pw, ph, gray && gray.length === pw * ph ? gray : undefined);
    const res = det.push(gray);
    if (res.relocked) {
      if (res.relocked.matched && (res.relocked.dx || res.relocked.dy)) {
        for (const s of L.shots) { s.x += res.relocked.dx / pw; s.y += res.relocked.dy / ph; }
        toast('Camera moved. Markers re-aligned; check for a shot that landed while it was moving.');
      } else if (!res.relocked.matched) toast('The view changed. Check the markers, and tap to add any missed shot.', true);
    }
    for (const s of res.shots) addShot(s.x / pw, s.y / ph, false);
    setStatus(res.state);
  }

  function addShot(x, y, manual) {
    L.shots.push({ x, y, t: L.t0 ? Math.round((performance.now() - L.t0) / 100) / 10 : null, manual });
    if (manual && det) det.addKnownHole(x * pw, y * ph, 3);
    L.flash = { i: L.shots.length - 1, at: performance.now() };
    countEl.textContent = String(L.shots.length);
    countEl.classList.remove('pop'); void countEl.offsetWidth; countEl.classList.add('pop');
    if (navigator.vibrate) navigator.vibrate(manual ? 30 : [60, 40, 60]);
    renderControls();
  }

  function setStatus(state) {
    const txt = L.paused ? 'Paused' : state === 'settling' ? 'Hold still… locking on to the target' : state === 'disturbed' ? 'Camera moved. Hold still to re-lock…' : 'Watching for hits';
    if (txt !== L.status) { L.status = txt; statusEl.textContent = txt; statusEl.dataset.state = L.paused ? 'paused' : state; }
  }

  // Pointer: draw a watch area while framing; tap to add a missed shot while tracking.
  let drag = null;
  view.addEventListener('pointerdown', (ev) => {
    const p = toNorm(ev);
    if (L.phase === 'frame' && L.areaMode) { drag = { a: p }; view.setPointerCapture(ev.pointerId); }
    else drag = { tap: p, x: ev.clientX, y: ev.clientY };
  });
  view.addEventListener('pointermove', (ev) => {
    if (!drag || !drag.a) return;
    const p = toNorm(ev), cl = (v) => Math.max(0, Math.min(1, v));
    L.area = { x0: cl(Math.min(drag.a.x, p.x)), y0: cl(Math.min(drag.a.y, p.y)), x1: cl(Math.max(drag.a.x, p.x)), y1: cl(Math.max(drag.a.y, p.y)) };
  });
  view.addEventListener('pointerup', (ev) => {
    const d = drag; drag = null;
    if (!d) return;
    if (d.a) {
      if (L.area && (L.area.x1 - L.area.x0 < 0.08 || L.area.y1 - L.area.y0 < 0.08)) L.area = null;
      L.areaMode = false; renderControls(); return;
    }
    if (L.phase !== 'track' || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 12) return;
    const p = d.tap;
    if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return;
    addShot(p.x, p.y, true);
    toast(`Shot ${L.shots.length} added by hand`);
  });

  // Controls
  const caps = (L.track.getCapabilities && L.track.getCapabilities()) || {};
  const hasZoom = caps.zoom && caps.zoom.max > caps.zoom.min;
  async function cameraPicker() {
    let cams = [];
    try { cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'); } catch { /* ignore */ }
    if (cams.length < 2) return null;
    const cur = L.track.getSettings ? L.track.getSettings().deviceId : '';
    const sel = h('select', { 'aria-label': 'Camera', onchange: async () => {
      try { await startStream(L, video, sel.value); L.zoomSet = false; renderControls(); } catch (e) { toast(cameraError(e), true); }
    } }, cams.map((c, i) => h('option', { value: c.deviceId, selected: c.deviceId === cur }, c.label || `Camera ${i + 1}`)));
    return h('label', { class: 'tl-field' }, h('span', null, 'Lens'), sel);
  }
  let picker = null;
  cameraPicker().then((p) => { picker = p; renderControls(); });

  function renderControls() {
    const kids = [];
    if (L.phase === 'frame') {
      const c2 = (L.track.getCapabilities && L.track.getCapabilities()) || {};
      const z = c2.zoom && c2.zoom.max > c2.zoom.min ? c2.zoom : null;
      if (z) {
        const cur = (L.track.getSettings && L.track.getSettings().zoom) || z.min;
        kids.push(h('label', { class: 'tl-field' }, h('span', null, 'Camera zoom'), h('input', { type: 'range', min: z.min, max: z.max, step: z.step || 0.1, value: cur, 'aria-label': 'Camera zoom',
          oninput: (e) => L.track.applyConstraints({ advanced: [{ zoom: Number(e.target.value) }] }).catch(() => {}) })));
      }
      kids.push(h('label', { class: 'tl-field' }, h('span', null, z ? 'Digital zoom' : 'Zoom'), h('input', { type: 'range', min: 1, max: 6, step: 0.1, value: L.dz, 'aria-label': z ? 'Digital zoom' : 'Zoom',
        oninput: (e) => { L.dz = Number(e.target.value); L.area = null; } })));
      if (picker) kids.push(picker);
      kids.push(h('label', { class: 'tl-field' }, h('span', null, 'Sensitivity'), h('select', { 'aria-label': 'Sensitivity', onchange: (e) => { L.sens = e.target.value; } },
        Object.entries(SENS).map(([k, s]) => h('option', { value: k, selected: k === L.sens }, s.label)))));
      kids.push(h('div', { class: 'tl-buttons' },
        h('button', { class: 'btn secondary', 'aria-pressed': L.areaMode ? 'true' : 'false', onclick: () => { L.areaMode = !L.areaMode; if (L.areaMode) toast('Drag a box around the target'); renderControls(); } }, L.areaMode ? 'Drag on the picture…' : (L.area ? 'Redraw watch area' : 'Set watch area')),
        L.area && h('button', { class: 'btn secondary', onclick: () => { L.area = null; renderControls(); } }, 'Clear area'),
        h('button', { class: 'btn big', onclick: startTracking }, L.shots.length ? 'Resume tracking' : 'Start tracking')));
      if (!z && !hasZoom) kids.push(h('p', { class: 'small tl-note' }, 'This camera doesn’t offer optical zoom to the browser, so zoom here is digital. Try another lens if the list has one.'));
    } else {
      kids.push(h('div', { class: 'tl-buttons' },
        h('button', { class: 'btn secondary', disabled: !L.shots.length, onclick: () => { const s = L.shots.pop(); if (s) { countEl.textContent = String(L.shots.length); toast('Removed the last shot'); renderControls(); } } }, 'Undo last'),
        h('button', { class: 'btn secondary', onclick: () => { L.paused = !L.paused; if (!L.paused && det) { det.reset(); restoreHoles(); } setStatus(det ? det.state : 'settling'); renderControls(); } }, L.paused ? 'Resume' : 'Pause'),
        h('button', { class: 'btn secondary', onclick: () => { L.phase = 'frame'; L.paused = false; statusEl.textContent = 'Reframe the target, then resume'; L.status = ''; renderControls(); } }, 'Reframe'),
        h('button', { class: 'btn big', onclick: finish }, 'Photo & finish')),
        h('p', { class: 'small tl-note' }, 'Missed one? Tap the picture where it hit.'));
    }
    controls.replaceChildren(...kids.filter(Boolean));
  }
  const restoreHoles = () => { for (const s of L.shots) det.addKnownHole(s.x * pw, s.y * ph, 3); };

  function startTracking() {
    if (L.shots.length && L.reframed) toast('The view changed: markers from before may be off. Fix them on the photo at the end.');
    L.phase = 'track'; L.areaMode = false; L.paused = false;
    if (!L.t0) L.t0 = performance.now();
    L.reframed = true;
    makeDetector(); setStatus('settling'); keepAwake(L); renderControls();
  }

  async function finish() {
    const photo = grabPhoto(video, crop());
    const data = { photo: photo.url, w: photo.w, h: photo.h, shots: L.shots.map((s) => ({ ...s })) };
    L.close();
    reviewDialog(data);
  }

  renderControls();
  statusEl.textContent = 'Zoom in on the target, then press Start tracking';
  draw();
}

async function startStream(L, video, deviceId) {
  if (L.stream) L.stream.getTracks().forEach((t) => t.stop());
  // zoom: true asks for zoom permission along with the camera (Chrome); browsers without it ignore it.
  const base = { width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30 }, zoom: true };
  const constraints = { audio: false, video: deviceId ? { ...base, deviceId: { exact: deviceId } } : { ...base, facingMode: { ideal: 'environment' } } };
  L.stream = await navigator.mediaDevices.getUserMedia(constraints);
  L.track = L.stream.getVideoTracks()[0];
  // Keep refocusing on its own; some phones otherwise hunt when a hole appears.
  try { const c = L.track.getCapabilities ? L.track.getCapabilities() : {}; if (c.focusMode && c.focusMode.includes('continuous')) await L.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* optional */ }
  video.srcObject = L.stream;
  await video.play().catch(() => {});
  if (!video.videoWidth) await new Promise((res) => { video.onloadedmetadata = res; setTimeout(res, 3000); });
}

async function keepAwake(L) {
  try { if ('wakeLock' in navigator && !L.wake) { L.wake = await navigator.wakeLock.request('screen'); L.wake.addEventListener('release', () => { L.wake = null; }); } } catch { /* not supported or not allowed */ }
}

function cameraError(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Camera permission was refused. Allow the camera for this site in the browser settings (the lock icon by the address), then try again.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No usable camera was found on this device.';
  if (n === 'NotReadableError') return 'The camera is busy in another app. Close it and try again.';
  return (e && e.message) || 'The camera could not start.';
}

/** The current view (digital zoom crop) as a JPEG, longest side PHOTO_LONG. */
function grabPhoto(video, c) {
  const k = Math.min(1, PHOTO_LONG / Math.max(c.cw, c.ch)), w = Math.round(c.cw * k), hh = Math.round(c.ch * k);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = hh;
  cv.getContext('2d').drawImage(video, c.sx, c.sy, c.cw, c.ch, 0, 0, w, hh);
  return { url: jpeg(cv), w, h: hh };
}
function jpeg(cv) {
  for (const q of [0.85, 0.75, 0.6, 0.45]) { const u = cv.toDataURL('image/jpeg', q); if (u.length < 2_900_000) return u; }
  return cv.toDataURL('image/jpeg', 0.3);
}

function fromPhotoFile(file) {
  const img = new Image();
  const reader = new FileReader();
  reader.onload = () => { img.src = reader.result; };
  img.onload = () => {
    const k = Math.min(1, PHOTO_LONG / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    reviewDialog({ photo: jpeg(cv), w: cv.width, h: cv.height, shots: [] });
  };
  img.onerror = () => toast('That file could not be opened as a picture.', true);
  reader.readAsDataURL(file);
}

// ---------------------------------------------------------------- markers + editor

function drawMarkers(ctx, shots, f, dpr, flash) {
  const r = Math.max(11, Math.min(20, f.dw / dpr / 45)) * dpr;
  ctx.save();
  ctx.font = `700 ${Math.round(r * 1.05)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  shots.forEach((s, i) => {
    const x = f.ox + s.x * f.dw, y = f.oy + s.y * f.dh;
    const fresh = flash && flash.i === i && performance.now() - flash.at < 1800;
    if (fresh) { // expanding ring for the newest hit
      const k = (performance.now() - flash.at) / 1800;
      ctx.beginPath(); ctx.arc(x, y, r * (1.2 + k * 2.5), 0, Math.PI * 2); ctx.strokeStyle = `rgba(255,188,120,${1 - k})`; ctx.lineWidth = 3 * dpr; ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(x, y, r * 0.55, 0, Math.PI * 2); ctx.lineWidth = 4 * dpr; ctx.strokeStyle = '#11251F'; ctx.stroke(); ctx.lineWidth = 2 * dpr; ctx.strokeStyle = s.selected ? '#fff' : '#FFBC78'; ctx.stroke();
    // number tag, up and right of the hole so it doesn't hide it
    const tx = x + r * 1.1, ty = y - r * 1.1;
    ctx.beginPath(); ctx.arc(tx, ty, r * 0.85, 0, Math.PI * 2); ctx.fillStyle = s.selected ? '#fff' : fresh ? '#FFBC78' : s.manual ? '#E8D9C3' : '#FFBC78'; ctx.fill();
    ctx.lineWidth = 2 * dpr; ctx.strokeStyle = '#11251F'; ctx.stroke();
    ctx.fillStyle = '#11251F'; ctx.fillText(String(i + 1), tx, ty + dpr);
  });
  ctx.restore();
}

/** Check and fix the shots on the still photo, then save. */
function reviewDialog(data) {
  const shots = data.shots.map((s) => ({ ...s }));
  const today = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });
  const title = h('input', { value: `Target ${today}`, 'aria-label': 'Title' });
  const distance = h('input', { placeholder: 'e.g. 15 yd', 'aria-label': 'Distance' });
  const gun = h('input', { placeholder: 'e.g. Glock 19, 9mm', 'aria-label': 'Gun and caliber' });
  const notes = h('textarea', { placeholder: 'Notes', 'aria-label': 'Notes', style: 'font-family:inherit;font-size:1rem;min-height:4rem' });
  const err = h('div', { class: 'error', role: 'alert' });
  const ed = photoEditor(data.photo, shots);
  const root = h('div', { class: 'tracker-review', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Check and save target' },
    h('div', { class: 'tr-inner' },
      h('h1', null, 'Check your target'),
      h('p', { class: 'muted small', style: 'margin-top:0' }, 'Drag a marker onto its hole, tap empty paper to add a shot, or tap a marker and remove it.'),
      ed.el,
      h('div', { class: 'tr-fields' },
        h('label', { class: 'field' }, h('span', null, 'Title'), title),
        h('label', { class: 'field' }, h('span', null, 'Distance'), distance),
        h('label', { class: 'field' }, h('span', null, 'Gun / caliber'), gun),
        h('label', { class: 'field', style: 'grid-column:1/-1' }, h('span', null, 'Notes'), notes)),
      err,
      h('div', { class: 'row end' },
        h('button', { class: 'btn secondary', onclick: async () => { if (!shots.length || await confirmDialog('Discard this target?', 'Discard')) close(); } }, 'Discard'),
        h('button', { class: 'btn', onclick: async (e) => {
          e.target.disabled = true;
          try {
            const r = await A.post('/tracker', { title: title.value, distance: distance.value, gun: gun.value, notes: notes.value, shots: ed.shots(), photo: data.photo, photo_w: data.w, photo_h: data.h });
            close(); toast('Target saved'); navigate('#/tracker/' + r.id);
          } catch (x) { err.textContent = x.message; e.target.disabled = false; }
        } }, 'Save target'))));
  const close = () => { root.remove(); document.body.classList.remove('tl-open'); };
  document.body.append(root); document.body.classList.add('tl-open');
  window.addEventListener('hashchange', close, { once: true });
  ed.redraw();
}

/** Photo with draggable numbered markers. Returns { el, shots(), redraw() }. */
function photoEditor(photoUrl, shots, { onChange } = {}) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cv = h('canvas', { class: 'tr-canvas', role: 'img', 'aria-label': 'Target photo with numbered shots' });
  const info = h('div', { class: 'tr-info' });
  const img = new Image();
  let sel = -1;
  const el = h('div', { class: 'tr-editor' }, cv, info);
  const fitOf = () => ({ ox: 0, oy: 0, dw: cv.width, dh: cv.height });
  function redraw() {
    const wCss = el.clientWidth || 600, ar = img.naturalWidth ? img.naturalHeight / img.naturalWidth : 0.75;
    const maxH = window.innerHeight * 0.62, wFit = Math.min(wCss, maxH / ar);
    cv.style.width = wFit + 'px'; cv.style.height = wFit * ar + 'px';
    cv.width = Math.round(wFit * dpr); cv.height = Math.round(wFit * ar * dpr);
    const ctx = cv.getContext('2d');
    if (img.naturalWidth) ctx.drawImage(img, 0, 0, cv.width, cv.height); else { ctx.fillStyle = '#E9E2D2'; ctx.fillRect(0, 0, cv.width, cv.height); }
    drawMarkers(ctx, shots.map((s, i) => ({ ...s, selected: i === sel })), fitOf(), dpr, null);
    renderInfo();
  }
  function renderInfo() {
    const kids = [h('strong', null, `${shots.length} shot${shots.length === 1 ? '' : 's'}`)];
    const timed = shots.filter((s) => s.t != null);
    if (timed.length > 1) kids.push(h('span', { class: 'muted small' }, ` · first to last ${(timed[timed.length - 1].t - timed[0].t).toFixed(1)} s`));
    if (sel >= 0) kids.push(h('button', { class: 'btn danger small', style: 'margin-left:auto', onclick: () => { shots.splice(sel, 1); sel = -1; changed(); } }, `Remove shot ${sel + 1}`));
    info.replaceChildren(...kids);
  }
  const changed = () => { redraw(); onChange && onChange(); };
  const pos = (ev) => { const r = cv.getBoundingClientRect(); return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height, px: ev.clientX - r.left, py: ev.clientY - r.top, w: r.width, h: r.height }; };
  let drag = null;
  cv.addEventListener('pointerdown', (ev) => {
    const p = pos(ev);
    let hit = -1, best = 26;
    shots.forEach((s, i) => { const d = Math.hypot(s.x * p.w - p.px, s.y * p.h - p.py); if (d < best) { best = d; hit = i; } });
    drag = { i: hit, sx: ev.clientX, sy: ev.clientY, moved: false };
    if (hit >= 0) { cv.setPointerCapture(ev.pointerId); ev.preventDefault(); }
  });
  cv.addEventListener('pointermove', (ev) => {
    if (!drag || drag.i < 0) return;
    if (Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) > 6) drag.moved = true;
    if (!drag.moved) return;
    const p = pos(ev);
    shots[drag.i].x = Math.max(0, Math.min(1, p.x)); shots[drag.i].y = Math.max(0, Math.min(1, p.y)); shots[drag.i].manual = true;
    sel = drag.i; redraw();
  });
  cv.addEventListener('pointerup', (ev) => {
    const d = drag; drag = null;
    if (!d) return;
    if (d.i >= 0) { if (d.moved) onChange && onChange(); else { sel = sel === d.i ? -1 : d.i; redraw(); } return; }
    if (Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) > 10) return;
    if (sel >= 0) { sel = -1; redraw(); return; } // first tap just clears the selection
    const p = pos(ev);
    if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return;
    shots.push({ x: p.x, y: p.y, t: null, manual: true }); changed();
  });
  cv.style.touchAction = 'none';
  if (photoUrl) { img.onload = redraw; img.src = photoUrl; }
  window.addEventListener('resize', () => { if (el.isConnected) redraw(); });
  return { el, shots: () => shots.map(({ x, y, t, manual }) => ({ x, y, t, manual })), redraw };
}

// ---------------------------------------------------------------- saved session

async function savedSession(el, id) {
  const { session: s } = await A.get('/tracker/' + id);
  const shots = s.shots.map((x) => ({ ...x }));
  const saveBtn = h('button', { class: 'btn', disabled: true, onclick: async () => {
    try { await A.patch('/tracker/' + id, { shots: ed.shots(), title: title.value, distance: distance.value, gun: gun.value, notes: notes.value }); toast('Saved'); saveBtn.disabled = true; } catch (e) { toast(e.message, true); }
  } }, 'Save changes');
  const dirty = () => { saveBtn.disabled = false; };
  const ed = photoEditor(s.photo, shots, { onChange: dirty });
  const title = h('input', { value: s.title, 'aria-label': 'Title', oninput: dirty });
  const distance = h('input', { value: s.distance || '', 'aria-label': 'Distance', oninput: dirty });
  const gun = h('input', { value: s.gun || '', 'aria-label': 'Gun and caliber', oninput: dirty });
  const notes = h('textarea', { 'aria-label': 'Notes', style: 'font-family:inherit;font-size:1rem;min-height:4rem', oninput: dirty }, s.notes || '');
  const timed = s.shots.map((x, i) => ({ ...x, n: i + 1 })).filter((x) => x.t != null);
  el.append(
    h('p', { class: 'noprint' }, h('a', { href: '#/tracker' }, '← Shot Tracker')),
    h('div', { class: 'card' },
      h('h1', null, s.title), h('div', { class: 'muted small', style: 'margin-bottom:.6rem' }, fmtWhen(s.created_at)),
      ed.el,
      h('div', { class: 'tr-fields' },
        h('label', { class: 'field' }, h('span', null, 'Title'), title),
        h('label', { class: 'field' }, h('span', null, 'Distance'), distance),
        h('label', { class: 'field' }, h('span', null, 'Gun / caliber'), gun),
        h('label', { class: 'field', style: 'grid-column:1/-1' }, h('span', null, 'Notes'), notes)),
      timed.length > 1 ? h('details', { style: 'margin:.4rem 0 1rem' }, h('summary', null, 'Shot times'),
        h('table', { class: 'plain' }, h('tbody', null, timed.map((x, i) => h('tr', null, h('td', null, `Shot ${x.n}`), h('td', { class: 'r' }, `${x.t.toFixed(1)} s`), h('td', { class: 'muted small' }, i ? `+${(x.t - timed[i - 1].t).toFixed(1)} s` : '')))))) : null,
      h('p', { class: 'muted small' }, 'Times are when the hole was seen, a fraction of a second after the shot. Shots marked by hand have no time.'),
      h('div', { class: 'row end' },
        h('button', { class: 'btn danger', onclick: async () => { if (await confirmDialog('Delete this target and its photo?')) { await A.del('/tracker/' + id); toast('Deleted'); navigate('#/tracker'); } } }, 'Delete'),
        saveBtn)));
  requestAnimationFrame(() => ed.redraw());
}
