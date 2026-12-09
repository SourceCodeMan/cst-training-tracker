import { h, clear, toast, modal } from './util.js';
import * as A from './api.js';

export const state = { me: null, programName: 'CST Training Tracker', publicBoard: false };

const views = {
  login: () => import('./views/auth.js').then((m) => m.login),
  signup: () => import('./views/auth.js').then((m) => m.signup),
  me: () => import('./views/person.js').then((m) => m.myScores),
  person: () => import('./views/person.js').then((m) => m.personPage),
  board: () => import('./views/board.js').then((m) => m.teamBoard),
  church: () => import('./views/church.js').then((m) => m.churchPage),
  range: () => import('./views/range.js').then((m) => m.rangePage),
  admin: () => import('./views/admin.js').then((m) => m.adminPage),
};

export async function refreshMe() {
  const r = await A.get('/auth/me');
  state.me = r.user; state.programName = r.programName || state.programName; state.publicBoard = r.publicBoard;
  document.title = state.programName;
}

export const navigate = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

function defaultRoute() {
  const me = state.me;
  if (!me) return state.publicBoard ? 'board' : 'login';
  if (me.roles.participant) return 'me';
  if (me.roles.orgAdminOf.length) return 'church/' + me.roles.orgAdminOf[0].id;
  if (me.roles.admin) return 'range';
  return 'me';
}

function navItems() {
  const me = state.me, items = [];
  if (!me) {
    items.push(['login', 'Sign in'], ['signup', 'Create account']);
    if (state.publicBoard) items.unshift(['board', 'Team Board']);
    return items;
  }
  if (me.roles.participant) items.push(['me', 'My Scores']);
  if (me.boardVisible) items.push(['board', 'Team Board']);
  if (me.roles.orgAdminOf.length) items.push(['church/' + me.roles.orgAdminOf[0].id, me.roles.orgAdminOf.length > 1 ? 'My Churches' : 'My Church']);
  if (me.roles.admin) items.push(['range', 'Range Entry'], ['admin', 'Admin']);
  return items;
}

function accountDialog() {
  const me = state.me;
  const cur = h('input', { type: 'password', autocomplete: 'current-password' }), nxt = h('input', { type: 'password', autocomplete: 'new-password' });
  const err = h('div', { class: 'error', role: 'alert' });
  const body = h('div', null,
    h('p', { class: 'muted' }, `${me.name} — ${me.email}`),
    h('p', null, [me.roles.participant && h('span', { class: 'badge' }, 'Participant'), ' ', me.roles.orgAdminOf.length > 0 && h('span', { class: 'badge' }, 'Church admin'), ' ', me.roles.admin && h('span', { class: 'badge' }, 'Admin')]),
    !me.roles.participant && h('button', { class: 'btn secondary', onclick: async () => { await A.post('/auth/participant'); await refreshMe(); toast('You now have a My Scores page'); document.querySelector('.modal-bg')?.remove(); navigate('#/me'); } }, 'Add me as a participant'),
    h('h3', { style: 'margin-top:1rem' }, 'Change password'),
    h('label', { class: 'field' }, h('span', null, 'Current password'), cur),
    h('label', { class: 'field' }, h('span', null, 'New password (8+ characters)'), nxt), err);
  modal('Account', body, { actions: (close) => [h('button', { class: 'btn secondary', onclick: close }, 'Close'),
    h('button', { class: 'btn', onclick: async () => { err.textContent = ''; try { await A.post('/auth/password', { current: cur.value, next: nxt.value }); toast('Password changed'); close(); } catch (e) { err.textContent = e.message; } } }, 'Change password')] });
}

function feedbackDialog() {
  const msg = h('textarea', { placeholder: 'What were you trying to do? What got in the way?', style: 'font-family:inherit;font-size:1rem' });
  const err = h('div', { class: 'error', role: 'alert' });
  modal('Send feedback', h('div', null, h('p', { class: 'muted' }, 'Tell us what’s confusing, slow or missing. The admins see this.'), msg, err), { actions: (close) => [
    h('button', { class: 'btn secondary', onclick: close }, 'Cancel'),
    h('button', { class: 'btn', onclick: async () => { try { await A.post('/feedback', { message: msg.value, page: location.hash }); toast('Thanks — sent'); close(); } catch (e) { err.textContent = e.message; } } }, 'Send')] });
}

function shell(route) {
  const items = navItems();
  const head = route.split('/')[0] === 'person' ? (state.me && state.me.roles.admin ? 'admin' : 'me') : route.split('/')[0];
  const cur = items.find(([r]) => r.split('/')[0] === head);
  const me = state.me;
  const bar = h('header', { class: 'topbar noprint' },
    h('a', { class: 'brand', href: '#/' }, '🎯 ', h('span', null, state.programName)),
    h('nav', { class: 'tabs', 'aria-label': 'Main' }, items.map(([r, label]) => h('a', { href: '#/' + r, 'aria-current': cur && cur[0] === r ? 'page' : null }, label))),
    me && h('div', { class: 'userbox' },
      h('button', { class: 'btn light small', onclick: accountDialog }, me.name.split(' ')[0]),
      h('button', { class: 'btn light small', onclick: feedbackDialog }, 'Feedback'),
      h('button', { class: 'btn light small', onclick: async () => { await A.post('/auth/logout'); state.me = null; await refreshMe(); navigate('#/login'); } }, 'Sign out')));
  const main = h('main', { id: 'main', tabindex: '-1' });
  const app = document.getElementById('app'); clear(app); app.append(bar, main);
  return main;
}

let renderToken = 0;
export async function render() {
  const token = ++renderToken;
  const parts = (location.hash.replace(/^#\/?/, '') || defaultRoute()).split('/');
  if (!location.hash) { history.replaceState(null, '', '#/' + parts.join('/')); }
  const name = parts[0], params = parts.slice(1);
  const needsAuth = !['login', 'signup'].includes(name) && !(name === 'board' && state.publicBoard);
  if (needsAuth && !state.me) { location.hash = '#/login'; return; }
  if (!views[name]) { location.hash = '#/' + defaultRoute(); return; }
  const main = shell(parts.join('/'));
  main.append(h('p', { class: 'loading' }, 'Loading…'));
  try {
    const view = await views[name]();
    const holder = h('div');
    await view(holder, params);
    if (token !== renderToken) return;
    clear(main).append(...holder.childNodes);
    main.focus({ preventScroll: true });
  } catch (e) {
    if (token !== renderToken) return;
    if (e.status === 401) { state.me = null; await refreshMe(); location.hash = '#/login'; return; }
    clear(main).append(h('div', { class: 'card' }, h('h1', null, 'Something went wrong'), h('p', { class: 'error' }, e.message), h('button', { class: 'btn', onclick: render }, 'Try again')));
  }
}

window.addEventListener('hashchange', render);
(async () => { try { await refreshMe(); } catch { /* offline: show login */ } render(); })();
