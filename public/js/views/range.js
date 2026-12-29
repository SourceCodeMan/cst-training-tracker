import { h, clear, toast, nPeople, modal, confirmDialog, fmtTime, fmtValue, fmtWhen, debounce, fmtClock } from '../util.js';
import * as A from '../api.js';

const QKEY = 'cst_range_queue_v1';
const loadQueue = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const saveQueue = (q) => localStorage.setItem(QKEY, JSON.stringify(q));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
// Sights is a two-way toggle. Older free-text values ("red dot", "irons") are read into one of the two sides.
const SIGHTS = ['Dot', 'Irons'];
const normSights = (s) => (/iron/i.test(s || '') ? 'Irons' : /dot|red|optic|rmr|holo/i.test(s || '') ? 'Dot' : '');
function sightsToggle(value, onChange) {
  let cur = normSights(value);
  const wrap = h('div', { class: 'seg sights', role: 'group', 'aria-label': 'Sights' });
  const draw = () => clear(wrap).append(...SIGHTS.map((s) => h('button', { type: 'button', 'aria-pressed': String(cur === s), onclick: () => { cur = s; onChange(s); draw(); } }, s)));
  draw();
  return wrap;
}
const localMidnightUtc =() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString().slice(0, 19); };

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
    } finally { inflight = null; notify(); listeners.clear(); } // late joiners redraw too
  })();
  return inflight;
}

export async function rangePage(el) {
  const { state } = await import('../main.js');
  if (!(state.me.roles.admin || state.me.roles.scorer)) { el.append(h('div', { class: 'card' }, h('h1', null, 'Range Entry'), h('p', { class: 'error' }, 'Range officers only. Your instructor can add you to their session as a range officer.'))); return; }
  const [{ items }, { settings }, { orgs }] = await Promise.all([A.get('/admin/items'), A.get('/admin/settings'), A.get('/admin/orgs-list')]);
  const courses = items.filter((i) => i.active && i.kind === 'time' && i.range_course);
  const procSec = Number(settings.procedural_seconds), pdSec = Number(settings.points_down_seconds);
  let people = (await A.get('/admin/people')).people;
  const st = { person: null, course: courses[0] && courses[0].key, raw: '', proc: 0, pd: 0, gun: '', sights: '', q: '', church: null };
  const atChurch = (name) => !st.church || name === st.church;
  function setChurch(name) { st.church = name; st.q = ''; drawPicker(); drawLog(); document.getElementById('shooter-search')?.focus(); }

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
    if (st.church) pickWrap.append(h('div', { class: 'chip', style: 'margin-bottom:.6rem' }, h('span', null, h('span', { class: 'muted small', style: 'font-weight:400' }, 'Organization: '), st.church), h('button', { 'aria-label': 'Show all organizations', title: 'Show all organizations', onclick: () => setChurch(null) }, '✕')));
    if (st.person) {
      pickWrap.append(h('div', { class: 'chip' }, h('span', null, st.auto ? h('span', { class: 'muted small', style: 'font-weight:400' }, 'Up next: ') : '', st.person.name, st.person.org_name ? h('span', { class: 'muted small', style: 'font-weight:400' }, ' · ' + st.person.org_name) : ''), h('button', { 'aria-label': 'Change shooter', onclick: () => { st.person = null; st.auto = false; st.q = ''; drawPicker(); drawForm(); document.getElementById('shooter-search')?.focus(); } }, '✕')));
      return;
    }
    const input = h('input', { id: 'shooter-search', type: 'search', placeholder: 'Type a name or organization…', value: st.q, autocomplete: 'off', 'aria-label': 'Find shooter', oninput: debounce((e) => { st.q = e.target.value; drawList(); }, 80) });
    const list = h('div', { 'aria-live': 'polite' });
    function drawList() {
      clear(list);
      const pool = people.filter((p) => atChurch(p.org_name));
      const q = st.q.trim().toLowerCase(); if (!q) { list.append(h('p', { class: 'muted small' }, st.church ? `${nPeople(pool.length)} at ${st.church}` : `${nPeople(people.length)} on the roster`)); return; }
      // Churches whose name matches: clicking one shows only that church's runs on the right.
      const churches = st.church ? [] : [...new Set([...orgs.map((o) => o.name), ...people.map((p) => p.org_name).filter(Boolean)])].filter((n) => n.toLowerCase().includes(q)).sort().slice(0, 5);
      const hits = pool.filter((p) => p.name.toLowerCase().includes(q) || (p.org_name || '').toLowerCase().includes(q)).slice(0, 12);
      if (!churches.length && !hits.length) { list.append(h('p', { class: 'muted' }, 'No match. Use “Add new shooter” below.')); return; }
      list.append(h('div', { class: 'picklist' },
        churches.map((n) => h('button', { type: 'button', class: 'church-pick', onclick: () => setChurch(n) }, h('strong', null, n), h('span', { class: 'muted' }, `Organization · ${nPeople(people.filter((p) => p.org_name === n).length)}`))),
        hits.map((p) => h('button', { type: 'button', onclick: () => choose(p) }, h('strong', null, p.name), h('span', { class: 'muted' }, p.org_name || 'Independent')))));
    }
    pickWrap.append(input, list, h('button', { class: 'btn secondary small', style: 'margin-top:.6rem', onclick: addShooter }, '+ Add new shooter'));
    drawList();
  }
  function choose(p, auto = false) { st.person = p; st.auto = auto; st.gun = p.gun || ''; st.sights = normSights(p.sights); drawPicker(); drawForm(); document.getElementById('raw-time')?.focus(); }

  function addShooter() {
    const name = h('input', { placeholder: 'Full name', 'aria-label': 'Full name' }), church = h('select', { 'aria-label': 'Organization' }, h('option', { value: '' }, 'Independent'), orgs.map((o) => h('option', { value: o.id }, o.name)));
    const err = h('div', { class: 'error', role: 'alert' });
    modal('Add new shooter', h('div', null, h('label', { class: 'field' }, h('span', null, 'Name'), name), h('label', { class: 'field' }, h('span', null, 'Organization'), church), err), { actions: (close) => [
      h('button', { class: 'btn secondary', onclick: close }, 'Cancel'),
      h('button', { class: 'btn', onclick: async () => { try { const { state } = await import('../main.js'); const sid = (classes.find((c) => c.id === classSel) || {}).session_id || (state.me.sessions.find((x) => x.role !== 'member' && !x.archived) || {}).id;
          const r = await A.post('/admin/people', { name: name.value, org_id: church.value || null, session_id: sid }); people = (await A.get('/admin/people')).people; close(); choose(people.find((p) => p.id === r.id)); } catch (e) { err.textContent = e.message; } } }, 'Add & select')] });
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
      h('div', { class: 'courses', role: 'group', 'aria-label': 'Course' }, courses.map((c) => h('button', { type: 'button', 'aria-pressed': String(st.course === c.key), onclick: (e) => { st.course = c.key; drawClass(); if (st.auto && !st.raw) { st.person = null; st.auto = false; if (!autoPick()) drawPicker(); } formWrap.querySelectorAll('.courses button').forEach((b) => b.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); drawFinal(); } }, c.name))),
      h('label', { class: 'field', style: 'margin:.8rem 0 0' }, h('span', null, 'Gun'), h('input', { value: st.gun, 'aria-label': 'Gun', placeholder: 'e.g. Glock 48', oninput: (e) => { st.gun = e.target.value; } })),
      h('div', { class: 'field', style: 'margin:.8rem 0 0' }, h('span', null, 'Sights'), sightsToggle(st.sights, (s) => { st.sights = s; })),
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
      try { await A.post('/admin/results', body); }
      catch (e) {
        // Not signed up for tonight: offer to sign them up at the door, then save.
        if (e.status !== 409 || !e.data || e.data.code !== 'needs_signup') throw e;
        const cid = await walkInDialog(name, e.data.classes);
        if (!cid) { saveBtn.disabled = false; return; }
        Object.assign(body, { class_id: cid, walk_in: true });
        await A.post('/admin/results', body);
      }
      toast(`Saved ${name}: ${fmtTime(f)}`);
    } catch (e) {
      if (e.offline || e.status >= 500) {
        // Entered with no connection: the run is for tonight's class, so it signs them in when it syncs.
        // (Server picks their church's class tonight, or the one selected here.)
        if (!body.class_id) Object.assign(body, classSel ? { class_id: classSel, walk_in: true } : { walk_in: true });
        const q = loadQueue(); q.push({ body, name, course: st.course, final: f, at: body.recorded_at, church: st.person.org_name }); saveQueue(q);
        toast('Offline — saved on this tablet, will sync', true);
      } else { toast(e.message, true); saveBtn.disabled = false; return; }
    }
    const g = st.gun, s2 = st.sights; const pid = st.person.id;
    const idx = people.findIndex((p) => p.id === pid); if (idx >= 0) people[idx] = { ...people[idx], gun: g, sights: s2 };
    Object.assign(st, { person: null, auto: false, raw: '', proc: 0, pd: 0, gun: '', sights: '', q: '' });
    drawPicker(); drawForm(); drawQueue(); await drawLog(); await loadClasses();
    if (!autoPick(pid)) document.getElementById('shooter-search')?.focus();
  }

  function walkInDialog(name, list) {
    return new Promise((resolve) => {
      const pick = list.length > 1 ? h('select', { 'aria-label': 'Class' }, list.map((c) => h('option', { value: c.id, selected: c.id === classSel }, `${c.org_name}: ${c.title}, ${fmtClock(c.start_time)}`))) : null;
      modal('Not signed up for tonight', h('div', null,
        h('p', null, `${name} is not signed up for ${list.length === 1 ? `${list[0].org_name}\u2019s ${list[0].title}` : 'tonight\u2019s class'}. Everyone who shoots has to be signed up.`),
        pick ? h('label', { class: 'field' }, h('span', null, 'Class'), pick) : ''),
      { actions: (close) => [
        h('button', { class: 'btn secondary', onclick: () => { close(); resolve(null); } }, 'Cancel'),
        h('button', { class: 'btn', onclick: () => { close(); resolve(pick ? Number(pick.value) : list[0].id); } }, 'Sign up, check in & save')] });
    });
  }

  // Auto-select who shoots next, using the order chosen above. The range officer can tap anyone else.
  //  - Course order: the first checked-in person who hasn't shot the selected course yet.
  //  - Other orders: the person after the one just saved (wrapping round), never the same person twice in a row.
  function autoPick(afterPid) {
    if (st.person || st.q) return false;
    const c = classes.find((x) => x.id === classSel); if (!c) return false;
    const list = sortPeople(c.people.filter((p) => p.checked_in_at)); if (!list.length) return false;
    let next;
    if (order === 'course') next = list.find((p) => !didCourse(p.person_id));
    else { const i = list.findIndex((p) => p.person_id === afterPid); next = i >= 0 ? list[(i + 1) % list.length] : (list.find((p) => !didCourse(p.person_id)) || list[0]); if (next && next.person_id === afterPid) next = null; }
    const p = next && people.find((x) => x.id === next.person_id);
    if (!p) return false;
    choose(p, true);
    return true;
  }

  async function drawLog() {
    let rows = [];
    try { rows = (await A.get('/admin/results?since=' + localMidnightUtc())).results; } catch { /* offline: show pending only */ }
    todayRuns = rows; drawClass();
    let pending = loadQueue().slice().reverse();
    const total = rows.length + pending.length;
    rows = rows.filter((r) => atChurch(r.org_name)); pending = pending.filter((p) => atChurch(p.church));
    const nameOf = (k) => (items.find((i) => i.key === k) || { name: k }).name;
    clear(log).append(
      h('div', { class: 'row', style: 'margin-bottom:.4rem' }, h('h2', { style: 'margin:0' }, st.church ? `This session · ${st.church}` : 'This session'),
        h('span', { class: 'muted small' }, st.church ? `${rows.length + pending.length} of ${total} entries today` : `${total} entries today`),
        st.church && h('button', { class: 'btn secondary small', onclick: () => setChurch(null) }, 'Show all organizations')),
      h('div', { class: 'card', style: 'padding:0;overflow:auto' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Organization', 'Name', 'Gun / Sights', 'Course', 'Raw', '# Proc', 'Pts down', 'Final', ''].map((t, i) => h('th', { class: i >= 4 && i < 8 ? 'r' : '' }, t)))),
        h('tbody', null,
          pending.map((p) => h('tr', { class: 'pending' }, h('td', null, p.church || ''), h('td', null, p.name, ' ', h('span', { class: 'badge warn' }, 'pending sync')), h('td', null, [p.body.gun, p.body.sights].filter(Boolean).join(' / ')), h('td', null, nameOf(p.course)), h('td', { class: 'r' }, fmtTime(p.body.raw_time)), h('td', { class: 'r' }, p.body.procedurals), h('td', { class: 'r' }, p.body.points_down), h('td', { class: 'r' }, h('strong', null, fmtTime(p.final))), h('td'))),
          rows.map((r) => h('tr', null, h('td', null, r.org_name || ''), h('td', null, r.person_name, h('div', { class: 'muted small' }, fmtWhen(r.recorded_at))), h('td', null, [r.gun, r.sights].filter(Boolean).join(' / ')), h('td', null, r.item_name),
            h('td', { class: 'r' }, fmtTime(r.raw_time)), h('td', { class: 'r' }, r.procedurals ?? ''), h('td', { class: 'r' }, r.points_down ?? ''), h('td', { class: 'r' }, h('strong', null, fmtValue(r, r))),
            h('td', { class: 'right nowrap' }, r.kind !== 'check' && h('button', { class: 'btn secondary small', onclick: () => editResult(r) }, 'Edit'), ' ', h('button', { class: 'btn danger small', 'aria-label': `Delete ${r.person_name} ${r.item_name}`, onclick: async () => { if (await confirmDialog(`Delete ${r.person_name}’s ${r.item_name} run (${fmtTime(r.value)})?`)) { await A.del('/admin/results/' + r.id); toast('Deleted'); drawLog(); } } }, '✕')))),
          !rows.length && !pending.length && h('tr', null, h('td', { colspan: 9, class: 'muted' }, st.church ? `No runs for ${st.church} yet today.` : 'Nothing yet today. Pick a shooter on the left to log the first run.'))))));
  }

  /** Score courses (on target / A-zone) have no time to edit. */
  function editPair(r) {
    const v = h('input', { inputmode: 'numeric', value: r.value ?? '', 'aria-label': 'On target' }), v2 = h('input', { inputmode: 'numeric', value: r.value2 ?? '', 'aria-label': 'A-zone' });
    const err = h('div', { class: 'error', role: 'alert' });
    modal(`Edit ${r.person_name} — ${r.item_name}`, h('div', null, h('div', { class: 'row' }, h('label', { class: 'field grow' }, h('span', null, 'On target'), v), h('label', { class: 'field grow' }, h('span', null, 'A-zone'), v2)), err), { actions: (close) => [
      h('button', { class: 'btn secondary', onclick: close }, 'Cancel'),
      h('button', { class: 'btn', onclick: async () => { try { await A.patch('/admin/results/' + r.id, { value: v.value, value2: v2.value }); close(); toast('Updated'); drawLog(); } catch (e) { err.textContent = e.message; } } }, 'Save')] });
  }

  function editResult(r) {
    if (r.kind === 'pair') return editPair(r);
    const raw = h('input', { inputmode: 'decimal', value: r.raw_time ?? r.value, 'aria-label': 'Raw time' }), proc = h('input', { inputmode: 'numeric', value: r.procedurals ?? 0, 'aria-label': 'Procedurals' }), pd = h('input', { inputmode: 'numeric', value: r.points_down ?? 0, 'aria-label': 'Points down' });
    const gun = h('input', { value: r.gun || '', 'aria-label': 'Gun' });
    let sightsVal = r.sights || ''; // left as-is unless a side is tapped
    const sights = sightsToggle(r.sights, (s) => { sightsVal = s; });
    const err = h('div', { class: 'error', role: 'alert' });
    modal(`Edit ${r.person_name} — ${r.item_name}`, h('div', null, h('label', { class: 'field' }, h('span', null, 'Raw time'), raw), h('div', { class: 'row' }, h('label', { class: 'field grow' }, h('span', null, '# Procedurals'), proc), h('label', { class: 'field grow' }, h('span', null, 'Points down'), pd)),
      h('div', { class: 'row' }, h('label', { class: 'field grow' }, h('span', null, 'Gun'), gun), h('div', { class: 'field grow' }, h('span', null, 'Sights'), sights)), err), { actions: (close) => [
      h('button', { class: 'btn secondary', onclick: close }, 'Cancel'),
      h('button', { class: 'btn', onclick: async () => { try { await A.patch('/admin/results/' + r.id, { raw_time: raw.value.replace(',', '.'), procedurals: proc.value, points_down: pd.value, gun: gun.value, sights: sightsVal }); close(); toast('Updated'); drawLog(); } catch (e) { err.textContent = e.message; } } }, 'Save')] });
  }

  // ---- Today's class: who signed up / checked in, in shooting order ----------------
  // Order: sign-up order by default; or by church, last name, or "course" (who still needs the selected course first).
  let classes = [], classSel = null, todayRuns = [];
  let order = localStorage.getItem('cst_range_order') || 'signup';
  const classWrap = h('div');
  async function loadClasses() {
    try { ({ classes } = await A.get('/range/classes')); } catch { return; } // offline: keep the last list
    if (!classes.some((c) => c.id === classSel)) classSel = (classes.find((c) => c.canCheckIn) || classes[0] || {}).id ?? null;
    drawClass();
  }
  const lastName = (n) => { const w = n.trim().split(/\s+/); return (w[w.length - 1] + ' ' + w.slice(0, -1).join(' ')).toLowerCase(); };
  const didCourse = (pid) => todayRuns.some((r) => r.person_id === pid && r.item_key === st.course);
  function sortPeople(list) {
    const bySignup = (a, b) => a.signed_up_at.localeCompare(b.signed_up_at);
    const cmp = { signup: bySignup, church: (a, b) => (a.org_name || '').localeCompare(b.org_name || '') || bySignup(a, b),
      lastname: (a, b) => lastName(a.name).localeCompare(lastName(b.name)),
      course: (a, b) => Number(didCourse(a.person_id)) - Number(didCourse(b.person_id)) || bySignup(a, b) }[order] || bySignup;
    return list.slice().sort(cmp);
  }
  async function pickFromClass(pid) {
    let p = people.find((x) => x.id === pid);
    if (!p) { people = (await A.get('/admin/people')).people; p = people.find((x) => x.id === pid); }
    if (p) { st.church = null; choose(p); drawLog(); }
  }
  function drawClass() {
    clear(classWrap);
    if (!classes.length) return;
    const c = classes.find((x) => x.id === classSel); if (!c) return;
    const here = sortPeople(c.people.filter((p) => p.checked_in_at)), coming = sortPeople(c.people.filter((p) => !p.checked_in_at));
    const courseName = (courses.find((x) => x.key === st.course) || {}).name || '';
    const checkin = (p, undo) => async (e) => { e.stopPropagation(); try { await A.post(`/range/classes/${c.id}/checkin`, { person_id: p.person_id, undo }); await loadClasses(); } catch (err) { toast(err.message, true); } };
    const entry = (p, i, isHere) => h('div', { class: 'class-entry' + (isHere ? '' : ' waiting') },
      h('button', { type: 'button', class: 'pick', onclick: () => pickFromClass(p.person_id), title: 'Log a run for ' + p.name },
        h('span', { class: 'num' }, isHere ? String(i + 1) : '\u2022'), h('strong', null, p.name), h('span', { class: 'muted' }, p.org_name || 'Independent'),
        isHere && didCourse(p.person_id) && h('span', { class: 'badge ok', title: `Shot ${courseName} today` }, '\u2713 ' + courseName)),
      isHere ? h('button', { type: 'button', class: 'btn secondary small', 'aria-label': `Undo check-in for ${p.name}`, onclick: checkin(p, true) }, 'Undo')
        : h('button', { type: 'button', class: 'btn small', onclick: checkin(p, false) }, 'Check in'));
    classWrap.append(h('div', { class: 'card', style: 'margin-bottom:1rem' },
      h('div', { class: 'row', style: 'justify-content:space-between' },
        h('h2', { style: 'margin:0' }, 'Today\u2019s class'),
        classes.length > 1 ? h('select', { 'aria-label': 'Class', style: 'width:auto;max-width:100%;min-width:0', onchange: (e) => { classSel = Number(e.target.value); drawClass(); } },
          classes.map((x) => h('option', { value: x.id, selected: x.id === c.id }, `${x.session_name}: ${x.title}, ${fmtClock(x.start_time)}`)))
          : h('span', { class: 'muted' }, `${c.session_name}: ${c.title}, ${fmtClock(c.start_time)} to ${fmtClock(c.end_time)}`)),
      h('div', { class: 'row', style: 'margin:.6rem 0', role: 'group', 'aria-label': 'Shooting order' }, h('span', { class: 'muted small' }, 'ORDER'),
        h('div', { class: 'seg' }, [['signup', 'Sign-up'], ['church', 'Organization'], ['lastname', 'Last name'], ['course', 'Course']].map(([k, label]) =>
          h('button', { type: 'button', 'aria-pressed': String(order === k), title: k === 'course' ? `Who still needs ${courseName || 'the selected course'} goes first` : '', onclick: () => { order = k; localStorage.setItem('cst_range_order', k); drawClass(); } }, label)))),
      here.length ? h('div', { class: 'class-list' }, here.map((p, i) => entry(p, i, true))) : h('p', { class: 'muted' }, 'No one has checked in yet.'),
      coming.length > 0 && h('div', null, h('div', { class: 'muted small', style: 'margin:.7rem 0 .3rem' }, `COMING, NOT CHECKED IN (${coming.length})`), h('div', { class: 'class-list' }, coming.map((p, i) => entry(p, i, false)))),
      h('p', { class: 'muted small', style: 'margin:.6rem 0 0' }, 'The next shooter is picked for you in this order. Tap any name to pick someone else (logging a run checks them in). Walk-ins: search under \u201cLog a run\u201d and you\u2019ll be asked to sign them up.')));
  }

  const refreshAll = () => { drawQueue(); drawLog(); };
  drawPicker(); drawForm(); drawQueue(); await drawLog(); await loadClasses();
  autoPick();
  el.append(queueBar, classWrap, h('div', { class: 'rangegrid' }, h('div', { class: 'card rangeform' }, h('h2', { style: 'margin-top:0' }, 'Log a run'), pickWrap, formWrap), log));

  // Keep trying while this page is open; stop when navigating away.
  const timer = setInterval(() => { if (!document.body.contains(queueBar) && !document.body.contains(log)) { clearInterval(timer); window.removeEventListener('online', onOnline); return; } drawQueue(); if (loadQueue().length) flushQueue(refreshAll); loadClasses(); }, 15000);
  const onOnline = () => flushQueue(refreshAll);
  window.addEventListener('online', onOnline);
  drawQueue(); // another tab or view may have synced while this one was loading
  if (loadQueue().length) flushQueue(refreshAll);
}
