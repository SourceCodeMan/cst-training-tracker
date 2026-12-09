import { h, toast } from '../util.js';
import * as A from '../api.js';
import { refreshMe, navigate, state } from '../main.js';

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
  async (v) => { await A.post('/auth/login', v); await refreshMe(); navigate('#/'); },
  h('p', { class: 'muted', style: 'margin-top:1rem' }, 'New here? ', h('a', { href: '#/signup' }, 'Create an account'), '.')));
}

export function signup(el) {
  el.append(form('Create your account', [
    field('Your name', 'name', { autocomplete: 'name', required: true }),
    field('Email', 'email', { type: 'email', autocomplete: 'username', inputmode: 'email', required: true }),
    field('Password (8+ characters)', 'password', { type: 'password', autocomplete: 'new-password', required: true }),
    h('label', { class: 'field' }, h('span', null, 'Church join code or personal code (optional)'), h('input', { name: 'code', autocapitalize: 'characters', autocomplete: 'off', placeholder: 'e.g. K7F2QX' }),
      h('span', { class: 'muted small', style: 'font-weight:400;margin-top:.25rem' }, 'Your church admin can give you this. Leave blank to join a church later.'))], 'Create account',
  async (v) => {
    const r = await A.post('/auth/signup', v);
    await refreshMe();
    navigate('#/');
    if (r.warning) toast(r.warning, true);
  },
  h('p', { class: 'muted', style: 'margin-top:1rem' }, 'Already have an account? ', h('a', { href: '#/login' }, 'Sign in'), '.')));
}
