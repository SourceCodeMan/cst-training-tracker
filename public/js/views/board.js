import { h, clear, toast, nPeople, fmtValue, fmtGoal, fmtTime, fmtDate, groupClass, debounce } from '../util.js';
import * as A from '../api.js';

const SUBTITLE = { ro_attend: 'attended', ro_target: 'on target / A-zone', a2: '2 body · 20 rds', a3: '3 body · 30 rds', a2p1: '2 body 1 head · 30 rds', h3: '3 head · 30 rds', cc_qual: 'on target / A-zone', fast: '2 head, reload, 4 body', four_corners: 'qual course' };

/**
 * The scoreboard: one row per person, one column per course, best score in each cell.
 * opts: { sort, dir, onSort(key), orgGoalsEditable, orgId, search }
 */
export function boardTable(data, opts = {}) {
  const { items, rows, summary } = data;
  const showCwp = !opts.hidePermits && rows.some((r) => r.cwp_exp !== undefined);
  const showOrg = data.scope.type === 'team';
  const q = (opts.search || '').trim().toLowerCase();
  const shown = q ? rows.filter((r) => r.name.toLowerCase().includes(q) || (r.org_name || '').toLowerCase().includes(q)) : rows;

  const th = (label, key, cls, sub) => {
    const active = opts.sort === key;
    return h('th', { class: cls, scope: 'col', 'aria-sort': active ? (opts.dir === 'desc' ? 'descending' : 'ascending') : 'none' },
      h('button', { type: 'button', onclick: () => opts.onSort && opts.onSort(key), title: 'Sort by ' + label }, label, active ? (opts.dir === 'desc' ? ' ▼' : ' ▲') : '', sub && h('small', null, sub)));
  };
  const head = h('tr', null, th('Name', 'name', 'name th-info'), showOrg && th('Organization', 'org', 'th-info'), showCwp && th('SC CWP', 'cwp', 'th-info', 'expires'),
    items.map((it) => th(it.name, it.key, groupClass(it.key), SUBTITLE[it.key])));

  const body = shown.map((r) => h('tr', { class: r.mine ? 'mine' : '' },
    h('td', { class: 'name' }, opts.nameLink ? h('a', { href: opts.nameLink(r), style: 'color:inherit' }, r.name) : r.name),
    showOrg && h('td', { class: 'org' }, r.org_name || 'Independent'),
    showCwp && h('td', { class: r.cwp_status === 'expired' ? 'cwp-expired' : r.cwp_status === 'expiring' ? 'cwp-expiring' : '', title: r.cwp_status === 'expired' ? 'Permit expired' : r.cwp_status === 'expiring' ? 'Permit expires soon' : '' }, r.cwp_exp ? fmtDate(r.cwp_exp) : '', r.cwp_status === 'expired' ? ' \u26A0 expired' : r.cwp_status === 'expiring' ? ' \u26A0' : ''),
    items.map((it) => cell(it, r.cells[it.key], data.scope.type))));
  if (!shown.length) body.push(h('tr', null, h('td', { colspan: 2 + items.length, class: 'muted' }, rows.length ? 'No one matches that search.' : 'No one yet.')));

  const colspanBefore = 1 + (showOrg ? 1 : 0) + (showCwp ? 1 : 0);
  const foot = [];
  if (opts.orgGoalsEditable) foot.push(goalRow(data, opts, colspanBefore));
  foot.push(h('tr', null, h('th', { colspan: colspanBefore, scope: 'row', style: 'text-align:left' }, 'Completed'), items.map((it) => h('td', null, `${summary[it.key].withResult}/${summary[it.key].total}`))));
  foot.push(h('tr', null, h('th', { colspan: colspanBefore, scope: 'row', style: 'text-align:left' }, 'Qualified'), items.map((it) => h('td', null, it.kind === 'check' ? '' : `${summary[it.key].passing}`))));
  foot.push(h('tr', null, h('th', { colspan: colspanBefore, scope: 'row', style: 'text-align:left' }, 'Average'), items.map((it) => h('td', null, summary[it.key].avg == null ? '' : it.kind === 'time' ? fmtTime(summary[it.key].avg) : summary[it.key].avg.toFixed(1)))));
  if (data.scope.type === 'org') foot.push(h('tr', null, h('th', { colspan: colspanBefore, scope: 'row', style: 'text-align:left' }, 'Meeting organization goal'),
    items.map((it) => h('td', null, summary[it.key].goal ? `${summary[it.key].meetingGoal}/${summary[it.key].total}` : ''))));

  return h('div', { class: 'boardwrap' }, h('table', { class: 'board' }, h('thead', null, head), h('tbody', null, body), h('tfoot', null, foot)));
}

// Which goal to annotate a cell with: the person's own goal; on a church page, the church goal otherwise.
function goalFor(c, scope) {
  if (c.goal) return { goal: c.goal, met: c.goalMet };
  if (scope === 'org' && c.orgGoal) return { goal: c.orgGoal, met: c.orgGoalMet, church: true };
  return null;
}
function cell(it, c, scope) {
  const b = c.best, g = goalFor(c, scope);
  const note = g && h('span', { class: 'g ' + (g.met ? 'met' : 'unmet') }, `${g.church ? 'organization ' : ''}goal ${fmtGoal(it, g.goal)}`, g.met ? ' \u2713' : '');
  if (!b) return h('td', { class: 'empty' }, note);
  const cls = c.status || '';
  return h('td', { class: cls, title: c.status === 'perfect' ? 'Perfect' : c.status === 'pass' ? 'Qualified' : '' }, fmtValue(it, b),
    c.status === 'perfect' && h('span', { class: 'mark', 'aria-label': 'perfect' }, '\u2605'), c.status === 'pass' && h('span', { class: 'mark', 'aria-label': 'qualified' }, '\u2713'), note);
}

function goalRow(data, opts, colspanBefore) {
  return h('tr', { class: 'goals noprint' }, h('th', { colspan: colspanBefore, scope: 'row', style: 'text-align:left;background:#fff7dd' }, 'Organization goal'),
    data.items.map((it) => {
      if (it.kind === 'check') return h('td', null);
      const g = data.orgGoals[it.key];
      const a = h('input', { inputmode: 'decimal', value: g ? String(g.value) : '', 'aria-label': `Organization goal for ${it.name}`, placeholder: '—' });
      const b = it.kind === 'pair' ? h('input', { class: 's2', inputmode: 'numeric', value: g && g.value2 != null ? String(g.value2) : '', 'aria-label': `Organization A-zone goal for ${it.name}`, placeholder: 'A' }) : null;
      const save = async () => {
        try { await A.put(`/orgs/${opts.orgId}/goals/${it.key}`, { value: a.value.trim() || null, value2: b ? (b.value.trim() || null) : null }); toast('Organization goal saved'); opts.onChange && opts.onChange(); }
        catch (e) { toast(e.message, true); }
      };
      [a, b].forEach((i) => i && i.addEventListener('change', save));
      return h('td', null, a, b);
    }));
}

export function legend() {
  return h('div', { class: 'legend noprint' }, h('span', null, h('span', { class: 'sw', style: 'background:var(--perfect)' }), 'Perfect ★'), h('span', null, h('span', { class: 'sw', style: 'background:var(--pass)' }), 'Qualified ✓'),
    h('span', { class: 'muted' }, 'Best score per course. Times are seconds (lower is better). Tap a column heading to sort.'));
}

/** Session picker: the sessions this person is part of; "All sessions" for the admin or a church's own leader. */
export function sessionPicker(data, onChange) {
  if (!data.sessions || (!data.sessions.length && !data.canAll)) return h('span');
  return h('select', { 'aria-label': 'Session', style: 'width:auto', onchange: (e) => onChange(e.target.value) },
    data.sessions.map((x) => h('option', { value: x.id, selected: String(x.id) === String(data.session) }, x.name)),
    data.canAll ? h('option', { value: 'all', selected: data.session === 'all' }, 'All sessions') : null);
}

/** Shown instead of a board when someone is in no session yet. */
/** What their board will look like once they train in a class: every course, all blank so far. */
function previewBoard(data, me) {
  const rows = [{ name: me.name + ' (you)', mine: true, org_name: (me.person && me.person.org && me.person.org.name) || null, cells: Object.fromEntries(data.items.map((it) => [it.key, {}])) }];
  return h('div', { class: 'board-preview' },
    h('h2', null, 'Your Team Board'),
    h('p', { class: 'muted' }, 'Once you train in a class, your times and scores fill in here next to everyone in your session. Every blank is a course you haven\u2019t shot with a class yet.'),
    boardTable({ ...data, rows, summary: summarizeRows(rows, data.items), scope: { type: 'team' } }, { hidePermits: true }),
    h('div', { style: 'margin-top:.6rem' }, legend()));
}

export function noSessionCard() {
  const code = h('input', { placeholder: 'Session code (optional)', 'aria-label': 'Session code', autocapitalize: 'characters', style: 'flex:1' });
  return h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, 'You’re not in a class yet'),
    h('p', null, 'Take a class with an instructor to get scored on every course and see how you stack up. You join one when your instructor adds you or your organization. Some instructors also hand out a session code:'),
    h('div', { class: 'row' }, code, h('button', { class: 'btn', onclick: async () => {
      try { await A.post('/sessions/enroll', { code: code.value }); const m = await import('../main.js'); await m.refreshMe(); toast('You joined the session'); m.render(); } catch (e) { toast(e.message, true); }
    } }, 'Join session')));
}

/** Big-screen board for a TV at the range: no controls, refreshes itself every minute. */
export async function kioskBoard(el, params = []) {
  const wrap = h('div');
  let sort = 'a2', dir = 'asc';
  const session = params[0] || '';
  const load = async () => {
    const data = await A.get(`/board?sort=${encodeURIComponent(sort)}&dir=${dir}${session ? '&session=' + session : ''}`);
    clear(wrap).append(h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:.5rem' }, h('h1', { style: 'margin:0' }, `${data.sessionName || ''} \u00B7 ${data.programName}`), h('span', { class: 'muted' }, 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))),
      boardTable(data, { sort, dir, hidePermits: true, onSort: async (k) => { if (sort === k) dir = dir === 'asc' ? 'desc' : 'asc'; else { sort = k; dir = 'asc'; } await load(); } }), h('div', { style: 'margin-top:.5rem' }, legend()));
  };
  await load();
  const t = setInterval(() => { if (!wrap.isConnected) { clearInterval(t); return; } load().catch(() => {}); }, 60000);
  el.append(wrap, h('p', { class: 'noprint small' }, h('a', { href: '#/board' }, 'Exit TV mode')));
}

/** Footer totals for a church-filtered view, the same way the server's summarize() counts them (the team board has no goals). */
function summarizeRows(rows, items) {
  const out = {};
  for (const it of items) {
    const withResult = rows.filter((r) => r.cells[it.key].best);
    const vals = withResult.map((r) => r.cells[it.key].best.value);
    const numeric = (it.kind === 'time' || it.kind === 'pair') && vals.length;
    out[it.key] = { total: rows.length, withResult: withResult.length, passing: withResult.filter((r) => ['pass', 'perfect'].includes(r.cells[it.key].status)).length,
      goal: null, meetingGoal: null, avg: numeric ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100 : null };
  }
  return out;
}

export async function teamBoard(el) {
  const { state } = await import('../main.js');
  const me = state.me;
  // "My church": the leader's organization, else the shooter's own. Program admins and instructors pick from a list instead.
  const mine = me.roles.orgAdminOf[0] || (me.person && me.person.org) || null;
  let sort = 'a2', dir = 'asc', search = '', churchFilter = '', session = '', scope = mine && !me.roles.admin ? 'mine' : 'all';
  const area = h('div'), title = h('h1', { style: 'margin:0' }, 'Team Board'), sub = h('div', { class: 'muted small' }), controls = h('div', { class: 'row noprint', style: 'margin-bottom:.7rem' });
  let data;
  const draw = () => {
    clear(area);
    let view = data;
    if (churchFilter) { const rows = data.rows.filter((r) => (r.org_name || 'Independent') === churchFilter); view = { ...data, rows, summary: summarizeRows(rows, data.items) }; }
    sub.textContent = `${scope === 'mine' ? mine.name + ' only' : 'Everyone in this session'} · sorted by ${(data.items.find((i) => i.key === sort) || { name: sort }).name} · ${nPeople(view.rows.length)}`;
    area.append(boardTable(view, { sort, dir, search, onSort: async (k) => { if (sort === k) dir = dir === 'asc' ? 'desc' : 'asc'; else { sort = k; dir = 'asc'; } await load(); } }));
  };
  const query = () => `sort=${encodeURIComponent(sort)}&dir=${dir}${session ? '&session=' + session : ''}${scope === 'mine' ? '&org=' + mine.id : ''}`;
  async function load() {
    data = await A.get('/board?' + query());
    if (data.session == null && me.roles.instructor) {
      clear(el).append(h('div', { class: 'card' }, h('h1', null, 'Team Board'), h('p', null, 'You have no sessions yet. Create one and add shooters, and everyone\u2019s scores show here.'), h('a', { class: 'btn', href: '#/sessions' }, 'Create a session')));
      return;
    }
    if (data.session == null) { clear(el).append(noSessionCard(), previewBoard(data, me)); return; }
    session = String(data.session);
    title.textContent = `${data.sessionName} · ${data.programName}`;
    const churches = [...new Set(data.rows.map((r) => r.org_name || 'Independent'))].sort();
    if (churchFilter && !churches.includes(churchFilter)) churchFilter = '';
    const seg = (val, label) => h('button', { class: 'btn small ' + (scope === val ? '' : 'secondary'), 'aria-pressed': String(scope === val), onclick: async () => { scope = val; churchFilter = ''; await load(); } }, label);
    controls.replaceChildren(...[h('div', { class: 'grow' }, title, sub),
      mine ? h('div', { class: 'row', role: 'group', 'aria-label': 'Whose scores', style: 'gap:.3rem' }, seg('mine', 'My organization'), seg('all', 'Everyone in session')) : null,
      h('div', { style: 'width:13rem' }, h('input', { type: 'search', placeholder: 'Search name or organization', 'aria-label': 'Search', value: search, oninput: debounce((e) => { search = e.target.value; draw(); }, 150) })),
      scope === 'all' && churches.length > 1 ? h('div', { style: 'width:12rem' }, h('select', { 'aria-label': 'Filter by organization', onchange: (e) => { churchFilter = e.target.value; draw(); } }, h('option', { value: '' }, 'All organizations'), churches.map((c) => h('option', { value: c, selected: c === churchFilter }, c)))) : null,
      sessionPicker(data, async (v) => { session = v; await load(); }),
      h('button', { class: 'btn secondary', onclick: () => { location.href = '/api/board.csv?' + query(); } }, 'Export CSV'), h('button', { class: 'btn secondary', onclick: () => window.print() }, 'Print'), h('a', { class: 'btn secondary', href: '#/kiosk/' + session }, 'TV mode')].filter(Boolean));
    draw();
  }
  el.append(controls, area, h('div', { style: 'margin-top:.6rem' }, legend()));
  await load();
}
