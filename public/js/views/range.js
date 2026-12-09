import { h, clear, toast, modal, confirmDialog, fmtTime, fmtValue, fmtWhen, debounce } from '../util.js';
import * as A from '../api.js';

const QKEY = 'cst_range_queue_v1';
const loadQueue = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const saveQueue = (q) => localStorage.setItem(QKEY, JSON.stringify(q));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const localMidnightUtc = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString().slice(0, 19); };

let inflight = null;
const listeners = new Set();
/**
 * Send queued saves. One run at a time; every caller shares it and every caller's onProgress fires,
 * so whichever view is on screen redraws. Stops at the first network failure; entries the server
 * rejects as invalid are dropped (with a toast) so they can't block the ones behind them.
 */
export function flushQueue(onProgress) {
  if (onProgress) listeners.add(onProgress);
  if (inflight) return inflight;
  const notify = () => listeners.forEach((fn) => { try { fn(); } catch { /* a stale view must not break the sync */ } });
  inflight = (async () => {
    try {
      const q = loadQueue();
      while (q.length) {
        const item = q[0];
        try { await A.post('/admin/results', item.body); q.shift(); saveQueue(q); notify(); }
        catch (e) {
          if (e.offline || e.status === 401 || e.status >= 500) break;
          q.shift(); saveQueue(q); toast(`Dropped an entry the server rejected: ${e.message}`, true); notify();
        }
      }
    } finally { inflight = null; listeners.clear(); }
  })();
  return inflight;
}

export async function rangePage(el) {
  const { state } = await import('../main.js');
  if (!(state.me.roles.admin || state.me.roles.scorer)) { el.append(h('div', { class: 'card' }, h('h1', null, 'Range Entry'), h('p', { class: 'error' }, 'Range officers only. Ask the program admin if you score at the range.'))); return; }
  const [{ items }, { settings }, { orgs }] = await Promise.all([A.get('/admin/items'), A.get('/admin/settings'), A.get('/admin/orgs-list')]);
  const courses = items.filter((i) => i.active && i.kind === 'time' && i.range_course);
  const procSec = Number(settings.procedural_seconds), pdSec = Number(settings.points_down_seconds);
  let people = (await A.get('/admin/people')).people;
  const st = { person: null, course: courses[0] && courses[0].key, raw: '', proc: 0, pd: 0, gun: '', sights: '', q: '' };

  const queueBar = h('div'), log = h('div'), pickWrap = h('div'), formWrap = h('div');
  const rawNum = () => { const n = Number(String(st.raw).replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };
  const finalVal = () => { const r = rawNum(); return r == null ? null : Math.round((r + st.proc * procSec + st.pd * pdSec) * 100) / 100; };

  function drawQueue() {
    const q = loadQueue(); clear(queueBar);
    if (q.length) queueBar.append(h('div', { class: 'queue', role: 'status' }, h('strong', null, `${q.length} entr${q.length > 1 ? 'ies' : 'y'} waiting to sync`), h('span', { class: 'muted' }, 'Saved on this tablet. They will upload when the connection is back.'),
      h('button', { class: 'btn small', onclick: async () => { await flushQueue(refreshAll); if (loadQueue().length) toast('Still offline — will keep trying', true); } }, 'Sync now')));
  }

  function drawPicker() {
    clear(pickWrap);
    if (st.person) {
      pickWrap.append(h('div', { class: 'chip' }, h('span', null, st.person.name, st.person.org_name ? h('span', { class: 'muted small', style: 'font-weight:400' }, ' · ' + st.person.org_name) : ''), h('button', { 'aria-label': 'Change shooter', onclick: () => { st.person = null; st.q = ''; drawPicker(); drawForm(); document.getElementById('shooter-search')?.focus(); } }, '✕')));
      return;
    }
    const input = h('input', { id: 'shooter-search', type: 'search', placeholder: 'Type a name or church…', value: st.q, autocomplete: 'off', 'aria-label': 'Find shooter', oninput: debounce((e) => { st.q = e.target.value; drawList(); }, 80) });
    const list = h('div', { 'aria-live': 'polite' });
    function drawList() {
      clear(list);
      const q = st.q.trim().toLowerCase(); if (!q) { list.append(h('p', { class: 'muted small' }, `${people.length} people on the roster`)); return; }
      const hits = people.filter((p) => p.name.toLowerCase().includes(q) || (p.org_name || '').toLowerCase().includes(q)).slice(0, 12);
      list.append(hits.length ? h('div', { class: 'picklist' }, hits.map((p) => h('button', { type: 'button', onclick: () => choose(p) }, h('strong', null, p.name), h('span', { class: 'muted' }, p.org_name || 'Independent')))) : h('p', { class: 'muted' }, 'No match. Use “Add new shooter” below.'));
    }
    pickWrap.append(input, list, h('button', { class: 'btn secondary small', style: 'margin-top:.6rem', onclick: addShooter }, '+ Add new shooter'));
    drawList();
  }
  function choose(p) { st.person = p; st.gun = p.gun || ''; st.sights = p.sights || ''; drawPicker(); drawForm(); document.getElementById('raw-time')?.focus(); }

  function addShooter() {
    const name = h('input', { placeholder: 'Full name', 'aria-label': 'Full name' }), church = h('select', { 'aria-label': 'Church' }, h('option', { value: '' }, 'Independent'), orgs.map((o) => h('option', { value: o.id }, o.name)));
    const err = h('div', { class: 'error', role: 'alert' });
    modal('Add new shooter', h('div', null, h('label', { class: 'field' }, h('span', null, 'Name'), name), h('label', { class: 'field' }, h('span', null, 'Church'), church), err), { actions: (close) => [
      h('button', { class: 'btn secondary', onclick: close }, 'Cancel'),
      h('button', { class: 'btn', onclick: async () => { try { const r = await A.post('/admin/people', { name: name.value, org_id: church.value || null }); people = (await A.get('/admin/people')).people; close(); choose(people.find((p) => p.id === r.id)); } catch (e) { err.textContent = e.message; } } }, 'Add & select')] });
  }

  function stepper(label, key) {
    const out = h('output', { 'aria-live': 'polite' }, String(st[key]));
    const set = (v) => { st[key] = Math.max(0, v); out.textContent = String(st[key]); drawFinal(); };
    return h('div', { class: 'stepcol' }, h('strong', null, label), h('div', { class: 'stepper' }, h('button', { type: 'button', 'aria-label': `${label} minus`, onclick: () => set(st[key] - 1) }, '\u2212'), out, h('button', { type: 'button', 'aria-label': `${label} plus`, onclick: () => set(st[key] + 1) }, '+')));
  }
  const finalBox = h('div', { class: 'final', 'aria-live': 'polite' });
  function drawFinal() {
    const f = finalVal(); clear(finalBox).append(h('small', null, 'FINAL SCORE'), h('b', null, f == null ? '—' : fmtTime(f)), h('small', null, `+${procSec}s per procedural, +${pdSec}s per point down`));
    if (saveBtn) saveBtn.disabled = !(st.person && st.course && f != null);
  }
  let saveBtn;
  function drawForm() {
    clear(formWrap);
    if (!courses.length) { formWrap.append(h('p', { class: 'error' }, 'No range courses are set up. Add them in Admin → Courses.')); return; }
    const raw = h('input', { id: 'raw-time', class: 'rawtime', inputmode: 'decimal', placeholder: '0.00', 'aria-label': 'Raw time in seconds', value: st.raw, oninput: (e) => { st.raw = e.target.value; drawFinal(); } });
    saveBtn = h('button', { class: 'btn big', style: 'height:100%', onclick: save }, 'Save score');
    formWrap.append(
      h('div', { style: 'margin:.8rem 0 .4rem', class: 'muted small' }, 'COURSE'),
      h('div', { class: 'courses', role: 'group', 'aria-label': 'Course' }, courses.map((c) => h('button', { type: 'button', 'aria-pressed': String(st.course === c.key), onclick: (e) => { st.course = c.key; formWrap.querySelectorAll('.courses button').forEach((b) => b.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); drawFinal(); } }, c.name))),
      h('div', { class: 'row', style: 'margin-top:.8rem' }, h('label', { class: 'field grow', style: 'margin:0' }, h('span', null, 'Gun'), h('input', { value: st.gun, 'aria-label': 'Gun', placeholder: 'e.g. Glock 48', oninput: (e) => { st.gun = e.target.value; } })),
        h('label', { class: 'field grow', style: 'margin:0' }, h('span', null, 'Sights'), h('input', { value: st.sights, 'aria-label': 'Sights', placeholder: 'Dot / Irons', oninput: (e) => { st.sights = e.target.value; } }))),
      h('label', { class: 'field', style: 'margin-top:.8rem' }, h('span', null, 'Raw time (seconds)'), raw),
      h('div', { class: 'steps' }, stepper('# Procedurals', 'proc'), stepper('Points down', 'pd')),
      h('div', { class: 'savebar' }, finalBox, saveBtn));
    drawFinal();
  }

  async function save() {
    const f = finalVal(); if (!st.person || !st.course || f == null) return;
    const body = { person_id: st.person.id, item_key: st.course, raw_time: rawNum(), procedurals: st.proc, points_down: st.pd, gun: st.gun, sights: st.sights, client_id: uid(), recorded_at: new Date().toISOString() };
    const name = st.person.name;
    saveBtn.disabled = true;
    try {
      await A.post('/admin/results', body);
      toast(`Saved ${name}: ${fmtTime(f)}`);
    } catch (e) {
      if (e.offline || e.status >= 500) {
        const q = loadQueue(); q.push({ body, name, course: st.course, final: f, at: body.recorded_at, church: st.person.org_name }); saveQueue(q);
        toast('Offline — saved on this tablet, will sync', true);
      } else { toast(e.message, true); saveBtn.disabled = false; return; }
    }
    const g = st.gun, s2 = st.sights; const pid = st.person.id;
    const idx = people.findIndex((p) => p.id === pid); if (idx >= 0) people[idx] = { ...people[idx], gun: g, sights: s2 };
    Object.assign(st, { person: null, raw: '', proc: 0, pd: 0, gun: '', sights: '', q: '' });
    drawPicker(); drawForm(); drawQueue(); await drawLog();
    document.getElementById('shooter-search')?.focus();
  }

  async function drawLog() {
    let rows = [];
    try { rows = (await A.get('/admin/results?since=' + localMidnightUtc())).results; } catch { /* offline: show pending only */ }
    const pending = loadQueue().slice().reverse();
    const nameOf = (k) => (items.find((i) => i.key === k) || { name: k }).name;
    clear(log).append(
      h('div', { class: 'row', style: 'margin-bottom:.4rem' }, h('h2', { style: 'margin:0' }, 'This session'), h('span', { class: 'muted small' }, `${rows.length + pending.length} entries today`)),
      h('div', { class: 'card', style: 'padding:0;overflow:auto' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Church', 'Name', 'Gun / Sights', 'Course', 'Raw', '# Proc', 'Pts down', 'Final', ''].map((t, i) => h('th', { class: i >= 4 && i < 8 ? 'r' : '' }, t)))),
        h('tbody', null,
          pending.map((p) => h('tr', { class: 'pending' }, h('td', null, p.church || ''), h('td', null, p.name, ' ', h('span', { class: 'badge warn' }, 'pending sync')), h('td', null, [p.body.gun, p.body.sights].filter(Boolean).join(' / ')), h('td', null, nameOf(p.course)), h('td', { class: 'r' }, fmtTime(p.body.raw_time)), h('td', { class: 'r' }, p.body.procedurals), h('td', { class: 'r' }, p.body.points_down), h('td', { class: 'r' }, h('strong', null, fmtTime(p.final))), h('td'))),
          rows.map((r) => h('tr', null, h('td', null, r.org_name || ''), h('td', null, r.person_name, h('div', { class: 'muted small' }, fmtWhen(r.recorded_at))), h('td', null, [r.gun, r.sights].filter(Boolean).join(' / ')), h('td', null, r.item_name),
            h('td', { class: 'r' }, fmtTime(r.raw_time)), h('td', { class: 'r' }, r.procedurals ?? ''), h('td', { class: 'r' }, r.points_down ?? ''), h('td', { class: 'r' }, h('strong', null, fmtTime(r.value))),
            h('td', { class: 'right nowrap' }, h('button', { class: 'btn secondary small', onclick: () => editResult(r) }, 'Edit'), ' ', h('button', { class: 'btn danger small', 'aria-label': `Delete ${r.person_name} ${r.item_name}`, onclick: async () => { if (await confirmDialog(`Delete ${r.person_name}’s ${r.item_name} run (${fmtTime(r.value)})?`)) { await A.del('/admin/results/' + r.id); toast('Deleted'); drawLog(); } } }, '✕')))),
          !rows.length && !pending.length && h('tr', null, h('td', { colspan: 9, class: 'muted' }, 'Nothing yet today. Pick a shooter on the left to log the first run.'))))));
  }

  function editResult(r) {
    const raw = h('input', { inputmode: 'decimal', value: r.raw_time ?? r.value, 'aria-label': 'Raw time' }), proc = h('input', { inputmode: 'numeric', value: r.procedurals ?? 0, 'aria-label': 'Procedurals' }), pd = h('input', { inputmode: 'numeric', value: r.points_down ?? 0, 'aria-label': 'Points down' });
    const gun = h('input', { value: r.gun || '', 'aria-label': 'Gun' }), sights = h('input', { value: r.sights || '', 'aria-label': 'Sights' });
    const err = h('div', { class: 'error', role: 'alert' });
    modal(`Edit ${r.person_name} — ${r.item_name}`, h('div', null, h('label', { class: 'field' }, h('span', null, 'Raw time'), raw), h('div', { class: 'row' }, h('label', { class: 'field grow' }, h('span', null, '# Procedurals'), proc), h('label', { class: 'field grow' }, h('span', null, 'Points down'), pd)),
      h('div', { class: 'row' }, h('label', { class: 'field grow' }, h('span', null, 'Gun'), gun), h('label', { class: 'field grow' }, h('span', null, 'Sights'), sights)), err), { actions: (close) => [
      h('button', { class: 'btn secondary', onclick: close }, 'Cancel'),
      h('button', { class: 'btn', onclick: async () => { try { await A.patch('/admin/results/' + r.id, { raw_time: raw.value.replace(',', '.'), procedurals: proc.value, points_down: pd.value, gun: gun.value, sights: sights.value }); close(); toast('Updated'); drawLog(); } catch (e) { err.textContent = e.message; } } }, 'Save')] });
  }

  const refreshAll = () => { drawQueue(); drawLog(); };
  drawPicker(); drawForm(); drawQueue(); await drawLog();
  el.append(queueBar, h('div', { class: 'rangegrid' }, h('div', { class: 'card rangeform' }, h('h2', { style: 'margin-top:0' }, 'Log a run'), pickWrap, formWrap), log));

  // Keep trying while this page is open; stop when navigating away.
  const timer = setInterval(() => { if (!document.body.contains(queueBar) && !document.body.contains(log)) { clearInterval(timer); window.removeEventListener('online', onOnline); return; } if (loadQueue().length) flushQueue(refreshAll); }, 15000);
  const onOnline = () => flushQueue(refreshAll);
  window.addEventListener('online', onOnline);
  if (loadQueue().length) flushQueue(refreshAll);
}
