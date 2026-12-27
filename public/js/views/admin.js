import { h, clear, toast, modal, confirmDialog, fmtDate, fmtTime, debounce } from '../util.js';
import * as A from '../api.js';
import { render, state } from '../main.js';

const TABS = [['people', 'People'], ['churches', 'Organizations'], ['users', 'Users & roles'], ['courses', 'Courses'], ['import', 'Import'], ['settings', 'Settings'], ['billing', 'Billing'], ['activity', 'Activity & feedback']];

export async function adminPage(el, params) {
  if (!state.me.roles.admin) { el.append(h('div', { class: 'card' }, h('h1', null, 'Admin'), h('p', { class: 'error' }, 'Admins only. Ask the program admin if you need access.'))); return; }
  const tab = TABS.some(([k]) => k === params[0]) ? params[0] : 'people';
  el.append(h('h1', null, 'Admin'), h('div', { class: 'subtabs noprint' }, TABS.map(([k, label]) => h('a', { href: '#/admin/' + k, 'aria-current': tab === k ? 'page' : null }, label))));
  const area = h('div'); el.append(area);
  await ({ people, churches, users, courses, import: importer, settings, billing, activity })[tab](area);
}

const input = (label, attrs = {}) => h('label', { class: 'field' }, h('span', null, label), h('input', attrs));
const reload = () => render();
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

// ---------------------------------------------------------------- People
async function people(area) {
  const allOrgs = (await A.get('/orgs')).orgs, orgs = allOrgs.filter((o) => !o.archived_at);
  let q = '', org = '', permits = false;
  const list = h('div');
  async function load() {
    const d = await A.get(`/admin/people?q=${encodeURIComponent(q)}${org ? '&org=' + org : ''}&all=1${permits ? '&permits=1' : ''}`);
    clear(list).append(h('div', { class: 'card', style: 'padding:0;overflow:auto' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Name', 'Organization', 'Email', 'SC CWP', 'Account', ''].map((t) => h('th', null, t)))),
      h('tbody', null, d.people.map((p) => h('tr', { style: p.active ? '' : 'opacity:.5' },
        h('td', null, h('a', { href: '#/person/' + p.id }, p.name), !p.active && h('span', { class: 'badge', title: p.archived_at ? `Archived ${fmtDate(p.archived_at.slice(0, 10))}. Kept for 5 years.` : '' }, 'archived')),
        h('td', null, h('select', { 'aria-label': `Organization for ${p.name}`, style: 'min-height:44px', onchange: guard(async (e) => { await A.patch('/admin/people/' + p.id, { org_id: e.target.value || null }); toast('Moved'); }) }, h('option', { value: '' }, 'Independent'), allOrgs.filter((o) => !o.archived_at || o.id === p.org_id).map((o) => h('option', { value: o.id, selected: o.id === p.org_id }, o.archived_at ? `${o.name} (archived)` : o.name)))),
        h('td', { class: 'muted' }, p.email || ''), h('td', null, fmtDate(p.cwp_exp), ' ', p.cwp_status === 'expired' ? h('span', { class: 'badge warn' }, 'expired') : p.cwp_status === 'expiring' ? h('span', { class: 'badge warn' }, 'expires soon') : ''), h('td', null, p.has_account ? h('span', { class: 'badge ok' }, 'Yes') : ''),
        h('td', { class: 'right nowrap' }, h('button', { class: 'btn secondary small', onclick: () => mergeDialog(p, d.people) }, 'Merge'), ' ', h('button', { class: 'btn secondary small', onclick: () => linkDialog(p) }, 'Link account'), ' ',
          p.active
            ? h('button', { class: 'btn danger small', onclick: guard(async () => { if (await confirmDialog(`Archive ${p.name}? They come off the roster and can't sign up for classes. Their scores and history are kept for 5 years, and you can restore them any time.`, 'Archive')) { const r = await A.del('/admin/people/' + p.id); toast(r.deleted ? 'Removed (no history to keep)' : 'Archived. Kept for 5 years'); load(); } }) }, 'Archive')
            : h('button', { class: 'btn secondary small', onclick: guard(async () => { await A.patch('/admin/people/' + p.id, { active: true }); toast('Restored'); load(); }) }, 'Restore'))))))),
      h('p', { class: 'muted small' }, `${d.people.length} shown`));
  }
  const name = h('input', { placeholder: 'Full name', 'aria-label': 'New person name' }), nOrg = h('select', { 'aria-label': 'New person organization' }, h('option', { value: '' }, 'Independent'), orgs.map((o) => h('option', { value: o.id }, o.name)));
  area.append(h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, name), h('div', { style: 'width:14rem' }, nOrg), h('button', { class: 'btn', onclick: guard(async () => { await A.post('/admin/people', { name: name.value, org_id: nOrg.value || null }); toast('Added'); name.value = ''; load(); }) }, 'Add person'))),
    h('div', { class: 'row', style: 'margin:1rem 0 .6rem' }, h('div', { class: 'grow' }, h('input', { type: 'search', placeholder: 'Search people', 'aria-label': 'Search people', oninput: debounce((e) => { q = e.target.value; load(); }, 200) })),
      h('div', { style: 'width:14rem' }, h('select', { 'aria-label': 'Filter by organization', onchange: (e) => { org = e.target.value; load(); } }, h('option', { value: '' }, 'All organizations'), orgs.map((o) => h('option', { value: o.id }, o.name)))),
      h('label', { class: 'row', style: 'gap:.4rem;min-height:48px' }, h('input', { type: 'checkbox', 'aria-label': 'Only expired or expiring permits', onchange: (e) => { permits = e.target.checked; load(); } }), 'Permits expired / expiring')), list);
  await load();
}
function mergeDialog(p, all) {
  const sel = h('select', { 'aria-label': 'Merge into' }, all.filter((x) => x.id !== p.id).map((x) => h('option', { value: x.id }, `${x.name}${x.org_name ? ' (' + x.org_name + ')' : ''}`)));
  modal(`Merge “${p.name}” into…`, h('div', null, h('p', { class: 'muted' }, 'Use this for duplicates. All scores and goals move to the person you pick, and this entry is deleted.'), sel), { actions: (close) => [h('button', { class: 'btn secondary', onclick: close }, 'Cancel'), h('button', { class: 'btn', onclick: guard(async () => { await A.post(`/admin/people/${p.id}/merge`, { into: sel.value }); close(); toast('Merged'); reload(); }) }, 'Merge')] });
}
function linkDialog(p) {
  const e = h('input', { type: 'email', placeholder: 'their account email', 'aria-label': 'Account email' });
  modal(`Link ${p.name} to an account`, h('div', null, h('p', { class: 'muted' }, 'If this person already created an account, connect it to this roster entry.'), e), { actions: (close) => [h('button', { class: 'btn secondary', onclick: close }, 'Cancel'), h('button', { class: 'btn', onclick: guard(async () => { await A.post(`/admin/people/${p.id}/link-user`, { email: e.value }); close(); toast('Linked'); reload(); }) }, 'Link')] });
}

// ---------------------------------------------------------------- Churches
async function churches(area) {
  const orgs = (await A.get('/orgs')).orgs.sort((a, b) => Number(!!a.archived_at) - Number(!!b.archived_at));
  const name = h('input', { placeholder: 'Organization name (business, team, church…)', 'aria-label': 'New organization name' });
  area.append(h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, name), h('button', { class: 'btn', onclick: guard(async () => { await A.post('/admin/orgs', { name: name.value }); toast('Created'); reload(); }) }, 'Add organization'))),
    h('div', { class: 'card', style: 'padding:0;overflow:auto;margin-top:1rem' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Name', 'People', 'Join code', ''].map((t) => h('th', null, t)))),
      h('tbody', null, orgs.map((o) => h('tr', { style: o.archived_at ? 'opacity:.55' : '' }, h('td', null, h('a', { href: '#/church/' + o.id }, o.name), o.archived_at ? h('span', { class: 'badge', title: `Archived ${fmtDate(o.archived_at.slice(0, 10))}. Kept for 5 years.` }, 'archived') : ''), h('td', null, o.people), h('td', null, o.archived_at ? '' : h('strong', { style: 'letter-spacing:.1em' }, o.join_code)),
        h('td', { class: 'right' }, o.archived_at
          ? h('button', { class: 'btn secondary small', onclick: guard(async () => { await A.post(`/admin/orgs/${o.id}/restore`); toast('Restored'); reload(); }) }, 'Restore')
          : h('button', { class: 'btn danger small', onclick: guard(async () => { if (await confirmDialog(`Archive ${o.name}? Use this when an organization stops attending. Its people, scores and classes are kept for 5 years and you can restore it any time. Its join code stops working and it drops off the boards.`, 'Archive')) { const r = await A.del('/admin/orgs/' + o.id); toast(r.deleted ? 'Removed (nothing to keep)' : 'Archived. Kept for 5 years'); reload(); } }) }, 'Archive'))))))));
}

// ---------------------------------------------------------------- Users
async function users(area) {
  const [{ users }, { orgs }] = await Promise.all([A.get('/admin/users'), A.get('/orgs')]);
  const toggle = (u, field, label) => (field === 'is_admin' && u.id === state.me.id)
    ? h('input', { type: 'checkbox', checked: true, disabled: true, 'aria-label': `${u.name} ${label} (you)`, title: 'You can\u2019t remove your own admin role. Another program admin can.' })
    : h('input', { type: 'checkbox', checked: u[field], 'aria-label': `${u.name} ${label}`, onchange: async (e) => {
    try { await A.patch('/admin/users/' + u.id, { [field]: e.target.checked }); toast('Saved'); } catch (x) { e.target.checked = !e.target.checked; toast(x.message, true); }
  } });
  area.append(h('p', { class: 'muted' }, 'A person can be a participant, an organization admin for several organizations, an instructor and a program admin all at once. Instructors run their own training sessions. Range officers are added by the instructor, on the session\u2019s own page.'),
    h('div', { class: 'card', style: 'padding:0;overflow:auto' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Name', 'Email', 'Organization admin of', 'Instructor', 'Program admin', ''].map((t) => h('th', null, t)))),
      h('tbody', null, users.map((u) => {
        const sel = h('select', { 'aria-label': `Organization for ${u.name}`, style: 'min-height:44px;width:12rem' }, orgs.map((o) => h('option', { value: o.id }, o.name)));
        return h('tr', null, h('td', null, u.name), h('td', { class: 'muted' }, u.email), h('td', null, u.admin_of || ''),
          h('td', null, toggle(u, 'is_instructor', 'is an instructor')), h('td', null, toggle(u, 'is_admin', 'is a program admin')),
          h('td', { class: 'right nowrap' }, orgs.length > 0 && [sel, ' ', h('button', { class: 'btn secondary small', onclick: guard(async () => { await A.post(`/admin/users/${u.id}/org-admin`, { org_id: sel.value }); reload(); }) }, 'Make organization admin'), ' ', h('button', { class: 'btn secondary small', onclick: guard(async () => { await A.post(`/admin/users/${u.id}/org-admin`, { org_id: sel.value, remove: true }); reload(); }) }, 'Remove'), ' '],
            h('button', { class: 'btn secondary small', 'aria-label': `Reset link for ${u.name}`, onclick: guard(() => resetLink(u)) }, 'Reset link'), ' ',
            h('button', { class: 'btn danger small', 'aria-label': `Delete account ${u.name}`, onclick: guard(async () => { if (await confirmDialog(`Delete ${u.name}\u2019s login? Their training records stay.`)) { await A.del('/admin/users/' + u.id); toast('Account deleted'); reload(); } }) }, 'Delete')));
      })))));
}
async function resetLink(u) {
  const r = await A.post(`/admin/users/${u.id}/reset-link`);
  const url = location.origin + r.path;
  const box = h('input', { value: url, readonly: true, 'aria-label': 'Reset link', onfocus: (e) => e.target.select() });
  modal(`Reset link for ${u.name}`, h('div', null, h('p', null, 'Send this to them by text or email. It works once and expires in 24 hours.'), box), { actions: (close) => [
    h('button', { class: 'btn secondary', onclick: close }, 'Close'),
    h('button', { class: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Copied'); } catch { box.select(); toast('Select and copy the link', true); } } }, 'Copy link')] });
}

// ---------------------------------------------------------------- Courses
async function courses(area) {
  const { items } = await A.get('/admin/items');
  const num = (v, label) => h('input', { class: 'mini', inputmode: 'decimal', value: v ?? '', 'aria-label': label });
  const rows = items.map((it) => {
    const name = h('input', { value: it.name, 'aria-label': 'Name', style: 'min-width:8rem' }), detail = h('input', { value: it.detail, 'aria-label': 'Description', style: 'min-width:14rem' });
    const p1 = num(it.pass_value, `${it.name} qualified`), p2 = it.kind === 'pair' ? num(it.pass_value2, `${it.name} qualified A-zone`) : null;
    const f1 = num(it.perfect_value, `${it.name} perfect`), f2 = it.kind === 'pair' ? num(it.perfect_value2, `${it.name} perfect A-zone`) : null;
    const order = h('input', { class: 'mini', inputmode: 'numeric', value: it.sort_order, 'aria-label': 'Order' }), active = h('input', { type: 'checkbox', checked: !!it.active, 'aria-label': `${it.name} active` });
    const nv = (i) => (i ? i.value.trim() : undefined);
    return h('tr', null, h('td', null, name), h('td', null, detail), h('td', null, h('span', { class: 'badge' }, it.kind)),
      h('td', null, it.kind === 'check' ? '' : [p1, p2]), h('td', null, it.kind === 'check' ? '' : [f1, f2]), h('td', null, order), h('td', null, active),
      h('td', null, h('button', { class: 'btn small', onclick: guard(async () => { await A.patch('/admin/items/' + it.key, { name: name.value, detail: detail.value, sort_order: order.value, active: active.checked, pass_value: nv(p1) ?? null, pass_value2: p2 ? nv(p2) : undefined, perfect_value: nv(f1) ?? null, perfect_value2: f2 ? nv(f2) : undefined }); toast('Saved'); }) }, 'Save')));
  });
  const nName = h('input', { placeholder: 'New course name', 'aria-label': 'New course name' }), nKind = h('select', { 'aria-label': 'Kind' }, h('option', { value: 'time' }, 'Timed (lower is better)'), h('option', { value: 'pair' }, 'Score (on target / A-zone)'), h('option', { value: 'check' }, 'Done / not done'));
  area.append(h('p', { class: 'muted' }, 'Highlighting on the board: a time at or under “Qualified” turns green; at or under “Perfect” turns yellow. For score courses the first box is on target and the second is A-zone (leave blank to ignore). Leave blank for no automatic highlighting; a scorer can still mark individual runs as qualified.'),
    h('div', { class: 'card', style: 'padding:0;overflow:auto' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Name', 'Description', 'Type', 'Qualified at', 'Perfect at', 'Order', 'Active', ''].map((t) => h('th', null, t)))), h('tbody', null, rows))),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, nName), h('div', { style: 'width:18rem' }, nKind), h('button', { class: 'btn', onclick: guard(async () => { await A.post('/admin/items', { name: nName.value, kind: nKind.value }); reload(); }) }, 'Add course'))));
}

// ---------------------------------------------------------------- Import
async function importer(area) {
  const rosterTxt = h('textarea', { placeholder: 'name,organization,email,cwp_exp\nJane Doe,Acme Security,jane@example.com,7/15/2029', 'aria-label': 'Roster CSV' }), rosterOut = h('div');
  const file = (target) => h('input', { type: 'file', accept: '.csv,text/csv,text/plain', 'aria-label': 'Choose CSV file', onchange: async (e) => { const f = e.target.files[0]; if (f) target.value = await f.text(); } });
  const run = (commit) => guard(async () => {
    const r = await A.post('/admin/import/roster', { csv: rosterTxt.value, commit });
    const c = r.counts;
    clear(rosterOut).append(h('div', null, h('div', { class: 'notice' }, `${commit ? 'Imported' : 'Preview'}: ${c.create} new, ${c.update} updated, ${c.skip} skipped.`, c.newChurches.length ? ` New organizations: ${c.newChurches.join(', ')}.` : '', r.blocked && r.blocked.length ? ` ${r.blocked.length} blocked by plan limits.` : ''),
      r.badDates && r.badDates.length > 0 && h('div', { class: 'notice', role: 'alert' }, h('strong', null, `${r.badDates.length} CWP date${r.badDates.length > 1 ? 's' : ''} couldn't be read and will be left blank. `), 'Use 7/15/2029 or 2029-07-15, then preview again.',
        h('ul', { style: 'margin:.4rem 0 0' }, r.badDates.slice(0, 20).map((b) => h('li', null, `Line ${b.line}, ${b.name}: "${b.value}"`)))),
      !commit && h('button', { class: 'btn', onclick: run(true) }, `Import ${c.create + c.update} people`)));
  });

  const resTxt = h('textarea', { placeholder: 'name,course,raw_time,procedurals,points_down\nJane Doe,A2,41.3,0,1', 'aria-label': 'Results CSV', oninput: () => { pscData = null; mapping = {}; timerPick = {}; } }), resOut = h('div');
  let pscData = null, mapping = {}, timerPick = {};
  const resFile = h('input', { type: 'file', accept: '.csv,.txt,text/csv,text/plain', 'aria-label': 'Choose results or timer file', onchange: guard(async (e) => {
    const f = e.target.files[0]; if (!f) return;
    resTxt.value = await f.text(); pscData = null; mapping = {}; timerPick = {}; await previewResults(false);
  }) });
  const pscFile = h('input', { type: 'file', accept: '.psc,.zip', 'aria-label': 'Choose PractiScore .psc file', onchange: guard(async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const buf = new Uint8Array(await f.arrayBuffer()); let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    pscData = btoa(bin); mapping = {}; resTxt.value = ''; await previewResults(false);
  }) });
  async function previewResults(commit) {
    const body = pscData ? { data: pscData, mapping, commit } : { csv: resTxt.value, mapping, ...timerPick, commit };
    const r = await A.post('/admin/import/results', body);
    clear(resOut);
    resOut.append(h('p', { class: 'small' }, h('span', { class: 'badge' }, r.formatLabel || 'Results')));
    if (r.timer) {
      // A shot timer records times only: pick who shot these strings and which course they were.
      const { people } = await A.get('/admin/people');
      const who = h('select', { 'aria-label': 'Who shot these strings', style: 'min-height:44px', onchange: guard(async (e) => { timerPick.person_id = e.target.value || undefined; await previewResults(false); }) },
        h('option', { value: '' }, 'Choose a person'), people.map((x) => h('option', { value: x.id, selected: String(x.id) === String(timerPick.person_id) }, x.name)));
      const course = h('select', { 'aria-label': 'Which course', style: 'min-height:44px', onchange: guard(async (e) => { timerPick.item_key = e.target.value || undefined; await previewResults(false); }) },
        h('option', { value: '' }, 'Choose a course'), r.items.map((i) => h('option', { value: i.key, selected: i.key === timerPick.item_key }, i.name)));
      resOut.append(h('p', { class: 'muted small' }, `${r.timer.strings} string${r.timer.strings === 1 ? '' : 's'} found. Each one becomes a run; its time is the last shot. Timers don’t record who shot or which course, so pick them here.`),
        h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', null, 'Shooter'), who), h('label', { class: 'field' }, h('span', null, 'Course'), course)));
    }
    if (r.stages) {
      resOut.append(h('h3', null, r.matchName), h('p', { class: 'muted small' }, 'Match each PractiScore stage to a course. Stages set to “Ignore” are skipped.'),
        h('div', { class: 'card', style: 'padding:0' }, h('table', { class: 'plain' }, h('tbody', null, r.stages.map((s) => h('tr', null, h('td', null, s.name),
          h('td', null, h('select', { 'aria-label': `Course for stage ${s.name}`, style: 'min-height:44px', onchange: guard(async (e) => { mapping[s.uuid] = e.target.value || null; await previewResults(false); }) }, h('option', { value: '' }, 'Ignore'), r.items.map((i) => h('option', { value: i.key, selected: i.key === s.item_key }, i.name))))))))));
    }
    const c = r.counts;
    resOut.append(h('div', null, h('div', { class: 'notice' }, `${commit ? 'Imported' : 'Preview'}: ${c.new} new, ${c.duplicate} already imported, ${c.unmatched} not matched to anyone on the roster.`),
      r.skipped.length > 0 && h('p', { class: 'muted small' }, 'Skipped rows: ' + r.skipped.map((s) => `${s.name} (${s.reason})`).join('; ')),
      r.rows.length > 0 && h('div', { class: 'card', style: 'padding:0;overflow:auto;max-height:340px' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Name', 'Course', 'Raw', 'Proc', 'Final', 'Status'].map((t) => h('th', null, t)))),
        h('tbody', null, r.rows.map((x) => h('tr', null, h('td', null, x.name), h('td', null, (r.items.find((i) => i.key === x.item_key) || {}).name), h('td', { class: 'r' }, fmtTime(x.raw)), h('td', { class: 'r' }, x.procedurals), h('td', { class: 'r' }, h('strong', null, fmtTime(x.final))),
          h('td', null, x.status === 'new' ? h('span', { class: 'badge ok' }, 'new') : x.status === 'duplicate' ? h('span', { class: 'badge' }, 'already imported') : h('span', { class: 'badge warn' }, x.reason))))))),
      !commit && c.new > 0 && h('button', { class: 'btn', style: 'margin-top:.7rem', onclick: guard(() => previewResults(true).then(() => toast('Imported'))) }, `Import ${c.new} results`)));
  }

  area.append(
    h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, '1. Roster (CSV)'), h('p', { class: 'muted' }, 'Columns: name, organization, email, cwp_exp (any order; extra columns ignored). Existing people are matched by email or name and updated; new organizations are created automatically. Always shows a preview first.'),
      h('div', { class: 'notice', style: 'margin-bottom:.8rem' },
        h('a', { class: 'btn secondary small', href: '/roster-template.csv', download: 'roster-template.csv' }, 'Download template CSV'),
        h('ul', { class: 'small', style: 'margin:.6rem 0 0' },
          h('li', null, h('strong', null, 'name'), ' is required. ', h('strong', null, 'organization'), ', ', h('strong', null, 'email'), ' and ', h('strong', null, 'cwp_exp'), ' can be left blank (no organization means Independent).'),
          h('li', null, h('strong', null, 'cwp_exp'), ' is the SC CWP expiration date as month/day/year, like 7/15/2029 (2029-07-15 also works).'),
          h('li', null, 'Spell each organization exactly as it already appears in the app, or a new organization is created.'),
          h('li', null, 'Replace the two sample rows with your people, keep the header line, and save as CSV.'))),
      file(rosterTxt), rosterTxt,
      h('div', { class: 'row', style: 'margin-top:.6rem' }, h('button', { class: 'btn secondary', onclick: run(false) }, 'Preview')), rosterOut),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h2', { style: 'margin-top:0' }, '2. Results from PractiScore or CSV'),
      h('p', { class: 'muted' }, 'In PractiScore, export the match as a .psc file and upload it here. Stage times are summed and procedurals counted; the final score uses your Settings. People are matched to the roster by email, then name. Importing the same file twice never duplicates.'),
      h('label', { class: 'field' }, h('span', null, 'PractiScore match file (.psc)'), pscFile),
      h('p', { class: 'muted small' }, '— or upload / paste one of these; the kind of file is recognised automatically —'),
      h('ul', { class: 'small', style: 'margin:.2rem 0 .6rem' },
        h('li', null, 'PractiScore results export (.txt, the file PractiScore makes for USPSA.org)'),
        h('li', null, 'Shot-timer exports: Simple Shot Timer, or any timer app’s CSV with a time column. You pick the shooter and course.'),
        h('li', null, 'Our results CSV (columns: name, course, raw_time, procedurals, points_down)')),
      h('label', { class: 'field' }, h('span', null, 'Results or timer file'), resFile), resTxt,
      h('div', { class: 'notice', style: 'margin-top:.6rem' }, h('a', { class: 'btn secondary small', href: '/results-template.csv', download: 'results-template.csv' }, 'Download results template CSV')),
      h('div', { class: 'row', style: 'margin-top:.6rem' }, h('button', { class: 'btn secondary', onclick: guard(() => { pscData = null; return previewResults(false); }) }, 'Preview')), resOut),
    scanCard((csv) => { pscData = null; resTxt.value = csv; resTxt.scrollIntoView({ block: 'center' }); toast('Combined sheets copied into the results box. Press Preview CSV.'); }));
}

// ---------------------------------------------------------------- Paper sheet photo -> spreadsheet
// Backup for a night when the app can't be used: photograph the clipboard sheet, check what was read,
// download it as a spreadsheet, combine the sheets, then import through "Results from CSV" above.
const SCAN_KEY = 'cst_scan_sheets_v1';
const SCAN_COLS = ['name', 'church', 'course', 'raw_time', 'procedurals', 'points_down', 'date', 'check'];
const csvCellJs = (v) => { const t = v == null ? '' : String(v); return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const toCsv = (rows) => [SCAN_COLS.join(','), ...rows.map((r) => SCAN_COLS.map((k) => csvCellJs(r[k])).join(','))].join('\r\n') + '\r\n';
function downloadText(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: name });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}
/** Shrink a phone photo to at most 2000px on the long side, as JPEG, so it uploads quickly. */
async function photoForUpload(file) {
  if (!/^image\//.test(file.type)) throw new Error('Choose a photo (JPEG, PNG or HEIC from the phone camera)');
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { image: c.toDataURL('image/jpeg', 0.85).split(',')[1], media_type: 'image/jpeg' };
}
function scanCard(useCombined) {
  const loadSheets = () => { try { return JSON.parse(localStorage.getItem(SCAN_KEY) || '[]'); } catch { return []; } };
  const saveSheets = (x) => localStorage.setItem(SCAN_KEY, JSON.stringify(x));
  const out = h('div'), combined = h('div');
  const status = h('p', { class: 'muted small', role: 'status' });
  function drawCombined() {
    const sheets = loadSheets(); clear(combined);
    if (!sheets.length) return;
    const all = sheets.flatMap((x) => x.rows);
    combined.append(h('div', { class: 'notice', style: 'margin-top:1rem' },
      h('strong', null, `${sheets.length} sheet${sheets.length > 1 ? 's' : ''} kept, ${all.length} runs: `), sheets.map((x) => x.label).join(', '),
      h('div', { class: 'row', style: 'margin-top:.6rem' },
        h('button', { class: 'btn secondary small', onclick: () => downloadText('combined-sheets.csv', toCsv(all)) }, 'Download combined CSV'),
        h('button', { class: 'btn small', onclick: () => useCombined(toCsv(all)) }, 'Put combined runs in the results box'),
        h('button', { class: 'btn danger small', onclick: guard(async () => { if (await confirmDialog('Clear the kept sheets from this browser? Downloaded files are not affected.', 'Clear')) { saveSheets([]); drawCombined(); } }) }, 'Clear kept sheets'))));
  }
  function drawSheet(res, label) {
    const rows = res.rows.map((r) => ({ ...r, date: res.evening_date, check: [...r.unsure.map((u) => 'unsure ' + u.replace('_', ' ')), ...(r.on_roster ? [] : ['not on roster']), r.note].filter(Boolean).join('; ') }));
    const cell = (r, k, cls) => h('td', { class: (cls || '') + (r.unsure.includes(k) ? ' unsure' : ''), title: r.unsure.includes(k) ? 'Could not read this clearly. Check it against the sheet.' : '' },
      h('input', { value: r[k] ?? '', 'aria-label': `${k.replace('_', ' ')} for ${r.name || 'row'}`, class: k === 'name' || k === 'church' || k === 'course' ? '' : 'mini', oninput: (e) => { r[k] = e.target.value; } }));
    const date = h('input', { type: 'date', value: res.evening_date || '', 'aria-label': 'Date of the sheet', oninput: (e) => { rows.forEach((r) => { r.date = e.target.value; }); } });
    clear(out).append(
      h('h3', null, label),
      res.notes ? h('p', { class: 'muted' }, res.notes) : '',
      h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', null, 'Evening of'), date)),
      h('p', { class: 'small' }, h('span', { class: 'unsure-key' }, 'Yellow'), ' cells were hard to read. ', h('span', { class: 'badge warn' }, 'not on roster'), ' means the name didn\u2019t match anyone; fix the spelling or add them first. Edit anything below before downloading.'),
      h('div', { class: 'card', style: 'padding:0;overflow:auto;max-height:420px' }, h('table', { class: 'plain scan-table' },
        h('thead', null, h('tr', null, ['Name', 'Organization', 'Course', 'Raw', 'Proc', 'Pts down', ''].map((t) => h('th', null, t)))),
        h('tbody', null, ...rows.map((r) => h('tr', null, cell(r, 'name'), cell(r, 'church'), cell(r, 'course'), cell(r, 'raw_time', 'r'), cell(r, 'procedurals', 'r'), cell(r, 'points_down', 'r'),
          h('td', null, r.on_roster ? '' : h('span', { class: 'badge warn' }, 'not on roster'), r.note ? h('div', { class: 'muted small' }, r.note) : '')))))),
      h('div', { class: 'row', style: 'margin-top:.7rem' },
        h('button', { class: 'btn secondary', onclick: () => downloadText(`sheet-${rows[0]?.date || 'undated'}.csv`, toCsv(rows)) }, 'Download this sheet (CSV)'),
        h('button', { class: 'btn', onclick: () => { const all = loadSheets(); all.push({ label, rows }); saveSheets(all); toast('Kept. Add the next sheet, or download the combined CSV.'); clear(out); drawCombined(); } }, 'Keep for the combined CSV')));
  }
  const pick = h('input', { type: 'file', accept: 'image/*', capture: 'environment', 'aria-label': 'Photo of a paper score sheet', onchange: guard(async (e) => {
    const f = e.target.files[0]; if (!f) return;
    status.textContent = 'Reading the sheet\u2026 this can take a minute.'; clear(out);
    try {
      const body = await photoForUpload(f);
      const res = await A.post('/admin/import/scan', body);
      status.textContent = res.rows.length ? `Read ${res.rows.length} run${res.rows.length > 1 ? 's' : ''}.` : 'No runs could be read from that photo.';
      drawSheet(res, f.name || 'Sheet');
    } catch (err) { status.textContent = ''; throw err; } finally { e.target.value = ''; }
  }) });
  drawCombined();
  return h('div', { class: 'card', style: 'margin-top:1rem' }, h('h2', { style: 'margin-top:0' }, '3. Paper score sheet (photo)'),
    h('p', { class: 'muted' }, 'For a night the app couldn\u2019t be used. Take a clear, flat photo of one evening\u2019s sheet. It is read into a spreadsheet for you to check; nothing is imported. Keep each sheet, download the combined CSV, then import it under \u201cResults from PractiScore or CSV\u201d above.'),
    h('label', { class: 'field' }, h('span', null, 'Photo of the sheet'), pick), status, out, combined);
}

// ---------------------------------------------------------------- Settings
async function settings(area) {
  const { settings: s } = await A.get('/admin/settings');
  const prog = h('input', { value: s.program_name, 'aria-label': 'Program name' }), proc = h('input', { value: s.procedural_seconds, inputmode: 'decimal', class: 'num', 'aria-label': 'Seconds per procedural' }), pd = h('input', { value: s.points_down_seconds, inputmode: 'decimal', class: 'num', 'aria-label': 'Seconds per point down' });
  let vis = s.board_visibility;
  const opts = [['private', 'Private', 'Participants see only their own scores; organization admins see their organization; admins see everyone.'], ['members', 'Signed-in members', 'Any signed-in participant can see the full team board (permit dates stay hidden).'], ['public', 'Public', 'Anyone with the link can see the team board without signing in.']];
  const radios = opts.map(([v, label, desc]) => h('label', { style: 'display:flex;gap:.7rem;align-items:flex-start;margin-bottom:.8rem;min-height:48px' }, h('input', { type: 'radio', name: 'vis', value: v, checked: vis === v, onchange: () => { vis = v; } }), h('span', null, h('strong', null, label), h('div', { class: 'muted small' }, desc))));
  area.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Who sees which scores follows the training sessions: everyone sees the people in their own sessions.'),
    h('h3', { style: 'margin-top:1rem' }, 'Program name'), prog,
    h('h3', { style: 'margin-top:1rem' }, 'Scoring'), h('p', { class: 'muted' }, 'Final score = raw time + (seconds per procedural × procedurals) + (seconds per point down × points down). Changing this only affects new entries.'),
    h('div', { class: 'row' }, h('label', null, h('span', { class: 'small' }, 'Seconds per procedural '), proc), h('label', null, h('span', { class: 'small' }, 'Seconds per point down '), pd)),
    h('div', { style: 'margin-top:1rem' }, h('button', { class: 'btn', onclick: guard(async () => { await A.put('/admin/settings', { program_name: prog.value, procedural_seconds: proc.value, points_down_seconds: pd.value }); toast('Settings saved'); }) }, 'Save settings'))));
}

// ---------------------------------------------------------------- Billing
async function billing(area) {
  const { plans, orgs } = await A.get('/admin/billing');
  area.append(h('div', { class: 'notice' }, 'Nothing is charged yet. This page controls the plan, status and seat limit the app already enforces, so billing (per organization, per person, or both) can be switched on later without reworking anything.'),
    h('div', { class: 'card', style: 'padding:0;overflow:auto' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Organization', 'People', 'Plan', 'Status', 'Seat limit override', ''].map((t) => h('th', null, t)))),
      h('tbody', null, orgs.map((o) => {
        const plan = h('select', { 'aria-label': `Plan for ${o.name}`, style: 'min-height:44px' }, Object.entries(plans).map(([k, p]) => h('option', { value: k, selected: k === o.plan }, `${p.label}${p.seatLimit ? ' (' + p.seatLimit + ')' : ''}`)));
        const status = h('select', { 'aria-label': `Status for ${o.name}`, style: 'min-height:44px' }, ['trialing', 'active', 'past_due', 'canceled'].map((s) => h('option', { value: s, selected: s === o.status }, s)));
        const lim = h('input', { class: 'mini', inputmode: 'numeric', value: o.seat_limit ?? '', placeholder: o.effective_limit ?? '∞', 'aria-label': `Seat limit for ${o.name}` });
        return h('tr', null, h('td', null, o.name), h('td', null, o.people), h('td', null, plan), h('td', null, status), h('td', null, lim), h('td', null, h('button', { class: 'btn small', onclick: guard(async () => { await A.put(`/admin/billing/org/${o.id}`, { plan: plan.value, status: status.value, seat_limit: lim.value.trim() || null }); toast('Saved'); }) }, 'Save')));
      })))));
}

// ---------------------------------------------------------------- Activity
async function activity(area) {
  const [{ log }, { feedback }] = await Promise.all([A.get('/admin/audit'), A.get('/admin/feedback')]);
  area.append(h('h2', { style: 'margin-top:0' }, `Feedback (${feedback.length})`), h('div', { class: 'card' }, feedback.length ? feedback.map((f) => h('div', { style: 'border-bottom:1px solid var(--line);padding:.5rem 0' }, h('div', null, f.message), h('div', { class: 'muted small' }, `${f.email || 'unknown'} · ${f.page || ''} · ${f.at}`))) : h('p', { class: 'muted' }, 'No feedback yet.')),
    h('h2', null, 'Recent changes'), h('div', { class: 'card', style: 'padding:0;overflow:auto' }, h('table', { class: 'plain' }, h('tbody', null, log.map((l) => h('tr', null, h('td', { class: 'nowrap muted' }, l.at), h('td', null, l.email || ''), h('td', null, l.action), h('td', { class: 'muted' }, l.detail || '')))))));
}
