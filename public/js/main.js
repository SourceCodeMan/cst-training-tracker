import { h, clear, toast, modal } from './util.js';
import * as A from './api.js';
import { siteFooter } from './views/legal.js';

// state.me is the account as the app shows it (narrowed to the "Viewing as" role); state.realMe is everything they hold.
export const state = { me: null, realMe: null, programName: 'RangeLogix', emailReset: false };

const views = {
  home: () => import('./views/marketing.js').then((m) => m.homePage),
  pricing: () => import('./views/marketing.js').then((m) => m.pricingPage),
  login: () => import('./views/auth.js').then((m) => m.login),
  signup: () => import('./views/auth.js').then((m) => m.signup),
  me: () => import('./views/person.js').then((m) => m.myScores),
  person: () => import('./views/person.js').then((m) => m.personPage),
  board: () => import('./views/board.js').then((m) => m.teamBoard),
  sessions: () => import('./views/sessions.js').then((m) => m.sessionsPage),
  church: () => import('./views/church.js').then((m) => m.churchPage),
  range: () => import('./views/range.js').then((m) => m.rangePage),
  admin: () => import('./views/admin.js').then((m) => m.adminPage),
  tracker: () => import('./views/tracker.js').then((m) => m.trackerPage),
  forgot: () => import('./views/auth.js').then((m) => m.forgotPassword),
  reset: () => import('./views/auth.js').then((m) => m.resetPassword),
  kiosk: () => import('./views/board.js').then((m) => m.kioskBoard),
  privacy: () => import('./views/legal.js').then((m) => m.privacyPage),
  terms: () => import('./views/legal.js').then((m) => m.termsPage),
  disclaimer: () => import('./views/legal.js').then((m) => m.disclaimerPage),
};

const ME_KEY = 'cst_me_v1';
// Set when someone signs out with no signal: the server still has their session until we can tell it.
const LOGOUT_KEY = 'cst_logout_pending';
export const clearPendingLogout = () => { try { localStorage.removeItem(LOGOUT_KEY); } catch { /* ignore */ } };
async function finishPendingLogout() {
  if (!localStorage.getItem(LOGOUT_KEY)) return;
  await A.post('/auth/logout'); // throws while still offline, so nobody is shown as signed in
  clearPendingLogout();
}
export async function refreshMe() {
  let r;
  try {
    await finishPendingLogout();
    r = await A.get('/auth/me');
    if (r.user) localStorage.setItem(ME_KEY, JSON.stringify(r)); else localStorage.removeItem(ME_KEY);
  } catch (e) {
    // Offline: carry on as the last signed-in user so the range page still opens.
    if (!e.offline) throw e;
    r = JSON.parse(localStorage.getItem(ME_KEY) || 'null');
    if (!r) throw e;
    state.offline = true;
  }
  setMe(r.user); state.programName = r.programName || state.programName; state.emailReset = !!r.emailReset;
  document.title = state.programName;
}

/* ---------- "Viewing as": act in one role at a time ---------- */

const ROLE_LABELS = { admin: 'Admin', instructor: 'Instructor', leader: 'Organization leader', officer: 'Range officer', shooter: 'My practice', all: 'All my roles' };

/** The roles this account actually holds, in the order the switcher lists them. */
export function heldRoles(me) {
  if (!me) return [];
  const out = [];
  // The admin is staff on every session by virtue of being admin; that alone doesn't make them an instructor or range officer.
  const staffAs = (role) => !me.roles.admin && (me.sessions || []).some((x) => x.role === role);
  if (me.roles.admin) out.push('admin');
  if (me.roles.ownInstructor || staffAs('instructor')) out.push('instructor');
  if (me.roles.orgAdminOf.length) out.push('leader');
  if (staffAs('officer')) out.push('officer');
  // Personal practice (Shot Tracker and saved targets) belongs to every account, with no class, session or
  // organization needed. It is the individual side of the app, separate from classroom training.
  out.push('shooter');
  return out;
}

/** Choices for the switcher: an admin's Admin view already shows everything; anyone else gets "All my roles". */
export function viewChoices(me) {
  const held = heldRoles(me);
  // Only people who run things (admin, instructor, organization leader) switch views. Shooters and range
  // officers just see everything they have.
  if (held.length < 2 || !held.some((r) => ['admin', 'instructor', 'leader'].includes(r))) return [];
  return me.roles.admin ? held : ['all', ...held];
}

/** The role being viewed right now ('all' or 'admin' mean everything they hold). */
export function currentView(me) {
  const choices = viewChoices(me);
  return me && choices.includes(me.viewRole) ? me.viewRole : (choices[0] || 'all');
}

/** The account narrowed to one role. Only what the app shows changes; the server still checks real roles. */
export function applyView(me) {
  const view = currentView(me);
  if (!me || view === 'all' || view === 'admin') return me;
  const none = { ...me.roles, admin: false, instructor: false, ownInstructor: false, scorer: false, orgAdminOf: [], participant: false };
  const asRole = (role) => (me.sessions || []).map((x) => ({ ...x, role: x.role === 'instructor' || x.role === 'officer' ? role : x.role }));
  // My practice: personal tools, plus their own class scores if they are on a roster.
  if (view === 'shooter') return { ...me, personal: true, roles: { ...none, participant: me.roles.participant }, sessions: asRole('member') };
  if (view === 'leader') return { ...me, focused: true, roles: { ...none, orgAdminOf: me.roles.orgAdminOf }, sessions: asRole('member') };
  if (view === 'officer') return { ...me, focused: true, roles: { ...none, scorer: true }, sessions: asRole('officer') };
  if (view === 'instructor') return { ...me, focused: true, roles: { ...none, instructor: true, ownInstructor: me.roles.ownInstructor, scorer: true },
    sessions: (me.sessions || []).map((x) => ({ ...x, role: x.role === 'officer' ? 'member' : x.role })) };
  return me;
}

function setMe(user) { state.realMe = user || null; state.me = user ? applyView(user) : null; }

/** Switch the role being viewed, remember it on the account, and open that role's home page. */
export async function switchView(role) {
  const real = state.realMe;
  if (!real) return;
  const saved = role === 'all' || (role === 'admin' && real.roles.admin) ? null : role;
  real.viewRole = saved;
  setMe(real);
  try { const c = JSON.parse(localStorage.getItem(ME_KEY) || 'null'); if (c && c.user) { c.user.viewRole = saved; localStorage.setItem(ME_KEY, JSON.stringify(c)); } } catch { /* ignore */ }
  A.post('/auth/view-role', { role: saved }).catch(() => { /* offline: kept on this device until next sign-in */ });
  toast('Viewing as ' + ROLE_LABELS[role]);
  navigate('#/' + defaultRoute());
}

function viewSwitcher(cls) {
  const me = state.realMe, choices = viewChoices(me);
  if (!choices.length) return null;
  const cur = currentView(me);
  const sel = h('select', { class: 'view-as', 'aria-label': 'Viewing as', onchange: () => switchView(sel.value) },
    choices.map((c) => h('option', { value: c, selected: c === cur }, ROLE_LABELS[c])));
  return h('label', { class: cls || 'view-as-box', title: 'Pick the role you are acting in right now. It changes what you see, not what you are allowed to do.' },
    h('span', null, 'Viewing as'), sel);
}

export const navigate = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

function defaultRoute() {
  const me = state.me;
  if (!me) return 'home';
  const view = currentView(state.realMe);
  if (view === 'shooter') return 'tracker';
  if (view === 'officer') return 'range';
  if (runsSessions(me) && !me.roles.admin) return 'sessions';
  if (me.roles.participant) return 'me';
  if (me.roles.orgAdminOf.length) return 'church/' + me.roles.orgAdminOf[0].id;
  if (me.roles.admin || me.roles.scorer) return 'range';
  return 'me';
}

/** Instructors, their delegates and co-instructors, and the program admin run sessions. */
export const runsSessions = (me) => !!me && (me.roles.admin || me.roles.instructor || (me.sessions || []).some((x) => x.role === 'instructor'));

function navItems(me = state.me) {
  const items = [];
  if (!me) {
    items.push(['home', 'Home'], ['pricing', 'Pricing'], ['login', 'Sign in'], ['signup', 'Create account']);
    return items;
  }
  if (me.roles.participant) items.push(['me', 'My Scores']);
  if (runsSessions(me)) items.push(['sessions', 'Sessions']);
  // Everyone sees the board, even with no class yet: an empty board shows what a class would add.
  if (me.boardVisible || !me.focused) items.push(['board', 'Team Board']);
  if (me.roles.orgAdminOf.length) items.push(['church/' + me.roles.orgAdminOf[0].id, me.roles.orgAdminOf.length > 1 ? 'My Organizations' : 'My Organization']);
  if (me.roles.admin || me.roles.scorer) items.push(['range', 'Range Entry']);
  // Personal practice is for every account; only the focused staff views (instructor, leader, range officer) leave it out.
  if (!me.focused) items.push(['tracker', 'Shot Tracker']); // meant for the paid individual plan
  if (me.roles.admin) items.push(['admin', 'Admin']);
  return items;
}

function accountDialog() {
  const me = state.realMe;
  const cur = h('input', { type: 'password', autocomplete: 'current-password' }), nxt = h('input', { type: 'password', autocomplete: 'new-password' });
  const err = h('div', { class: 'error', role: 'alert' });
  const delPw = h('input', { type: 'password', placeholder: 'Your password', 'aria-label': 'Password to confirm deletion', style: 'flex:1' });
  const body = h('div', null,
    h('p', { class: 'muted' }, `${me.name} — ${me.email}`),
    h('p', null, [me.roles.participant && h('span', { class: 'badge' }, 'Participant'), ' ', me.roles.orgAdminOf.length > 0 && h('span', { class: 'badge' }, 'Organization admin'), ' ', runsSessions(me) && h('span', { class: 'badge' }, 'Instructor'), ' ', me.roles.scorer && !runsSessions(me) && h('span', { class: 'badge' }, 'Range officer'), ' ', me.roles.admin && h('span', { class: 'badge' }, 'Admin')]),
    !me.roles.participant && h('button', { class: 'btn secondary', onclick: async () => { await A.post('/auth/participant'); await refreshMe(); toast('You now have a My Scores page'); document.querySelector('.modal-bg')?.remove(); navigate('#/me'); } }, 'Add me as a participant'),
    me.roles.participant && !me.person.org && h('div', { style: 'margin-top:1rem' }, h('h3', null, 'Join your organization'), joinRow(() => document.querySelector('.modal-bg')?.remove())),
    viewChoices(me).length > 0 && h('div', { style: 'margin-top:1rem' }, viewSwitcher('field view-as-field'),
      h('p', { class: 'small muted', style: 'margin:.2rem 0 0' }, 'Pick the role you are acting in right now, for example My practice when you just want to go shoot on your own. It changes what you see, not what you are allowed to do.')),
    rolesCard(me),
    h('h3', { style: 'margin-top:1rem' }, 'Change password'),
    h('label', { class: 'field' }, h('span', null, 'Current password'), cur),
    h('label', { class: 'field' }, h('span', null, 'New password (8+ characters)'), nxt), err,
    h('details', { style: 'margin-top:1rem' }, h('summary', { class: 'muted', style: 'min-height:44px;display:flex;align-items:center;cursor:pointer' }, 'Delete my account'),
      h('p', { class: 'small muted' }, 'This removes your login. Your training records stay with the program so your organization keeps its history.'),
      h('div', { class: 'row' }, delPw, h('button', { class: 'btn danger', onclick: async () => { try { await A.post('/auth/delete-account', { password: delPw.value }); await clearDeviceData(); location.hash = '#/login'; location.reload(); } catch (e) { err.textContent = e.message; } } }, 'Delete'))));
  modal('Account', body, { actions: (close) => [h('button', { class: 'btn secondary', onclick: close }, 'Close'),
    h('button', { class: 'btn', onclick: async () => { err.textContent = ''; try { await A.post('/auth/password', { current: cur.value, next: nxt.value }); toast('Password changed'); close(); } catch (e) { err.textContent = e.message; } } }, 'Change password')] });
}

/** How roles work, and the self-serve ways to get one. */
function rolesCard(me) {
  const closeAnd = async (msg, hash) => { await refreshMe(); document.querySelector('.modal-bg')?.remove(); toast(msg); navigate(hash); };
  const orgName = h('input', { placeholder: 'Organization name', 'aria-label': 'New organization name', style: 'flex:1' });
  const biz = h('input', { placeholder: 'Your training business (optional)', 'aria-label': 'Training business name', style: 'flex:1' });
  return h('details', { class: 'roles-help', style: 'margin-top:1rem' }, h('summary', { style: 'min-height:44px;display:flex;align-items:center;cursor:pointer;font-weight:600' }, 'Roles: instructor, organization leader, shooter'),
    h('ul', { class: 'small', style: 'margin:.3rem 0 .8rem;padding-left:1.1rem' },
      h('li', null, h('strong', null, 'Instructor: '), 'runs training sessions. Adds organizations and individuals to them, sets the classes, sees everyone in their sessions, and can add a delegate and range officers.'),
      h('li', null, h('strong', null, 'Organization leader: '), 'sets up the organization, adds its people, and sees their scores. Sees other organizations only in a session they share.'),
      h('li', null, h('strong', null, 'Shooter: '), 'free. Joins sessions through their organization, or on their own when an instructor adds them.')),
    h('div', { class: 'row' }, orgName, h('button', { class: 'btn secondary', onclick: async () => {
      try { const r = await A.post('/auth/start-org', { name: orgName.value }); await closeAnd('Your organization is set up. Share the join code with your members.', '#/church/' + r.org_id + '/settings'); } catch (e) { toast(e.message, true); }
    } }, 'Start an organization')),
    !me.roles.instructor && h('div', { class: 'row', style: 'margin-top:.5rem' }, biz, h('button', { class: 'btn secondary', onclick: async () => {
      try { await A.post('/auth/instructor', { business_name: biz.value }); await closeAnd('You\u2019re an instructor. Create your first session.', '#/sessions'); } catch (e) { toast(e.message, true); }
    } }, 'Become an instructor')));
}

/** Code box + button that puts the signed-in participant on a church roster. */
export function joinRow(after) {
  const code = h('input', { placeholder: 'Organization join code', 'aria-label': 'Organization join code', autocapitalize: 'characters', style: 'flex:1' });
  return h('div', { class: 'row' }, code, h('button', { class: 'btn', onclick: async () => {
    try { await A.post('/auth/join', { code: code.value }); await refreshMe(); toast('You joined ' + state.me.person.org.name); after && after(); render(); } catch (e) { toast(e.message, true); }
  } }, 'Join'));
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
    h('a', { class: 'brand', href: '#/' }, me && me.brand ? h('img', { class: 'church-logo', src: me.brand.logo_url, alt: me.brand.name + ' logo' }) : h('img', { class: 'app-mark', src: '/icon.svg', alt: '', width: 36, height: 36 }), h('span', null, state.programName)),
    h('nav', { class: 'tabs', 'aria-label': 'Main' }, items.map(([r, label]) => h('a', { href: '#/' + r, 'aria-current': cur && cur[0] === r ? 'page' : null }, label))),
    me && h('div', { class: 'userbox' },
      viewSwitcher(),
      h('button', { class: 'btn light small', onclick: accountDialog }, me.name.split(' ')[0]),
      h('button', { class: 'btn light small', onclick: feedbackDialog }, 'Feedback'),
      h('button', { class: 'btn light small', onclick: signOut }, 'Sign out')));
  const main = h('main', { id: 'main', tabindex: '-1' });
  const app = document.getElementById('app'); clear(app); app.append(bar, main, siteFooter());
  return main;
}

// Don't leave anyone's data on a shared tablet. Range entries still waiting to sync are kept.
async function clearDeviceData() {
  localStorage.removeItem(ME_KEY);
  if (!window.caches) return;
  // Drop saved API data (people, scores, the account) but keep the app itself so it still opens offline.
  for (const k of await caches.keys()) {
    if (!/^(cst|rangelogix)-v\d+$/.test(k)) continue;
    const c = await caches.open(k);
    for (const req of await c.keys()) if (new URL(req.url).pathname.startsWith('/api/')) await c.delete(req);
  }
}

async function signOut() {
  try { await A.post('/auth/logout'); clearPendingLogout(); }
  catch (e) {
    if (!e.offline) { toast('Could not sign out. Try again.', true); return; }
    localStorage.setItem(LOGOUT_KEY, '1'); // finish with the server once the signal is back
    toast('Signed out on this tablet. It will finish signing out when the signal is back.');
  }
  await clearDeviceData();
  setMe(null); state.offline = false;
  navigate('#/login');
}

let renderToken = 0;
export async function render() {
  const token = ++renderToken;
  const parts = (location.hash.replace(/^#\/?/, '') || defaultRoute()).split('/');
  if (!location.hash) { history.replaceState(null, '', '#/' + parts.join('/')); }
  const name = parts[0], params = parts.slice(1);
  const needsAuth = !['home', 'pricing', 'login', 'signup', 'forgot', 'reset', 'privacy', 'terms', 'disclaimer'].includes(name);
  if (needsAuth && !state.me) { location.hash = '#/login'; return; }
  if (!views[name]) { location.hash = '#/' + defaultRoute(); return; }
  // A page that belongs to another of their roles: go to this role's home instead of showing "not allowed".
  if (state.me && ['admin', 'range', 'sessions'].includes(name) && !navItems().some(([r]) => r === name) && navItems(state.realMe).some(([r]) => r === name)) { location.hash = '#/' + defaultRoute(); return; }
  const main = shell(parts.join('/'));
  document.body.classList.toggle('kiosk', name === 'kiosk');
  main.before(h('div', { id: 'offline-banner', class: 'queue noprint', style: 'margin:0;border-radius:0', role: 'status' }, 'Offline \u2014 showing the last data this tablet saw. Range entries will sync when the connection is back.'));
  updateBanner();
  main.append(h('p', { class: 'loading' }, 'Loading…'));
  try {
    const view = await views[name]();
    const holder = h('div');
    await view(holder, params);
    if (token !== renderToken) return;
    clear(main).append(...holder.childNodes);
    updateBanner();
    main.focus({ preventScroll: true });
  } catch (e) {
    if (token !== renderToken) return;
    if (e.status === 401) { setMe(null); await refreshMe(); location.hash = '#/login'; return; }
    clear(main).append(h('div', { class: 'card' }, h('h1', null, 'Something went wrong'), h('p', { class: 'error' }, e.message), h('button', { class: 'btn', onclick: render }, 'Try again')));
  }
}

window.addEventListener('hashchange', render);
(async () => { try { await refreshMe(); } catch { /* offline: show login */ } render(); })();
function updateBanner() {
  const b = document.getElementById('offline-banner');
  if (b) b.hidden = !(state.offline || globalThis.cstOffline || !navigator.onLine);
}
// Connection changes only flip the banner. Re-drawing the page here would wipe a score half-typed at the range.
window.addEventListener('offline', updateBanner);
window.addEventListener('online', () => {
  const wasStale = state.offline || globalThis.cstOffline;
  state.offline = false; globalThis.cstOffline = false; updateBanner();
  const route = location.hash.replace(/^#\/?/, '').split('/')[0];
  // Range Entry syncs its own queue; other screens showing saved data reload so it is replaced with live data.
  // Screens that were live are left alone, so nothing half-typed is lost.
  if (wasStale && route !== 'range') refreshMe().then(render).catch(() => {});
  else refreshMe().catch(() => {});
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  navigator.serviceWorker.register('/sw.js').catch(() => { /* offline support is a bonus, not a requirement */ });
}
