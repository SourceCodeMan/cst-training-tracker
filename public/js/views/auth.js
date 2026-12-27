import { h, toast } from '../util.js';
import * as A from '../api.js';
import { refreshMe, navigate, state, clearPendingLogout } from '../main.js';

function form(title, fields, submitLabel, onSubmit, footer) {
  const err = h('div', { class: 'error', role: 'alert' });
  const btn = h('button', { class: 'btn big', type: 'submit', style: 'width:100%' }, submitLabel);
  const f = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try { await onSubmit(Object.fromEntries(new FormData(f))); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
  } }, fields, err, btn);
  return h('div', { class: 'card narrow' }, h('h1', null, title), f, footer);
}
const field = (label, name, attrs = {}) => h('label', { class: 'field' }, h('span', null, label), h('input', { name, ...attrs }));

export function login(el) {
  el.append(form('Sign in', [
    field('Email', 'email', { type: 'email', autocomplete: 'username', inputmode: 'email', required: true }),
    field('Password', 'password', { type: 'password', autocomplete: 'current-password', required: true })], 'Sign in',
  async (v) => { await A.post('/auth/login', v); clearPendingLogout(); await refreshMe(); navigate('#/'); },
  [h('p', { class: 'muted', style: 'margin-top:1rem' }, 'New here? ', h('a', { href: '#/signup' }, 'Create an account'), '.'),
    state.emailReset ? h('p', null, h('a', { href: '#/forgot' }, 'Forgot your password?'))
      : h('p', { class: 'muted small' }, 'Forgot your password? Ask the program admin for a reset link.')]));
}

/** Ask for a reset link by email. The answer never says whether the account exists. */
export function forgotPassword(el) {
  if (!state.emailReset) { el.append(h('div', { class: 'card narrow' }, h('h1', null, 'Forgot your password?'), h('p', null, 'Ask the program admin for a reset link.'), h('a', { href: '#/login' }, 'Back to sign in'))); return; }
  const card = form('Forgot your password?', [
    h('p', { class: 'muted' }, 'Enter the email you signed up with and we\u2019ll send you a link to choose a new password.'),
    field('Email', 'email', { type: 'email', autocomplete: 'username', inputmode: 'email', required: true })], 'Email me a link',
  async (v) => {
    await A.post('/auth/forgot', v);
    card.replaceChildren(h('h1', null, 'Check your email'), h('p', { role: 'status' }, `If ${v.email.trim()} has an account, a reset link is on its way. It works once and expires in 1 hour.`),
      h('p', { class: 'muted small' }, 'Nothing after a few minutes? Check your spam folder, and that this is the email you signed up with.'), h('a', { href: '#/login' }, 'Back to sign in'));
  }, h('p', { style: 'margin-top:1rem' }, h('a', { href: '#/login' }, 'Back to sign in')));
  el.append(card);
}

const ROLES = [
  ['shooter', 'Shooter', 'Free. Track my scores in the classes I\u2019m in, with or without an organization.'],
  ['leader', 'Organization leader', 'Set up my organization, add our people and see their scores.'],
  ['instructor', 'Instructor', 'Run training sessions: add organizations and shooters, set classes and see everyone\u2019s results.'],
];
export function signup(el) {
  let role = 'shooter';
  const extra = h('div');
  const help = (t) => h('span', { class: 'muted small', style: 'font-weight:400;margin-top:.25rem;display:block' }, t);
  const drawExtra = () => {
    extra.replaceChildren(
      role === 'shooter' ? h('label', { class: 'field' }, h('span', null, 'Organization join code or personal code (optional)'), h('input', { name: 'code', autocapitalize: 'characters', autocomplete: 'off', placeholder: 'e.g. K7F2QX' }),
        help('Your organization leader can give you this. Leave it blank if you don\u2019t have one: an organization or instructor can add you later using the address you sign up with.'))
      : role === 'leader' ? h('label', { class: 'field' }, h('span', null, 'Name of your organization'), h('input', { name: 'org_name', autocomplete: 'organization', required: true, placeholder: 'e.g. Grace Fellowship Safety Team' }),
        help('This creates your organization with you as its leader. You\u2019ll get a join code to share with your members. You are also added to its roster so you can track your own scores.'))
      : h('label', { class: 'field' }, h('span', null, 'Your training business (optional)'), h('input', { name: 'business_name', autocomplete: 'organization', placeholder: 'e.g. Reyes Range Safety' }),
        help('Shown to the organizations and shooters in your sessions. Next you\u2019ll create a session and add organizations to it.')));
  };
  const picker = h('fieldset', { class: 'role-pick' }, h('legend', null, 'I\u2019m signing up as'),
    ROLES.map(([k, label, desc]) => h('label', { class: 'role-opt' },
      h('input', { type: 'radio', name: 'role', value: k, checked: k === role, onchange: () => { role = k; drawExtra(); } }),
      h('span', null, h('strong', null, label), h('span', { class: 'muted small' }, desc)))));
  drawExtra();
  el.append(form('Create your account', [
    picker,
    field('Your name', 'name', { autocomplete: 'name', required: true }),
    field('Email', 'email', { type: 'email', autocomplete: 'username', inputmode: 'email', required: true }),
    field('Password (8+ characters)', 'password', { type: 'password', autocomplete: 'new-password', required: true }),
    extra,
    h('label', { class: 'check terms-ok' }, h('input', { type: 'checkbox', name: 'accept_terms', value: '1', required: true }),
      h('span', null, 'I agree to the ', h('a', { href: '#/terms', target: '_blank' }, 'Terms of Use'), ' and ', h('a', { href: '#/privacy', target: '_blank' }, 'Privacy Policy'),
        ', and I have read the ', h('a', { href: '#/disclaimer', target: '_blank' }, 'Safety Disclaimer'), '.'))], 'Create account',
  async (v) => {
    const r = await A.post('/auth/signup', v); clearPendingLogout();
    await refreshMe();
    const me = state.me;
    if (v.role === 'leader' && me.roles.orgAdminOf.length) { navigate('#/church/' + me.roles.orgAdminOf[0].id + '/settings'); toast('Your organization is set up. Share the join code with your members.'); }
    else if (v.role === 'instructor') { navigate('#/sessions'); toast('You\u2019re an instructor. Create your first session.'); }
    else navigate('#/');
    if (r.warning) toast(r.warning, true);
  },
  h('p', { class: 'muted', style: 'margin-top:1rem' }, 'Already have an account? ', h('a', { href: '#/login' }, 'Sign in'), '.')));
}

export async function resetPassword(el, [token]) {
  let email;
  try { email = (await A.get('/auth/reset/' + encodeURIComponent(token || ''))).email; }
  catch (e) { el.append(h('div', { class: 'card narrow' }, h('h1', null, 'Reset link'), h('p', { class: 'error' }, e.message), state.emailReset ? h('p', null, h('a', { href: '#/forgot' }, 'Send me a new link')) : null, h('a', { href: '#/login' }, 'Back to sign in'))); return; }
  el.append(form('Choose a new password', [
    h('p', { class: 'muted' }, `For ${email}`),
    field('New password (8+ characters)', 'password', { type: 'password', autocomplete: 'new-password', required: true })], 'Save password',
  async (v) => { await A.post('/auth/reset', { token, password: v.password }); clearPendingLogout(); await refreshMe(); toast('Password saved — you are signed in'); navigate('#/'); }));
}
