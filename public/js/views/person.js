import { h, toast, fmtValue, fmtGoal, fmtTime, fmtDate, fmtWhen, confirmDialog } from '../util.js';
import * as A from '../api.js';
import { state, render, refreshMe, joinRow } from '../main.js';
import { sessionPicker, noSessionCard } from './board.js';
import { invitesCard, rosterInvitesCard } from './sessions.js';
import { fmtClock, fmtDay } from '../util.js';

export async function myScores(el) {
  const me = state.me;
  if (!me.person) {
    el.append(h('div', { class: 'card' }, h('h1', null, 'No participant profile'), h('p', null, 'You are signed in as an organization or program admin and are not on a roster as a shooter.'),
      h('button', { class: 'btn', onclick: async () => { await A.post('/auth/participant'); await refreshMe(); render(); } }, 'Add me as a participant')));
    return;
  }
  return renderPerson(el, me.person.id, { self: true });
}
export const personPage = (el, [id]) => renderPerson(el, Number(id), {});

let currentSession = '';

function statusBadge(status) {
  if (status === 'perfect') return h('span', { class: 'badge perfect' }, '★ Perfect');
  if (status === 'pass') return h('span', { class: 'badge pass' }, '✓ Qualified');
  return null;
}

async function renderPerson(el, id, { self }) {
  const d = await A.get('/people/' + id + (currentSession ? '?session=' + currentSession : ''));
  const isAdmin = state.me.roles.admin;
  const p = d.person;

  const profile = h('div', { class: 'card' },
    h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('h1', { style: 'margin:0' }, p.name), h('div', { class: 'muted' }, p.org ? p.org.name : 'Independent', p.cwp_exp ? ` · SC CWP expires ${fmtDate(p.cwp_exp)} ` : ''),
        p.cwp_status === 'expired' && h('span', { class: 'badge warn' }, '⚠ SC CWP expired'), p.cwp_status === 'expiring' && h('span', { class: 'badge warn' }, '⚠ SC CWP expires soon, time to renew')),
      h('div', { class: 'noprint' }, (d.sessions || []).length > 1 ? sessionPicker({ ...d, canAll: true }, (v) => { currentSession = v; render(); }) : null),
      h('button', { class: 'btn secondary noprint', onclick: () => editProfile(p, () => render()) }, 'Edit profile')));

  const cards = h('div', { class: 'cards', style: 'margin-top:1rem' }, d.items.map((it) => itemCard(it, d, id)));
  const cc = self ? await classesCard() : null;
  if (self) {
    // Where they stand: their church (if any) and the sessions they're in. No church is fine: an instructor can add them on their own.
    for (const card of await Promise.all([rosterInvitesCard(), invitesCard()])) if (card) el.append(card);
    const sess = state.me.sessions || [];
    el.append(h('div', { class: 'card where', style: 'margin-bottom:1rem' },
      h('div', null, h('strong', null, 'Organization: '), p.org ? p.org.name : 'none (that’s fine: you can train on your own)'),
      h('div', null, h('strong', null, 'Sessions: '), sess.length ? sess.map((x) => x.name + (x.instructor ? ` (${x.instructor})` : '')).join(', ') : 'not in one yet'),
      !p.org ? h('details', { style: 'margin-top:.4rem' }, h('summary', { style: 'cursor:pointer;min-height:44px;display:flex;align-items:center' }, 'Have an organization join code?'), joinRow()) : null));
    if (!sess.length) el.append(noSessionCard());
  }
  el.append(profile); if (cc) el.append(cc);
  el.append(h('h2', null, `Training progress \u00B7 ${d.session === 'all' ? 'all sessions' : ((d.sessions || []).find((x) => x.id === d.session) || {}).name || ''}`), h('p', { class: 'muted small' }, 'Set your own goal for any course. Your organization may also set an organization-wide goal.'), cards);
  // Native append() prints false as text, so add optional parts separately.
  if (!self) el.append(h('p', { style: 'margin-top:1rem' }, h('a', { href: isAdmin ? '#/admin/people' : '#/church' }, '← Back')));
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
    card.append(h('div', { class: 'small', style: 'margin-top:.4rem' }, `Organization goal: ${fmtGoal(it, c.orgGoal)} `, c.orgGoalMet === true ? h('span', { class: 'met' }, '✓ met') : h('span', { class: 'unmet' }, 'not yet')));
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
  // Shooters pick their own church here (program admins can set anyone's). Church admins editing a member don't get this.
  const canSetChurch = state.me.roles.admin || (state.me.person && state.me.person.id === p.id);
  const curOrg = p.org ? String(p.org.id) : '';
  const church = canSetChurch && h('select', { 'aria-label': 'Organization' }, h('option', { value: '' }, 'Independent (no organization)'), p.org && h('option', { value: curOrg, selected: true }, p.org.name));
  // Only the program admin picks from every church. A shooter can leave theirs; joining one takes its join code.
  if (church && state.me.roles.admin) A.get('/churches').then(({ orgs }) => { church.replaceChildren(h('option', { value: '' }, 'Independent (no organization)'), ...orgs.map((o) => h('option', { value: String(o.id), selected: String(o.id) === curOrg }, o.name)),
    ...(curOrg && !orgs.some((o) => String(o.id) === curOrg) ? [h('option', { value: curOrg, selected: true }, 'Current organization (archived)')] : [])); }).catch(() => {});
  import('../util.js').then(({ modal }) => modal('Edit profile', h('div', null,
    h('label', { class: 'field' }, h('span', null, 'Name'), name), h('label', { class: 'field' }, h('span', null, 'Email'), email),
    church && h('label', { class: 'field' }, h('span', null, 'Organization'), church),
    church && !state.me.roles.admin && h('p', { class: 'muted small' }, 'To join an organization, enter its join code on My Scores, or ask its leader to add you by your email.'),
    h('label', { class: 'field' }, h('span', null, 'SC CWP expiration'), cwp), err), { actions: (close) => [
    h('button', { class: 'btn secondary', onclick: close }, 'Cancel'),
    h('button', { class: 'btn', onclick: async () => {
      try {
        const body = { name: name.value, email: email.value, cwp_exp: cwp.value };
        if (church && church.value !== curOrg) body.org_id = church.value || null;
        await A.patch('/people/' + p.id, body);
        if (body.org_id !== undefined) await refreshMe(); // Team Board's default church follows
        close(); done();
      } catch (e) { err.textContent = e.message; }
    } }, 'Save')] }));
}

/** "Classes" card for a shooter: their church's upcoming classes, with I'm coming / Check in on class day. */
async function classesCard() {
  let classes;
  try { ({ classes } = await A.get('/classes/mine')); } catch { return null; }
  if (!classes.length) return null;
  const act = (c, action, msg) => async () => { try { await A.post(`/classes/${c.id}/attend`, { action }); toast(msg); render(); } catch (e) { toast(e.message, true); } };
  const row = (c) => {
    const when = `${c.today ? 'Today' : fmtDay(c.next_date)}, ${fmtClock(c.start_time)} to ${fmtClock(c.end_time)}`;
    let status, buttons = [];
    if (c.checked_in) status = h('span', { class: 'badge ok' }, '\u2713 Checked in');
    else if (c.today) {
      if (c.coming) status = h('span', { class: 'badge ok' }, 'You\u2019re on the list');
      if (c.canCheckIn) buttons.push(h('button', { class: 'btn', onclick: act(c, 'here', 'Checked in. See you on the line!') }, 'I\u2019m here \u2014 check in'));
      else if (c.canSignUp && !c.coming) buttons.push(h('button', { class: 'btn', onclick: act(c, 'coming', 'Thanks! You\u2019re on the list.') }, 'I\u2019m coming'));
      if (c.coming && !c.canCheckIn) status = h('span', null, status, h('span', { class: 'muted small' }, ` Check-in opens at ${fmtClock(c.checkInOpens)}.`));
      if (c.coming) buttons.push(h('button', { class: 'btn secondary small', onclick: act(c, 'cancel', 'Taken off the list') }, 'Can\u2019t make it'));
    } else status = h('span', { class: 'muted small' }, 'Sign-up opens on class day.');
    return h('div', { class: 'row class-row', style: 'justify-content:space-between;padding:.6rem 0;border-top:1px solid var(--line)' },
      h('div', null, h('strong', null, c.title), h('div', { class: 'muted' }, when), status), h('div', { class: 'row' }, buttons));
  };
  return h('div', { class: 'card', style: 'margin-top:1rem' }, h('h2', { style: 'margin:0 0 .3rem' }, 'Classes'), classes.slice(0, 4).map(row));
}
