// Sessions page for instructors (and their delegates, and the program admin).
// A session is a course of classes, e.g. "2027 session". The instructor adds churches (or individuals) to it,
// sets its classes, and adds range officers. Everyone in a session sees the others in it, and no one else.
import { h, toast, confirmDialog, fmtDate, fmtClock, fmtDay, DAYS } from '../util.js';
import * as A from '../api.js';
import { state, render, refreshMe, runsSessions } from '../main.js';

const joined = (name) => (r) => toast(r.invited ? `Invitation sent. ${name} joins once they accept it in the app.` : `${name} added`);

/** Invitations waiting for this person (or, with orgId, for that organization). Nothing when there are none. */
export async function invitesCard(orgId = null) {
  let invites;
  try { ({ invites } = await A.get('/invites')); } catch { return null; }
  if (orgId) invites = invites.filter((i) => i.org_id === orgId);
  if (!invites.length) return null;
  const answer = (i, how, msg) => async () => { try { await A.post(`/invites/${i.id}/${how}`); await refreshMe(); toast(msg); render(); } catch (e) { toast(e.message, true); } };
  return h('div', { class: 'card', style: 'margin-bottom:1rem' }, h('h2', { style: 'margin:0 0 .3rem' }, 'Session invitations'), invites.map((i) => h('div', { class: 'row', style: 'justify-content:space-between;padding:.6rem 0;border-top:1px solid var(--line)' },
    h('div', { class: 'grow' }, h('strong', null, `${i.instructor} invited ${i.org_name || 'you'} to \u201c${i.session_name}\u201d`),
      h('div', { class: 'muted small' }, i.org_name ? 'If you accept, the instructor sees your roster, emails, permit dates and session scores, and others in the session see your members\u2019 names and session scores.'
        : 'If you accept, the instructor sees your profile, permit date and session scores, and others in the session see your name and session scores.')),
    h('div', { class: 'row' }, h('button', { class: 'btn', 'aria-label': `Accept ${i.session_name}`, onclick: answer(i, 'accept', 'You joined ' + i.session_name) }, 'Accept'),
      h('button', { class: 'btn secondary', 'aria-label': `Decline ${i.session_name}`, onclick: answer(i, 'decline', 'Invitation declined') }, 'Decline')))));
}

/** Organizations asking this person to join their roster. Nothing when there are none. */
export async function rosterInvitesCard() {
  let invites;
  try { ({ invites } = await A.get('/roster-invites')); } catch { return null; }
  if (!invites.length) return null;
  const answer = (i, how, msg) => async () => { try { await A.post(`/roster-invites/${i.id}/${how}`); await refreshMe(); toast(msg); render(); } catch (e) { toast(e.message, true); } };
  return h('div', { class: 'card', style: 'margin-bottom:1rem' }, h('h2', { style: 'margin:0 0 .3rem' }, 'Organization invitations'), invites.map((i) => h('div', { class: 'row', style: 'justify-content:space-between;padding:.6rem 0;border-top:1px solid var(--line)' },
    h('div', { class: 'grow' }, h('strong', null, `${i.org_name} wants to add you to its roster`),
      h('div', { class: 'muted small' }, 'If you accept, its leaders can see and edit your profile, permit date and all of your scores, and you join the sessions it is in. You can leave from Edit profile.')),
    h('div', { class: 'row' }, h('button', { class: 'btn', 'aria-label': `Accept ${i.org_name}`, onclick: answer(i, 'accept', 'You joined ' + i.org_name) }, 'Accept'),
      h('button', { class: 'btn secondary', 'aria-label': `Decline ${i.org_name}`, onclick: answer(i, 'decline', 'Invitation declined') }, 'Decline')))));
}

/** Invitations sent from this session that nobody has answered yet. */
const waitingList = (id, list, act) => (list.length ? h('div', { style: 'margin-top:.6rem' }, h('div', { class: 'muted small' }, 'INVITED, NOT ACCEPTED YET'), list.map((i) => h('div', { class: 'row', style: 'justify-content:space-between;padding:.25rem 0' }, i.name,
  h('button', { class: 'btn secondary small', 'aria-label': `Cancel invitation for ${i.name}`, onclick: act(() => A.del(`/sessions/${id}/invites/${i.id}`), 'Invitation cancelled') }, 'Cancel')))) : null);

export async function sessionsPage(el, params) {
  if (!runsSessions(state.me)) {
    el.append(h('div', { class: 'card' }, h('h1', null, 'Sessions'), h('p', null, 'Sessions are run by instructors. To become one, open your account menu and choose “Become an instructor”.')));
    return;
  }
  if (params[0]) return sessionDetail(el, Number(params[0]));
  return sessionList(el);
}

async function sessionList(el) {
  await refreshMe();
  const me = state.me;
  const mine = me.sessions.filter((x) => x.role === 'instructor');
  const name = h('input', { placeholder: `e.g. ${new Date().getFullYear() + 1} session`, 'aria-label': 'Session name' });
  const starts = h('input', { type: 'date', 'aria-label': 'Starts' }), ends = h('input', { type: 'date', 'aria-label': 'Ends' });
  const err = h('div', { class: 'error', role: 'alert' });
  el.append(h('div', { class: 'row', style: 'margin-bottom:.4rem' }, h('h1', { style: 'margin:0' }, 'Sessions'), me.business_name ? h('span', { class: 'badge' }, me.business_name) : null),
    h('p', { class: 'muted' }, 'Each session is one course of classes. Add the organizations (and any individuals) taking it. They see everyone in the session and no one outside it. You see everything in every session you run.'),
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Your sessions'),
      mine.length ? h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Session', 'Instructor', 'Dates', ''].map((t) => h('th', null, t)))),
        h('tbody', null, mine.map((x) => h('tr', null, h('td', null, h('a', { href: '#/sessions/' + x.id }, h('strong', null, x.name)), x.archived ? h('span', { class: 'badge', style: 'margin-left:.4rem' }, 'ended') : ''),
          h('td', null, x.instructor), h('td', { class: 'muted' }, x.starts_on ? `${fmtDate(x.starts_on)} to ${fmtDate(x.ends_on)}` : ''),
          h('td', { class: 'right' }, h('a', { class: 'btn secondary small', href: '#/sessions/' + x.id }, 'Open'))))))
        : h('p', null, 'No sessions yet. Create your first one below.')),
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', { style: 'margin-top:0' }, 'New session'),
      h('label', { class: 'field' }, h('span', null, 'Name'), name),
      h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', null, 'Starts (optional)'), starts), h('label', { class: 'field' }, h('span', null, 'Ends (optional)'), ends)), err,
      h('button', { class: 'btn', onclick: async () => {
        err.textContent = '';
        try { const r = await A.post('/sessions', { name: name.value, starts_on: starts.value, ends_on: ends.value }); await refreshMe(); toast('Session created. Now add organizations to it.'); location.hash = '#/sessions/' + r.id; } catch (e) { err.textContent = e.message; }
      } }, 'Create session')));
  if (me.roles.instructor && !me.roles.admin) el.append(await delegatesCard());
}

/** A delegate gets the instructor's own powers in every one of their sessions, to help run them. */
async function delegatesCard() {
  let list = [];
  try { ({ delegates: list } = await A.get('/instructor/delegates')); } catch { /* not an instructor themselves */ }
  const email = h('input', { type: 'email', placeholder: 'Their account email', 'aria-label': 'Delegate email', style: 'flex:1' });
  return h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', { style: 'margin-top:0' }, 'Delegates'),
    h('p', { class: 'muted' }, 'Someone who helps you run all your sessions, with the same access you have. They need an account first (any kind).'),
    list.length ? h('table', { class: 'plain' }, h('tbody', null, list.map((d) => h('tr', null, h('td', null, d.name), h('td', { class: 'muted' }, d.email),
      h('td', { class: 'right' }, h('button', { class: 'btn danger small', 'aria-label': `Remove ${d.name} as delegate`, onclick: async () => {
        if (await confirmDialog(`Remove ${d.name}? They lose access to your sessions.`, 'Remove')) { await A.del('/instructor/delegates/' + d.id); toast('Removed'); render(); }
      } }, 'Remove')))))) : h('p', { class: 'muted small' }, 'No delegates.'),
    h('div', { class: 'row', style: 'margin-top:.5rem' }, email, h('button', { class: 'btn secondary', onclick: async () => {
      try { await A.post('/instructor/delegates', { email: email.value }); toast('Delegate added'); render(); } catch (e) { toast(e.message, true); }
    } }, 'Add delegate')));
}

async function sessionDetail(el, id) {
  const d = await A.get('/sessions/' + id);
  const s = d.session;
  const act = (fn, msg) => async () => { try { await fn(); if (msg) toast(msg); render(); } catch (e) { toast(e.message, true); } };
  // Native append() prints null as text, so leave missing parts out.
  el.append(...[h('p', { class: 'noprint', style: 'margin:0 0 .4rem' }, h('a', { href: '#/sessions' }, '← All sessions')),
    h('div', { class: 'row', style: 'margin-bottom:.4rem' }, h('h1', { style: 'margin:0' }, s.name), h('span', { class: 'badge' }, s.instructor), s.archived ? h('span', { class: 'badge warn' }, 'ended') : null,
      h('a', { class: 'btn secondary small', href: '#/board' }, 'Scores (Team Board)')),
    s.starts_on ? h('p', { class: 'muted' }, `${fmtDate(s.starts_on)} to ${fmtDate(s.ends_on)}`) : null].filter(Boolean));
  if (!d.canRun) { el.append(h('p', null, 'You help score this session on Range Entry. The instructor manages it.')); return; }

  // Code: a shortcut for churches and shooters to join without the instructor adding them.
  const codeEl = h('strong', { style: 'font-size:1.5rem;letter-spacing:.12em' }, s.code);
  el.append(h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Session code'),
    h('p', { class: 'muted' }, 'Optional. An organization leader can enter this on their organization’s Sessions tab (or a shooter on their own page) to join straight away, without waiting for an invitation.'),
    h('div', { class: 'row' }, codeEl, h('button', { class: 'btn secondary', onclick: async () => {
      if (await confirmDialog('Make a new code? The old one stops working. Anyone already in the session stays in.', 'New code')) { const r = await A.post(`/sessions/${id}/rotate-code`); codeEl.textContent = r.code; toast('New code made'); }
    } }, 'New code'))));

  el.append(churchesCard(id, d, act), peopleCard(id, d, act), classesCard(id, d, act), staffCard(id, d, act), settingsCard(id, s, act));
}

function churchesCard(id, d, act) {
  const q = h('input', { type: 'search', placeholder: 'Search organizations by name', 'aria-label': 'Search organizations', style: 'flex:1' });
  const hits = h('div');
  const search = async () => {
    const { orgs } = await A.get(`/sessions/${id}/org-search?q=${encodeURIComponent(q.value)}`);
    hits.replaceChildren(orgs.length ? h('ul', { class: 'plain-list' }, orgs.map((o) => h('li', { class: 'row', style: 'justify-content:space-between;padding:.25rem 0' }, o.name,
      h('button', { class: 'btn small', 'aria-label': `Add ${o.name}`, onclick: act(() => A.post(`/sessions/${id}/orgs`, { org_id: o.id }).then(joined(o.name))) }, 'Add'))))
      : h('p', { class: 'muted small' }, 'No match. The organization’s leader needs to create an account and set up the organization first.'));
  };
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') search().catch((er) => toast(er.message, true)); });
  return h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', { style: 'margin-top:0' }, `Organizations and teams (${d.orgs.length})`),
    d.orgs.length ? h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Organization', 'People', ''].map((t) => h('th', null, t)))),
      h('tbody', null, d.orgs.map((o) => h('tr', null, h('td', null, h('strong', null, o.name)), h('td', null, String(o.people ?? '')),
        h('td', { class: 'right' }, h('button', { class: 'btn danger small', 'aria-label': `Remove ${o.name}`, onclick: async () => {
          if (await confirmDialog(`Take ${o.name} out of this session? Scores already shot stay in its history.`, 'Remove')) await act(() => A.del(`/sessions/${id}/orgs/${o.id}`), 'Removed')();
        } }, 'Remove')))))) : h('p', null, 'No organizations yet. Find one below and add it. Its leader gets an invitation to accept.'),
    waitingList(id, (d.invites || []).filter((i) => i.is_org), act),
    h('div', { class: 'row', style: 'margin-top:.6rem' }, q, h('button', { class: 'btn secondary', onclick: () => search().catch((e) => toast(e.message, true)) }, 'Find')), hits);
}

function peopleCard(id, d, act) {
  const email = h('input', { type: 'email', placeholder: 'Their account email', 'aria-label': 'Individual’s email', style: 'flex:1' });
  return h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', { style: 'margin-top:0' }, `Individuals (${d.people.length})`),
    h('p', { class: 'muted' }, 'Shooters taking the session on their own, without an organization. People in an added organization are already in.'),
    d.people.length ? h('table', { class: 'plain' }, h('tbody', null, d.people.map((p) => h('tr', null, h('td', null, h('a', { href: '#/person/' + p.id }, p.name)), h('td', { class: 'muted' }, p.org_name || 'Independent'),
      h('td', { class: 'right' }, h('button', { class: 'btn danger small', 'aria-label': `Remove ${p.name}`, onclick: act(() => A.del(`/sessions/${id}/people/${p.id}`), 'Removed') }, 'Remove')))))) : null,
    waitingList(id, (d.invites || []).filter((i) => !i.is_org), act),
    h('div', { class: 'row', style: 'margin-top:.5rem' }, email, h('button', { class: 'btn secondary', onclick: act(() => A.post(`/sessions/${id}/people`, { email: email.value }).then(joined(email.value))) }, 'Add by email')));
}

function classesCard(id, d, act) {
  const title = h('input', { placeholder: 'e.g. Tuesday night class', 'aria-label': 'Class name' });
  const when = h('select', { 'aria-label': 'Repeats' }, h('option', { value: 'weekly' }, 'Every week'), h('option', { value: 'once' }, 'One date'));
  const weekday = h('select', { 'aria-label': 'Day of the week' }, DAYS.map((x, i) => h('option', { value: i, selected: i === 2 }, x)));
  const date = h('input', { type: 'date', 'aria-label': 'Date', hidden: true });
  const start = h('input', { type: 'time', value: '18:00', 'aria-label': 'Starts' }), end = h('input', { type: 'time', value: '20:00', 'aria-label': 'Ends' });
  when.addEventListener('change', () => { weekday.hidden = when.value !== 'weekly'; date.hidden = when.value === 'weekly'; });
  const err = h('div', { class: 'error', role: 'alert' });
  return h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', { style: 'margin-top:0' }, 'Classes'),
    h('p', { class: 'muted' }, 'Everyone in the session sees these on My Scores. On class day they tap “I’m coming”, and check in from 15 minutes before the start. Range Entry shows the list.'),
    d.classes.length ? h('table', { class: 'plain' }, h('thead', null, h('tr', null, ['Class', 'When', 'Next', ''].map((t) => h('th', null, t)))),
      h('tbody', null, d.classes.map((c) => h('tr', null, h('td', null, h('strong', null, c.title)),
        h('td', null, `${c.weekday != null ? 'Every ' + DAYS[c.weekday] : fmtDay(c.on_date)}, ${fmtClock(c.start_time)} to ${fmtClock(c.end_time)}`), h('td', null, c.next_date ? fmtDay(c.next_date) : ''),
        h('td', { class: 'right' }, h('button', { class: 'btn danger small', 'aria-label': `Remove ${c.title}`, onclick: async () => {
          if (await confirmDialog(`Remove “${c.title}”? Shooters stop seeing it. Past attendance is kept.`, 'Remove')) await act(() => A.del(`/sessions/${id}/classes/${c.id}`), 'Removed')();
        } }, 'Remove')))))) : h('p', { class: 'muted' }, 'No classes yet.'),
    h('h4', null, 'Add a class'), h('label', { class: 'field' }, h('span', null, 'Name'), title),
    h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', null, 'Repeats'), when), h('label', { class: 'field' }, h('span', null, 'Day'), weekday, date),
      h('label', { class: 'field' }, h('span', null, 'Starts'), start), h('label', { class: 'field' }, h('span', null, 'Ends'), end)), err,
    h('button', { class: 'btn', onclick: async () => {
      err.textContent = '';
      try { await A.post(`/sessions/${id}/classes`, { title: title.value, start_time: start.value, end_time: end.value, ...(when.value === 'weekly' ? { weekday: Number(weekday.value) } : { on_date: date.value }) }); toast('Class added'); render(); } catch (e) { err.textContent = e.message; }
    } }, 'Add class'));
}

function staffCard(id, d, act) {
  const email = h('input', { type: 'email', placeholder: 'Their account email', 'aria-label': 'Staff email', style: 'flex:1' });
  const role = h('select', { 'aria-label': 'Role', style: 'width:auto' }, h('option', { value: 'officer' }, 'Range officer (scores only)'), h('option', { value: 'instructor' }, 'Co-instructor (full access)'));
  const label = { owner: 'Instructor', instructor: 'Co-instructor', officer: 'Range officer' };
  return h('div', { class: 'card', style: 'margin-top:1rem' }, h('h3', { style: 'margin-top:0' }, 'Staff'),
    h('p', { class: 'muted' }, 'Range officers check people in and score runs for this session on Range Entry. A co-instructor can manage this session like you.'),
    h('table', { class: 'plain' }, h('tbody', null, d.staff.map((u) => h('tr', null, h('td', null, u.name), h('td', { class: 'muted' }, u.email), h('td', null, label[u.role] || u.role),
      h('td', { class: 'right' }, u.role === 'owner' ? null : h('button', { class: 'btn danger small', 'aria-label': `Remove ${u.name}`, onclick: act(() => A.del(`/sessions/${id}/staff/${u.id}`), 'Removed') }, 'Remove')))))),
    h('div', { class: 'row', style: 'margin-top:.5rem' }, email, role, h('button', { class: 'btn secondary', onclick: act(() => A.post(`/sessions/${id}/staff`, { email: email.value, role: role.value }), 'Added') }, 'Add')));
}

function settingsCard(id, s, act) {
  const name = h('input', { value: s.name, 'aria-label': 'Session name' });
  const starts = h('input', { type: 'date', value: s.starts_on || '', 'aria-label': 'Starts' }), ends = h('input', { type: 'date', value: s.ends_on || '', 'aria-label': 'Ends' });
  return h('details', { class: 'card', style: 'margin-top:1rem' }, h('summary', { style: 'cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600' }, 'Session settings'),
    h('label', { class: 'field' }, h('span', null, 'Name'), name),
    h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', null, 'Starts'), starts), h('label', { class: 'field' }, h('span', null, 'Ends'), ends)),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: act(() => A.patch('/sessions/' + id, { name: name.value, starts_on: starts.value, ends_on: ends.value }).then(refreshMe), 'Saved') }, 'Save'),
      h('button', { class: 'btn secondary', onclick: act(() => A.patch('/sessions/' + id, { archived: !s.archived }).then(refreshMe), s.archived ? 'Session reopened' : 'Session ended') }, s.archived ? 'Reopen session' : 'End session')),
    h('p', { class: 'muted small' }, 'Ending a session hides its classes. Its scores stay on the board under that session.'));
}
