import { h, clear, toast, modal, confirmDialog, fmtDate } from '../util.js';
import * as A from '../api.js';
import { state, render, refreshMe } from '../main.js';

/** Shrink a picked image to fit 320x320 and re-encode it (WebP, or PNG if the browser can't), keeping transparency. */
async function shrinkImage(file) {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) throw new Error('Choose a PNG, JPEG or WebP picture');
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 320 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  let blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.9));
  if (!blob || blob.type !== 'image/webp') blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (blob.size > 100 * 1024) throw new Error('That picture is too detailed to use as a logo. Try a simpler image.');
  const bytes = new Uint8Array(await blob.arrayBuffer()); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function logoCard(org, d) {
  const preview = h('div', { class: 'row', style: 'align-items:center' });
  const draw = (url) => {
    clear(preview).append(url ? h('img', { class: 'logo-preview', src: url, alt: `${org.name} logo` }) : h('span', { class: 'muted' }, 'No logo yet.'));
    if (url) preview.append(h('button', { class: 'btn danger small', onclick: async () => {
      if (!(await confirmDialog('Remove the logo? The app goes back to its standard look for your church.', 'Remove'))) return;
      try { await A.del(`/orgs/${org.id}/logo`); await refreshMe(); toast('Logo removed'); render(); } catch (e) { toast(e.message, true); }
    } }, 'Remove'));
  };
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': 'Choose a logo picture', onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const data = await shrinkImage(f); await A.put(`/orgs/${org.id}/logo`, { data }); await refreshMe(); toast('Logo saved'); render(); }
    catch (err) { toast(err.message, true); e.target.value = ''; }
  } });
  draw(d.org.logo_url);
  return h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', null, 'Logo (optional)'),
    h('p', { class: 'muted' }, 'Shows at the top of every page for your church leaders and shooters. A PNG with a transparent background looks best; it is resized automatically.'),
    preview, h('label', { class: 'field', style: 'margin-top:.7rem' }, h('span', null, d.org.logo_url ? 'Replace logo' : 'Upload a logo'), input));
}
import { boardTable, legend, seasonPicker } from './board.js';
import { fmtClock, fmtDay, DAYS } from '../util.js';

export async function churchPage(el, params) {
  const orgs = (await A.get('/orgs')).orgs;
  if (!orgs.length) { el.append(h('div', { class: 'card' }, h('h1', null, 'No church yet'), h('p', null, 'You are not an admin of any church or business. Ask the program admin to add you.'))); return; }
  const id = Number(params[0]) || orgs[0].id;
  const tab = params[1] || 'scores';
  const org = orgs.find((o) => o.id === id) || orgs[0];

  const picker = orgs.length > 1 && h('select', { 'aria-label': 'Choose church', style: 'width:auto', onchange: (e) => { location.hash = `#/church/${e.target.value}`; } }, orgs.map((o) => h('option', { value: o.id, selected: o.id === org.id }, o.name)));
  el.append(h('div', { class: 'row', style: 'margin-bottom:.4rem' }, h('h1', { style: 'margin:0' }, org.name), picker, h('span', { class: 'badge' }, `${org.people} people`)),
    h('div', { class: 'subtabs noprint' }, [['scores', 'Scoreboard & goals'], ['roster', 'Roster'], ['classes', 'Classes'], ['settings', 'Church settings']].map(([k, label]) => h('a', { href: `#/church/${org.id}/${k}`, 'aria-current': tab === k ? 'page' : null }, label))));
  const area = h('div'); el.append(area);
  if (tab === 'roster') await roster(area, org);
  else if (tab === 'classes') await classesTab(area, org);
  else if (tab === 'settings') await settings(area, org);
  else await scores(area, org);
}

async function scores(area, org) {
  let sort = 'a2', dir = 'asc', season = '';
  const wrap = h('div'), seasonSlot = h('div');
  async function load() {
    const data = await A.get(`/board?org=${org.id}&sort=${sort}&dir=${dir}${season ? '&season=' + season : ''}`);
    seasonSlot.replaceChildren(seasonPicker(data, (v) => { season = v; load(); }));
    clear(wrap).append(boardTable(data, { sort, dir, orgId: org.id, orgGoalsEditable: true, nameLink: (r) => '#/person/' + r.id, onChange: load, onSort: (k) => { if (sort === k) dir = dir === 'asc' ? 'desc' : 'asc'; else { sort = k; dir = 'asc'; } load(); } }));
  }
  await load();
  area.append(h('div', { class: 'row noprint', style: 'margin-bottom:.5rem' }, seasonSlot), h('p', { class: 'muted' }, 'Set a church-wide goal in the yellow row (e.g. everyone under 50 seconds on A2). Each person also sees it on their own page. Tap a name for their detail.'), wrap,
    h('div', { style: 'margin-top:.6rem' }, legend()), h('div', { class: 'row noprint', style: 'margin-top:.8rem' }, h('a', { class: 'btn secondary', href: `/api/board.csv?org=${org.id}`, download: 'church-scores.csv' }, 'Export CSV'), h('button', { class: 'btn secondary', onclick: () => window.print() }, 'Print')));
}

async function roster(area, org) {
  const d = await A.get('/orgs/' + org.id);
  const name = h('input', { placeholder: 'Full name', 'aria-label': 'Full name' }), email = h('input', { type: 'email', placeholder: 'Email (optional)', 'aria-label': 'Email' }), cwp = h('input', { placeholder: 'SC CWP exp (optional)', 'aria-label': 'SC CWP expiration' });
  const err = h('div', { class: 'error', role: 'alert' });
  area.append(h('div', { class: 'card' }, h('h3', null, 'Add a person'),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, name), h('div', { class: 'grow' }, email), h('div', { class: 'grow' }, cwp),
      h('button', { class: 'btn', onclick: async () => { err.textContent = ''; try { const r = await A.post(`/orgs/${org.id}/people`, { name: name.value, email: email.value, cwp_exp: cwp.value }); toast(`Added. Their personal code is ${r.claim_code}`); render(); } catch (e) { err.textContent = e.message; } } }, 'Add')), err,
    h('p', { class: 'muted small' }, 'People you add can claim their profile by creating an account and entering the personal code shown next to their name below.')),
    h('h2', null, `Roster (${d.roster.length})`),
    h('div', { class: 'card', style: 'padding:0;overflow:auto' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Name', 'Email', 'SC CWP exp', 'Account', ''].map((t) => h('th', null, t)))),
      h('tbody', null, d.roster.map((p) => h('tr', null,
        h('td', null, h('a', { href: '#/person/' + p.id }, p.name)), h('td', { class: 'muted' }, p.email || ''), h('td', null, fmtDate(p.cwp_exp), ' ', p.cwp_status === 'expired' ? h('span', { class: 'badge warn' }, 'expired') : p.cwp_status === 'expiring' ? h('span', { class: 'badge warn' }, 'expires soon') : ''),
        h('td', null, p.has_account ? h('span', { class: 'badge ok' }, 'Signed up') : h('span', null, 'Code: ', h('strong', null, p.claim_code))),
        h('td', { class: 'right' }, h('button', { class: 'btn danger small', 'aria-label': `Remove ${p.name}`, onclick: async () => { if (await confirmDialog(`Remove ${p.name} from ${org.name}? Their scores are kept.`, 'Remove')) { await A.del(`/orgs/${org.id}/people/${p.id}`); render(); } } }, 'Remove'))))))));
}

async function settings(area, org) {
  const d = await A.get('/orgs/' + org.id);
  const codeEl = h('strong', { style: 'font-size:1.6rem;letter-spacing:.15em' }, d.org.join_code);
  const instrEl = h('strong', { style: 'font-size:1.6rem;letter-spacing:.15em' }, d.org.instructor_code || '');
  const adminEmail = h('input', { type: 'email', placeholder: 'Email of an existing account', 'aria-label': 'Admin email' });
  const err = h('div', { class: 'error', role: 'alert' });
  const nameIn = h('input', { value: org.name, 'aria-label': 'Church name' });
  const b = d.org.billing;
  area.append(
    h('div', { class: 'card' }, h('h3', null, 'Join code'), h('p', { class: 'muted' }, 'Share this with your members. When they create an account and enter it, they land on your roster.'), h('div', { class: 'row' }, codeEl,
      h('button', { class: 'btn secondary', onclick: async () => { if (await confirmDialog('Make a new code? The old one stops working.', 'New code')) { const r = await A.post(`/orgs/${org.id}/rotate-code`); codeEl.textContent = r.join_code; toast('New code created'); } } }, 'New code'))),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', null, 'Instructor code'), h('p', { class: 'muted' }, 'Give this only to your instructors (range officers). When they create an account as an instructor and enter it, they can check people in and score runs on Range Entry. Keep it private, and make a new one if it gets out.'), h('div', { class: 'row' }, instrEl,
      h('button', { class: 'btn secondary', 'aria-label': 'New instructor code', onclick: async () => { if (await confirmDialog('Make a new instructor code? The old one stops working. Instructors who already signed up keep their access.', 'New code')) { const r = await A.post(`/orgs/${org.id}/rotate-instructor-code`); instrEl.textContent = r.instructor_code; toast('New instructor code created'); } } }, 'New code'))),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', null, 'Church name'), h('div', { class: 'row' }, h('div', { class: 'grow' }, nameIn), h('button', { class: 'btn', onclick: async () => { try { await A.patch('/orgs/' + org.id, { name: nameIn.value }); toast('Saved'); render(); } catch (e) { toast(e.message, true); } } }, 'Save'))),
    logoCard(org, d),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', null, 'Church admins'),
      h('table', { class: 'plain' }, h('tbody', null, d.admins.map((a) => h('tr', null, h('td', null, a.name), h('td', { class: 'muted' }, a.email), h('td', { class: 'right' }, h('button', { class: 'btn danger small', onclick: async () => { try { if (await confirmDialog(`Remove ${a.name} as an admin?`, 'Remove')) { await A.del(`/orgs/${org.id}/admins/${a.id}`); render(); } } catch (e) { toast(e.message, true); } } }, 'Remove')))))),
      h('div', { class: 'row', style: 'margin-top:.7rem' }, h('div', { class: 'grow' }, adminEmail), h('button', { class: 'btn', onclick: async () => { err.textContent = ''; try { await A.post(`/orgs/${org.id}/admins`, { email: adminEmail.value }); render(); } catch (e) { err.textContent = e.message; } } }, 'Add admin')), err),
    await planCard(org, d));
}

const TIER_NAMES = { starter: 'Starter (up to 25)', team: 'Team (up to 100)', program: 'Program (unlimited)' };
/** Plan and billing. Checkout and "Manage billing" go to Stripe's own hosted pages. */
async function planCard(org, d) {
  const b = d.org.billing;
  let cfg = { enabled: false, tiers: [] };
  try { cfg = await A.get('/billing/config'); } catch { /* offline: just show the plan */ }
  const go = (path, body) => async (e) => {
    e.currentTarget.disabled = true;
    try { const r = await A.post(path, body); location.href = r.url; } catch (err) { toast(err.message, true); e.currentTarget.disabled = false; }
  };
  return h('div', { class: 'card', style: 'margin-top:1rem' },
    h('h3', null, 'Plan', cfg.test_mode ? h('span', { class: 'badge warn', style: 'margin-left:.5rem' }, 'Stripe test mode') : ''),
    h('p', null, `${b.plan_label} · ${b.status}`, ' · ', `${d.org.people}${b.seat_limit ? ' of ' + b.seat_limit : ''} people`, b.renews ? ` · renews ${fmtDate(b.renews.slice(0, 10))}` : ''),
    cfg.enabled
      ? h('div', null,
        h('div', { class: 'row' }, ...cfg.tiers.map((t) => h('button', { class: 'btn secondary', onclick: go(`/orgs/${org.id}/billing/checkout`, { tier: t }) }, 'Choose ' + (TIER_NAMES[t] || t))),
          ...(b.has_billing_account ? [h('button', { class: 'btn', onclick: go(`/orgs/${org.id}/billing/portal`) }, 'Manage billing')] : [])),
        h('p', { class: 'muted small' }, 'Payment is handled on Stripe’s secure page. We never see card numbers.'))
      : h('p', { class: 'muted small' }, 'Billing isn’t switched on yet. Everything is free for now.'));
}

// ---------------------------------------------------------------- Classes (schedule)
async function classesTab(area, org) {
  const { classes } = await A.get(`/orgs/${org.id}/classes`);
  const title = h('input', { placeholder: 'e.g. Tuesday night practice', 'aria-label': 'Class name' });
  const when = h('select', { 'aria-label': 'Repeats' }, h('option', { value: 'weekly' }, 'Every week'), h('option', { value: 'once' }, 'One date'));
  const weekday = h('select', { 'aria-label': 'Day of the week' }, DAYS.map((d, i) => h('option', { value: i, selected: i === 2 }, d)));
  const date = h('input', { type: 'date', 'aria-label': 'Date', hidden: true });
  const start = h('input', { type: 'time', value: '18:00', 'aria-label': 'Starts' }), end = h('input', { type: 'time', value: '20:00', 'aria-label': 'Ends' });
  when.addEventListener('change', () => { weekday.hidden = when.value !== 'weekly'; date.hidden = when.value === 'weekly'; });
  const err = h('div', { class: 'error', role: 'alert' });
  const add = async () => {
    err.textContent = '';
    try {
      await A.post(`/orgs/${org.id}/classes`, { title: title.value, start_time: start.value, end_time: end.value, ...(when.value === 'weekly' ? { weekday: Number(weekday.value) } : { on_date: date.value }) });
      toast('Class added'); render();
    } catch (e) { err.textContent = e.message; }
  };
  area.append(
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Add a class'),
      h('p', { class: 'muted' }, 'Your shooters see it on My Scores. On class day they can tap “I’m coming”, and from 15 minutes before the start they can check in. The range officer sees the list on Range Entry.'),
      h('label', { class: 'field' }, h('span', null, 'Name'), title),
      h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', null, 'Repeats'), when), h('label', { class: 'field' }, h('span', null, 'Day'), weekday, date),
        h('label', { class: 'field' }, h('span', null, 'Starts'), start), h('label', { class: 'field' }, h('span', null, 'Ends'), end)),
      err, h('button', { class: 'btn', onclick: add }, 'Add class')),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', { style: 'margin-top:0' }, 'Scheduled classes'),
      classes.length ? h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Class', 'When', 'Next', 'Coming', 'Checked in', ''].map((t) => h('th', null, t)))),
        h('tbody', null, classes.map((c) => h('tr', null, h('td', null, h('strong', null, c.title)),
          h('td', null, `${c.weekday != null ? 'Every ' + DAYS[c.weekday] : fmtDay(c.on_date)}, ${fmtClock(c.start_time)} to ${fmtClock(c.end_time)}`),
          h('td', null, c.next_date ? fmtDay(c.next_date) : ''), h('td', null, String(c.coming)), h('td', null, String(c.checked_in)),
          h('td', { class: 'right' }, h('button', { class: 'btn danger small', onclick: async () => {
            if (await confirmDialog(`Remove “${c.title}”? Shooters stop seeing it. Past attendance is kept.`, 'Remove')) { await A.del(`/orgs/${org.id}/classes/${c.id}`); toast('Removed'); render(); }
          } }, 'Remove')))))) : h('p', { class: 'muted' }, 'No classes yet.')));
}
