import { h, clear, toast, nPeople, modal, confirmDialog, fmtDate } from '../util.js';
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
      if (!(await confirmDialog('Remove the logo? The app goes back to its standard look for your organization.', 'Remove'))) return;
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
    h('p', { class: 'muted' }, 'Shows at the top of every page for your organization leaders and shooters. A PNG with a transparent background looks best; it is resized automatically.'),
    preview, h('label', { class: 'field', style: 'margin-top:.7rem' }, h('span', null, d.org.logo_url ? 'Replace logo' : 'Upload a logo'), input));
}
import { boardTable, legend, sessionPicker } from './board.js';
import { fmtClock, fmtDay, DAYS } from '../util.js';
import { invitesCard } from './sessions.js';

export async function churchPage(el, params) {
  const orgs = (await A.get('/orgs')).orgs;
  if (!orgs.length) { el.append(h('div', { class: 'card' }, h('h1', null, 'No organization yet'), h('p', null, 'You are not an admin of any organization. Ask the program admin to add you.'))); return; }
  const id = Number(params[0]) || orgs[0].id;
  const tab = params[1] || 'scores';
  const org = orgs.find((o) => o.id === id) || orgs[0];

  const picker = orgs.length > 1 && h('select', { 'aria-label': 'Choose organization', style: 'width:auto', onchange: (e) => { location.hash = `#/church/${e.target.value}`; } }, orgs.map((o) => h('option', { value: o.id, selected: o.id === org.id }, o.name)));
  el.append(h('div', { class: 'row', style: 'margin-bottom:.4rem' }, h('h1', { style: 'margin:0' }, org.name), picker, h('span', { class: 'badge' }, nPeople(org.people))),
    h('div', { class: 'subtabs noprint' }, [['scores', 'Scoreboard & goals'], ['roster', 'Roster'], ['sessions', 'Sessions & classes'], ['settings', 'Organization settings']].map(([k, label]) => h('a', { href: `#/church/${org.id}/${k}`, 'aria-current': tab === k ? 'page' : null }, label))));
  const inv = await invitesCard(org.id); if (inv) el.append(inv);
  const area = h('div'); el.append(area);
  if (tab === 'roster') await roster(area, org);
  else if (tab === 'sessions' || tab === 'classes') await sessionsTab(area, org);
  else if (tab === 'settings') await settings(area, org);
  else await scores(area, org);
}

async function scores(area, org) {
  let sort = 'a2', dir = 'asc', session = '';
  const wrap = h('div'), sessionSlot = h('div', { class: 'row', style: 'align-items:center' });
  const csv = h('a', { class: 'btn secondary', href: `/api/board.csv?org=${org.id}`, download: 'organization-scores.csv' }, 'Export CSV');
  async function load() {
    const data = await A.get(`/board?org=${org.id}&sort=${sort}&dir=${dir}${session ? '&session=' + session : ''}`);
    session = String(data.session);
    csv.href = `/api/board.csv?org=${org.id}&session=${session}`;
    sessionSlot.replaceChildren(...[sessionPicker(data, (v) => { session = v; load(); }),
      data.session !== 'all' ? h('a', { class: 'small', href: '#/board' }, 'See everyone in this session') : null].filter(Boolean));
    clear(wrap).append(boardTable(data, { sort, dir, orgId: org.id, orgGoalsEditable: true, nameLink: (r) => '#/person/' + r.id, onChange: load, onSort: (k) => { if (sort === k) dir = dir === 'asc' ? 'desc' : 'asc'; else { sort = k; dir = 'asc'; } load(); } }));
  }
  await load();
  area.append(h('div', { class: 'noprint', style: 'margin-bottom:.5rem' }, sessionSlot), h('p', { class: 'muted' }, 'Set an organization-wide goal in the yellow row (e.g. everyone under 50 seconds on A2). Each person also sees it on their own page. Tap a name for their detail.'), wrap,
    h('div', { style: 'margin-top:.6rem' }, legend()), h('div', { class: 'row noprint', style: 'margin-top:.8rem' }, csv, h('button', { class: 'btn secondary', onclick: () => window.print() }, 'Print')));
}

async function roster(area, org) {
  const d = await A.get('/orgs/' + org.id);
  const name = h('input', { placeholder: 'Full name', 'aria-label': 'Full name' }), email = h('input', { type: 'email', placeholder: 'Email (optional)', 'aria-label': 'Email' }), cwp = h('input', { placeholder: 'SC CWP exp (optional)', 'aria-label': 'SC CWP expiration' });
  const err = h('div', { class: 'error', role: 'alert' });
  area.append(h('div', { class: 'card' }, h('h3', null, 'Add a person'),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, name), h('div', { class: 'grow' }, email), h('div', { class: 'grow' }, cwp),
      h('button', { class: 'btn', onclick: async () => { err.textContent = ''; try { const r = await A.post(`/orgs/${org.id}/people`, { name: name.value, email: email.value, cwp_exp: cwp.value }); toast(r.invited ? 'Invitation sent. They join your roster once they accept it in the app.' : r.linked ? `${r.name} already had an account, so they’re now on your roster` : `Added. Their personal code is ${r.claim_code}`); render(); } catch (e) { err.textContent = e.message; } } }, 'Add')), err,
    h('p', { class: 'muted small' }, 'If they already made an account, enter the email they signed up with. They get an invitation on their My Scores page and join your roster when they accept. Otherwise they can claim their profile later by creating an account and entering the personal code shown next to their name.'),
    d.invites.length ? h('div', { style: 'margin-top:.6rem' }, h('div', { class: 'muted small' }, 'INVITED, NOT ACCEPTED YET'), d.invites.map((i) => h('div', { class: 'row', style: 'justify-content:space-between;padding:.25rem 0' }, i.email,
      h('button', { class: 'btn secondary small', 'aria-label': `Cancel invitation for ${i.email}`, onclick: async () => { try { await A.del(`/orgs/${org.id}/invites/${i.id}`); toast('Invitation cancelled'); render(); } catch (e) { toast(e.message, true); } } }, 'Cancel')))) : null),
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
  const adminEmail = h('input', { type: 'email', placeholder: 'Email of an existing account', 'aria-label': 'Admin email' });
  const err = h('div', { class: 'error', role: 'alert' });
  const nameIn = h('input', { value: org.name, 'aria-label': 'Organization name' });
  const b = d.org.billing;
  area.append(
    h('div', { class: 'card' }, h('h3', null, 'Join code'), h('p', { class: 'muted' }, 'Share this with your members. When they create an account and enter it, they land on your roster.'), h('div', { class: 'row' }, codeEl,
      h('button', { class: 'btn secondary', onclick: async () => { if (await confirmDialog('Make a new code? The old one stops working.', 'New code')) { const r = await A.post(`/orgs/${org.id}/rotate-code`); codeEl.textContent = r.join_code; toast('New code created'); } } }, 'New code'))),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', null, 'Organization name'), h('div', { class: 'row' }, h('div', { class: 'grow' }, nameIn), h('button', { class: 'btn', onclick: async () => { try { await A.patch('/orgs/' + org.id, { name: nameIn.value }); toast('Saved'); render(); } catch (e) { toast(e.message, true); } } }, 'Save'))),
    logoCard(org, d),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', null, 'Organization admins'),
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
    const button = e.currentTarget;
    button.disabled = true;
    try { const r = await A.post(path, body); location.href = r.url; }
    catch (err) { toast(err.message, true); button.disabled = false; }
  };
  return h('div', { class: 'card', style: 'margin-top:1rem' },
    h('h3', null, 'Plan', cfg.test_mode ? h('span', { class: 'badge warn', style: 'margin-left:.5rem' }, 'Stripe test mode') : ''),
    h('p', null, `${b.plan_label} · ${b.status}`, ' · ', b.seat_limit ? `${d.org.people} of ${b.seat_limit} people` : nPeople(d.org.people), b.renews ? ` · renews ${fmtDate(b.renews.slice(0, 10))}` : ''),
    cfg.enabled
      ? h('div', null,
        h('div', { class: 'row' }, ...cfg.tiers.map((t) => h('button', { class: 'btn secondary', onclick: go(`/orgs/${org.id}/billing/checkout`, { tier: t }) }, 'Choose ' + (TIER_NAMES[t] || t))),
          ...(b.has_billing_account ? [h('button', { class: 'btn', onclick: go(`/orgs/${org.id}/billing/portal`) }, 'Manage billing')] : [])),
        h('p', { class: 'muted small' }, 'Payment is handled on Stripe’s secure page. We never see card numbers.'))
      : h('p', { class: 'muted small' }, 'Billing isn’t switched on yet. Everything is free for now.'));
}

// ---------------------------------------------------------------- Sessions and their classes
// The instructor adds the church to a session (or the leader enters the session code). Classes are set by the instructor.
async function sessionsTab(area, org) {
  const [d, { classes }] = await Promise.all([A.get('/orgs/' + org.id), A.get(`/orgs/${org.id}/classes`)]);
  const code = h('input', { placeholder: 'Session code from your instructor', 'aria-label': 'Session code', autocapitalize: 'characters', style: 'flex:1' });
  area.append(
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Your sessions'),
      h('p', { class: 'muted' }, 'Your instructor invites your organization to their session, and you accept. Everyone on your roster is then in it: they see the classes, and the board shows the other organizations in that session (never organizations outside it).'),
      d.sessions.length ? h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Session', 'Instructor', 'Dates', 'Organizations', ''].map((t) => h('th', null, t)))),
        h('tbody', null, d.sessions.map((x) => h('tr', null, h('td', null, h('strong', null, x.name), x.archived ? h('span', { class: 'badge', style: 'margin-left:.4rem' }, 'ended') : ''), h('td', null, x.instructor),
          h('td', { class: 'muted' }, x.starts_on ? `${fmtDate(x.starts_on)} to ${fmtDate(x.ends_on)}` : ''), h('td', null, String(x.churches)),
          h('td', { class: 'right' }, h('button', { class: 'btn danger small', 'aria-label': `Leave ${x.name}`, onclick: async () => {
            if (await confirmDialog(`Take ${org.name} out of “${x.name}”? Scores already shot stay in the session’s history.`, 'Leave')) { await A.del(`/sessions/${x.id}/orgs/${org.id}`); await refreshMe(); toast('Left the session'); render(); }
          } }, 'Leave')))))) : h('p', null, h('strong', null, 'Not in a session yet. '), 'Ask your instructor to invite ', org.name, ', or enter the code they gave you.'),
      h('div', { class: 'row', style: 'margin-top:.7rem' }, code, h('button', { class: 'btn secondary', onclick: async () => {
        try { await A.post('/sessions/enroll', { code: code.value, org_id: org.id }); await refreshMe(); toast('Your organization joined the session'); render(); } catch (e) { toast(e.message, true); }
      } }, 'Join with a code'))),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', { style: 'margin-top:0' }, 'Classes'),
      h('p', { class: 'muted' }, 'Set by your instructor. Your shooters see them on My Scores, tap “I’m coming” on the day, and check in from 15 minutes before the start.'),
      classes.length ? h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Class', 'Session', 'When', 'Next', 'Your people coming', 'Checked in'].map((t) => h('th', null, t)))),
        h('tbody', null, classes.map((c) => h('tr', null, h('td', null, h('strong', null, c.title)), h('td', null, c.session_name),
          h('td', null, `${c.weekday != null ? 'Every ' + DAYS[c.weekday] : fmtDay(c.on_date)}, ${fmtClock(c.start_time)} to ${fmtClock(c.end_time)}`),
          h('td', null, c.next_date ? fmtDay(c.next_date) : ''), h('td', null, String(c.coming)), h('td', null, String(c.checked_in)))))) : h('p', { class: 'muted' }, 'No classes scheduled yet.')));
}
