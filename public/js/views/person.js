import { h, toast, fmtValue, fmtGoal, fmtTime, fmtDate, fmtWhen, confirmDialog } from '../util.js';
import * as A from '../api.js';
import { state, render, refreshMe, joinRow } from '../main.js';
import { seasonPicker } from './board.js';

export async function myScores(el) {
  const me = state.me;
  if (!me.person) {
    el.append(h('div', { class: 'card' }, h('h1', null, 'No participant profile'), h('p', null, 'You are signed in as a church or program admin and are not on a roster as a shooter.'),
      h('button', { class: 'btn', onclick: async () => { await A.post('/auth/participant'); await refreshMe(); render(); } }, 'Add me as a participant')));
    return;
  }
  return renderPerson(el, me.person.id, { self: true });
}
export const personPage = (el, [id]) => renderPerson(el, Number(id), {});

let currentSeason = '';

function statusBadge(status) {
  if (status === 'perfect') return h('span', { class: 'badge perfect' }, '★ Perfect');
  if (status === 'pass') return h('span', { class: 'badge pass' }, '✓ Qualified');
  return null;
}

async function renderPerson(el, id, { self }) {
  const d = await A.get('/people/' + id + (currentSeason ? '?season=' + currentSeason : ''));
  const isAdmin = state.me.roles.admin;
  const p = d.person;

  const profile = h('div', { class: 'card' },
    h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('h1', { style: 'margin:0' }, p.name), h('div', { class: 'muted' }, p.org ? p.org.name : 'Independent', p.cwp_exp ? ` · SC CWP expires ${fmtDate(p.cwp_exp)} ` : ''),
        p.cwp_status === 'expired' && h('span', { class: 'badge warn' }, '⚠ SC CWP expired'), p.cwp_status === 'expiring' && h('span', { class: 'badge warn' }, '⚠ SC CWP expires soon, time to renew')),
      h('div', { class: 'noprint' }, seasonPicker(d, (v) => { currentSeason = v; render(); })),
      h('button', { class: 'btn secondary noprint', onclick: () => editProfile(p, () => render()) }, 'Edit profile')));

  const cards = h('div', { class: 'cards', style: 'margin-top:1rem' }, d.items.map((it) => itemCard(it, d, id)));
  if (self && !p.org) el.append(h('div', { class: 'notice' }, h('strong', null, 'Not on a church roster yet. '), 'Enter the join code your church leader gave you:', h('div', { style: 'margin-top:.5rem' }, joinRow())));
  el.append(profile, h('h2', null, `Training progress \u00B7 ${d.season === 'all' ? 'all seasons' : d.season}`), h('p', { class: 'muted small' }, 'Set your own goal for any course. Your church may also set a church-wide goal.'), cards,
    !self && h('p', { style: 'margin-top:1rem' }, h('a', { href: isAdmin ? '#/admin/people' : '#/church' }, '← Back')));
}

function itemCard(it, d, personId) {
  const c = d.cells[it.key], hist = d.history[it.key] || [];
  const best = c.best;
  const card = h('div', { class: 'card' + (c.status ? ' status-' + c.status : '') });
  card.append(h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start' }, h('div', null, h('h3', null, it.name), h('div', { class: 'muted small' }, it.detail)), statusBadge(c.status)));
  if (it.kind === 'check') {
    card.append(h('div', { class: 'score ' + (best ? 'pass' : ''), style: 'margin:.5rem 0' }, best ? '✓ Done' : 'Not yet'));
  } else {
    card.append(h('div', { class: 'score ' + (c.status || ''), style: 'margin:.5rem 0' }, best ? fmtValue(it, best) : '—', best && it.kind === 'time' && h('span', { class: 'muted small', style: 'font-weight:400' }, ' sec'), best && it.kind === 'pair' && h('span', { class: 'muted small', style: 'font-weight:400' }, ' on target / A-zone')),
      h('div', { class: 'muted small' }, c.attempts ? `Best of ${c.attempts} attempt${c.attempts > 1 ? 's' : ''}` : 'No attempts yet'));
  }
  if (it.kind !== 'check') card.append(goalRow(it, c, personId));
  if (c.orgGoal) {
    card.append(h('div', { class: 'small', style: 'margin-top:.4rem' }, `Church goal: ${fmtGoal(it, c.orgGoal)} `, c.orgGoalMet === true ? h('span', { class: 'met' }, '✓ met') : h('span', { class: 'unmet' }, 'not yet')));
  }
  if (hist.length) card.append(history(it, hist, personId));
  return card;
}

function goalRow(it, c, personId) {
  const g = c.goal;
  const v1 = h('input', { class: 'mini', inputmode: 'decimal', 'aria-label': `${it.name} goal`, value: g ? String(g.value) : '', placeholder: it.kind === 'pair' ? 'on target' : 'seconds' });
  const v2 = it.kind === 'pair' ? h('input', { class: 'mini', inputmode: 'numeric', 'aria-label': `${it.name} A-zone goal`, value: g && g.value2 != null ? String(g.value2) : '', placeholder: 'A-zone' }) : null;
  const status = h('span', { class: 'small' });
  if (g) {
    if (c.goalMet === true) status.append(h('span', { class: 'met' }, '✓ Goal met'));
    else if (c.best && it.kind === 'time') status.append(h('span', { class: 'unmet' }, `${fmtTime(c.best.value - g.value)}s to go`));
    else status.append(h('span', { class: 'unmet' }, 'Not yet'));
  }
  const save = async () => {
    try { await A.put(`/people/${personId}/goals/${it.key}`, { value: v1.value.trim() || null, value2: v2 ? (v2.value.trim() || null) : null }); toast('Goal saved'); render(); }
    catch (e) { toast(e.message, true); }
  };
  return h('div', { class: 'goalrow' }, h('strong', { class: 'small' }, 'My goal'), v1, v2, h('button', { class: 'btn small', onclick: save }, 'Save'), status);
}

function history(it, rows, personId) {
  const isAdmin = state.me.roles.admin;
  return h('details', { class: 'history' }, h('summary', null, `History (${rows.length})`),
    h('table', { class: 'plain' }, h('tbody', null, rows.map((r) => h('tr', null,
      h('td', null, fmtWhen(r.recorded_at)),
      h('td', { class: 'r' }, h('strong', null, fmtValue(it, r)), it.kind === 'time' && r.raw_time != null && h('div', { class: 'muted small' }, `raw ${fmtTime(r.raw_time)} +${r.procedurals || 0}P +${r.points_down || 0}pd`)),
      h('td', { class: 'muted small' }, [r.gun, r.sights].filter(Boolean).join(' · ')),
      isAdmin && h('td', null, h('button', { class: 'btn danger small', 'aria-label': 'Delete attempt', onclick: async () => { if (await confirmDialog('Delete this attempt?')) { await A.del('/admin/results/' + r.id); render(); } } }, '✕')))))));
}

function editProfile(p, done) {
  const name = h('input', { value: p.name }), email = h('input', { type: 'email', value: p.email || '' }), cwp = h('input', { value: p.cwp_exp || '', placeholder: 'e.g. 7/15/2029' });
  const err = h('div', { class: 'error', role: 'alert' });
  import('../util.js').then(({ modal }) => modal('Edit profile', h('div', null,
    h('label', { class: 'field' }, h('span', null, 'Name'), name), h('label', { class: 'field' }, h('span', null, 'Email'), email),
    h('label', { class: 'field' }, h('span', null, 'SC CWP expiration'), cwp), err), { actions: (close) => [
    h('button', { class: 'btn secondary', onclick: close }, 'Cancel'),
    h('button', { class: 'btn', onclick: async () => { try { await A.patch('/people/' + p.id, { name: name.value, email: email.value, cwp_exp: cwp.value }); close(); done(); } catch (e) { err.textContent = e.message; } } }, 'Save')] }));
}
