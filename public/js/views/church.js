import { h, clear, toast, modal, confirmDialog, fmtDate } from '../util.js';
import * as A from '../api.js';
import { state, render } from '../main.js';
import { boardTable, legend, seasonPicker } from './board.js';

export async function churchPage(el, params) {
  const orgs = (await A.get('/orgs')).orgs;
  if (!orgs.length) { el.append(h('div', { class: 'card' }, h('h1', null, 'No church yet'), h('p', null, 'You are not an admin of any church or business. Ask the program admin to add you.'))); return; }
  const id = Number(params[0]) || orgs[0].id;
  const tab = params[1] || 'scores';
  const org = orgs.find((o) => o.id === id) || orgs[0];

  const picker = orgs.length > 1 && h('select', { 'aria-label': 'Choose church', style: 'width:auto', onchange: (e) => { location.hash = `#/church/${e.target.value}`; } }, orgs.map((o) => h('option', { value: o.id, selected: o.id === org.id }, o.name)));
  el.append(h('div', { class: 'row', style: 'margin-bottom:.4rem' }, h('h1', { style: 'margin:0' }, org.name), picker, h('span', { class: 'badge' }, `${org.people} people`)),
    h('div', { class: 'subtabs noprint' }, [['scores', 'Scoreboard & goals'], ['roster', 'Roster'], ['settings', 'Church settings']].map(([k, label]) => h('a', { href: `#/church/${org.id}/${k}`, 'aria-current': tab === k ? 'page' : null }, label))));
  const area = h('div'); el.append(area);
  if (tab === 'roster') await roster(area, org);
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
  const adminEmail = h('input', { type: 'email', placeholder: 'Email of an existing account', 'aria-label': 'Admin email' });
  const err = h('div', { class: 'error', role: 'alert' });
  const nameIn = h('input', { value: org.name, 'aria-label': 'Church name' });
  const b = d.org.billing;
  area.append(
    h('div', { class: 'card' }, h('h3', null, 'Join code'), h('p', { class: 'muted' }, 'Share this with your members. When they create an account and enter it, they land on your roster.'), h('div', { class: 'row' }, codeEl,
      h('button', { class: 'btn secondary', onclick: async () => { if (await confirmDialog('Make a new code? The old one stops working.', 'New code')) { const r = await A.post(`/orgs/${org.id}/rotate-code`); codeEl.textContent = r.join_code; toast('New code created'); } } }, 'New code'))),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', null, 'Church name'), h('div', { class: 'row' }, h('div', { class: 'grow' }, nameIn), h('button', { class: 'btn', onclick: async () => { try { await A.patch('/orgs/' + org.id, { name: nameIn.value }); toast('Saved'); render(); } catch (e) { toast(e.message, true); } } }, 'Save'))),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', null, 'Church admins'),
      h('table', { class: 'plain' }, h('tbody', null, d.admins.map((a) => h('tr', null, h('td', null, a.name), h('td', { class: 'muted' }, a.email), h('td', { class: 'right' }, h('button', { class: 'btn danger small', onclick: async () => { try { if (await confirmDialog(`Remove ${a.name} as an admin?`, 'Remove')) { await A.del(`/orgs/${org.id}/admins/${a.id}`); render(); } } catch (e) { toast(e.message, true); } } }, 'Remove')))))),
      h('div', { class: 'row', style: 'margin-top:.7rem' }, h('div', { class: 'grow' }, adminEmail), h('button', { class: 'btn', onclick: async () => { err.textContent = ''; try { await A.post(`/orgs/${org.id}/admins`, { email: adminEmail.value }); render(); } catch (e) { err.textContent = e.message; } } }, 'Add admin')), err),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', null, 'Plan'), h('p', null, `${b.plan} · ${b.status}`, ' · ', `${d.org.people}${b.seat_limit ? ' of ' + b.seat_limit : ''} people`), h('p', { class: 'muted small' }, 'Billing isn’t switched on yet. You won’t be charged during the trial.')));
}
