// Tiny DOM helpers. Everything goes through textContent / properties, never innerHTML,
// so user-supplied names can't inject markup.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  const add = (c) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

export function toast(msg, isErr = false) {
  const t = h('div', { class: 'toast' + (isErr ? ' err' : '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), isErr ? 6000 : 2800);
}

export function modal(title, body, { actions } = {}) {
  const bg = h('div', { class: 'modal-bg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  const close = () => bg.remove();
  const box = h('div', { class: 'modal' }, h('h2', { style: 'margin-top:0' }, title), body, h('div', { class: 'row end', style: 'margin-top:1rem' }, actions ? actions(close) : h('button', { class: 'btn secondary', onclick: close }, 'Close')));
  bg.append(box);
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  document.body.append(bg);
  const first = box.querySelector('input,select,textarea,button');
  if (first) first.focus();
  return close;
}
export function confirmDialog(message, okLabel = 'Delete') {
  return new Promise((resolve) => {
    modal('Are you sure?', h('p', null, message), { actions: (close) => [
      h('button', { class: 'btn secondary', onclick: () => { close(); resolve(false); } }, 'Cancel'),
      h('button', { class: 'btn danger', onclick: () => { close(); resolve(true); } }, okLabel)] });
  });
}

export const nPeople = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
export const fmtTime = (v) => (v == null ? '' : Number(v).toFixed(2));
export function fmtValue(item, best) {
  if (!best) return '';
  if (item.kind === 'check') return 'X';
  if (item.kind === 'pair') return best.value2 != null ? `${best.value}/${best.value2}` : `${best.value}`;
  return fmtTime(best.value);
}
export const fmtGoal = (item, g) => (!g ? '' : item.kind === 'pair' ? (g.value2 != null ? `${g.value}/${g.value2}` : `${g.value}`) : fmtTime(g.value));
export const fmtDate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${+m}/${+d}/${y}`; };
export const utcDate = (s) => new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') ? '' : 'Z'));
export const fmtWhen = (s) => utcDate(s).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const groupClass = (key) => ({ ro_attend: 'th-ro', ro_target: 'th-ro', four_corners: 'th-g2', a2: 'th-g3', a3: 'th-g3', a2p1: 'th-g3', h3: 'th-g3', cc_qual: 'th-g4', fast: 'th-g5' }[key] || 'th-info');

/** Class times: "18:00" -> "6:00 PM"; "2030-01-08" -> "Tue, Jan 8". */
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function fmtClock(hhmm) {
  if (!hhmm) return '';
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, hh, mm).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function fmtDay(ymd) {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
