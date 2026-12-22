'use strict';

const state = { info: null, month: new Date().toISOString().slice(0, 7), currency: 'USD', potIndex: 0, hide: false, dash: null };
try {
  state.currency = localStorage.getItem('pm_currency') === 'NGN' ? 'NGN' : 'USD';
  state.hide = localStorage.getItem('pm_hide') === '1';
} catch {}
let app = document.getElementById('app');

// --- helpers --------------------------------------------------------------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'prime-money' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const ngnRate = () => state.info?.rates?.NGN?.rate || null;
const displayCurrency = () => (state.currency === 'NGN' && ngnRate() ? 'NGN' : 'USD');

function formatAmount(cents, currency, { sign = false } = {}) {
  const value = (cents ?? 0) / 100;
  const text = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: currency === 'NGN' ? 0 : 2,
  }).format(value);
  return sign && value > 0 ? `+${text}` : text;
}

// All amounts from the server are USD cents; convert for display.
function money(usdCents, opts = {}) {
  if (state.hide && !opts.always) return '•••••';
  const cur = displayCurrency();
  return formatAmount(cur === 'NGN' ? (usdCents ?? 0) * ngnRate() : usdCents, cur, opts);
}

const tone = (cents) => (cents > 0 ? 'pos' : cents < 0 ? 'neg' : '');

function monthLabel(month, short = false) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, short ? { month: 'short' } : { month: 'long', year: 'numeric' });
}

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

const formatDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '—');
const formatDateTime = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';

const initials = (name) =>
  String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
// A person's picture, or their initials when they haven't added one.
function avatar(person, cls = '') {
  const name = person?.displayName ?? person?.name ?? '';
  const url = person?.id ? state.info?.avatars?.[person.id] : null;
  return url
    ? `<span class="avatar has-img ${cls}"><img src="${esc(url)}" alt="" loading="lazy"></span>`
    : `<span class="avatar ${cls}">${esc(initials(name))}</span>`;
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function hash(str) {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

const CAT_COLORS = ['#1f4fd1', '#d9a336', '#0f9d58', '#7c5ce6', '#e0703a', '#d9468c', '#0e9fb8', '#5b6b8c'];
const catColor = (name) => CAT_COLORS[hash(name) % CAT_COLORS.length];

const svg = (d, size = 20) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  home: svg('<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>'),
  team: svg('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
  user: svg('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'),
  send: svg('<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/>'),
  card: svg('<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20"/>'),
  bell: svg('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>'),
  logout: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>', 18),
  in: svg('<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>', 18),
  out: svg('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>', 18),
  left: svg('<path d="m15 18-6-6 6-6"/>', 18),
  right: svg('<path d="m9 18 6-6-6-6"/>', 18),
  plus: svg('<path d="M12 5v14"/><path d="M5 12h14"/>', 18),
  x: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', 18),
  check: svg('<path d="M20 6 9 17l-5-5"/>', 12),
  eye: svg('<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>', 16),
  eyeOff: svg('<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22"/>', 16),
  refresh: svg('<path d="M23 4v6h-6"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>', 16),
  copy: svg('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', 15),
  trash: svg('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>', 16),
  receipt: svg('<path d="M4 2v20l3-2 3 2 3-2 3 2 3-2 1 1V2l-1 1-3-2-3 2-3-2-3 2-3-2z"/><path d="M8 7h8M8 11h8M8 15h5"/>', 18),
  upload: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>', 26),
  scout: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6M8 11h6"/>'),
  target: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'),
  mic: svg('<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v5"/>', 18),
  dm: svg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', 18),
  post: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>', 18),
  reply: svg('<path d="M9 17 4 12l5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>', 18),
  bag: svg('<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>', 18),
  spark: svg('<path d="m12 3 1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2z"/>', 18),
  heartSm: svg('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>', 18),
  edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', 16),
  book: svg('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>'),
  download: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>'),
  lock: svg('<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>', 14),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 13),
  image: svg('<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>'),
  flag: svg('<path d="M4 22V4"/><path d="M4 4h12l-2 4 2 4H4"/>'),
  flame: svg('<path d="M12 22c4 0 7-2.7 7-7 0-3-1.6-5.4-3.4-7.4-.4 2-1.6 3.4-3.1 3.9.6-3.3-.8-6.6-3.5-8.5.2 3-1.4 5.1-3 7C4.6 11.6 5 13.4 5 15c0 4.3 3 7 7 7z"/>'),
  todo: svg('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/>'),
  trophy: svg('<path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3"/><path d="M7 5H4v2a3 3 0 0 0 3 3"/>'),
  menu: svg('<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>'),
  megaphone: svg('<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>'),
  inbox: svg('<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>', 28),
  briefcase: svg('<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>', 18),
  heart: svg('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>', 18),
  lock: svg('<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>', 18),
  chart: svg('<path d="M3 3v18h18"/><path d="m7 14 4-4 4 4 5-5"/>', 18),
};

const POT_META = {
  business: { label: 'Business', c1: '#2b5ce6', c2: '#0b1f4d', icon: ICONS.briefcase },
  personal: { label: 'Personal', c1: '#7c5ce6', c2: '#2a1a6e', icon: ICONS.heart },
  savings: { label: 'Savings', c1: '#12a46a', c2: '#064e3b', icon: ICONS.lock },
  investment: { label: 'Investment', c1: '#e0ad3c', c2: '#7a5410', icon: ICONS.chart },
};
const potLabel = (pot) => POT_META[pot]?.label ?? pot;
const potVars = (pot) => `--c1:${POT_META[pot].c1};--c2:${POT_META[pot].c2}`;
const potChip = (pot) => `<span class="pot-chip" style="${potVars(pot)}">${esc(potLabel(pot))}</span>`;
const statusPill = (status) => `<span class="pill ${status}">${esc(status)}</span>`;

function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), Math.max(2800, message.length * 60));
}

// Announcements a member has closed are remembered on their device.
function dismissedIds() {
  try {
    return new Set(JSON.parse(localStorage.getItem('pm_dismissed') || '[]'));
  } catch {
    return new Set();
  }
}
function dismissAnnouncement(id) {
  const ids = dismissedIds();
  ids.add(id);
  try {
    localStorage.setItem('pm_dismissed', JSON.stringify([...ids].slice(-200)));
  } catch {}
}
// Team-wide announcements plus any sent just to this person (the admin's list also has other people's).
const myAnnouncements = () => (state.info?.announcements || []).filter((a) => !a.to || a.to === state.info?.user?.id);
const unseenAnnouncements = () => myAnnouncements().filter((a) => !dismissedIds().has(a.id));

// The admin's latest comment on this member's goals, until they've read it.
const goalCommentId = (c) => `${c.month}:${c.at || c.text}`;
function unreadGoalComment() {
  const c = state.info?.goalComment;
  if (!c) return null;
  try {
    return localStorage.getItem('pm_goal_comment_seen') === goalCommentId(c) ? null : c;
  } catch {
    return c;
  }
}
function markGoalCommentRead() {
  const c = state.info?.goalComment;
  if (!c) return;
  try {
    localStorage.setItem('pm_goal_comment_seen', goalCommentId(c));
  } catch {}
}

// A highlighted comment box, used on the dashboard and the Goals page.
function goalCommentBox({ text, by, at, month }, { banner = false } = {}) {
  return `<div class="goal-comment ${banner ? 'banner-style' : ''}">
    <span class="gc-ico">${ICONS.dm}</span>
    <div class="gc-body">
      <div class="gc-top"><b>${esc(by || 'Your team lead')} commented on your ${esc(monthLabel(month))} goals</b>${at ? `<span>${esc(formatDateTime(at))}</span>` : ''}</div>
      <p>${esc(text)}</p>
      ${banner ? '<div class="gc-actions"><a class="btn small" href="#/goals" id="gc-open">View my goals</a></div>' : ''}
    </div>
    ${banner ? `<button type="button" class="icon-btn flat" id="gc-close" title="Mark as read" aria-label="Mark as read">${ICONS.x}</button>` : ''}
  </div>`;
}

const LEVEL_META = {
  info: { label: 'Announcement', cls: 'info' },
  important: { label: 'Important', cls: 'important' },
  'good news': { label: 'Good news', cls: 'good' },
};

function announcementsHtml() {
  const list = unseenAnnouncements();
  if (!list.length) return '';
  return `<div class="announcements">${list
    .map((a) => {
      const meta = LEVEL_META[a.level] || LEVEL_META.info;
      return `<div class="announce ${meta.cls}">
        <span class="announce-ico">${ICONS.megaphone}</span>
        <div class="announce-body"><div class="announce-top"><b>${a.to ? 'Message for you' : meta.label}</b>${a.to ? '<span class="tag gold">Only you can see this</span>' : ''}<span>${esc(formatDateTime(a.createdAt))}</span></div><p>${esc(a.message)}</p></div>
        <button type="button" class="icon-btn flat" data-dismiss="${esc(a.id)}" title="Dismiss" aria-label="Dismiss">${ICONS.x}</button>
      </div>`;
    })
    .join('')}</div>`;
}

function bindAnnouncements(rerender) {
  app.querySelectorAll('[data-dismiss]').forEach((b) =>
    b.addEventListener('click', () => {
      dismissAnnouncement(b.dataset.dismiss);
      renderShell();
      rerender();
    }),
  );
}

const formData = (form) => Object.fromEntries(new FormData(form).entries());

// Wire a form's submit to an async handler that shows errors inline.
function onSubmit(form, handler) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = form.querySelector('.error');
    const btn = form.querySelector('button[type=submit]');
    if (errEl) errEl.textContent = '';
    if (btn) btn.disabled = true;
    try {
      await handler(formData(form));
    } catch (err) {
      if (errEl) errEl.textContent = err.message;
      else toast(err.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

const inviteLink = (token) => `${location.origin}/#/invite/${token}`;

function monthNav() {
  return `
    <div class="month-nav">
      <button type="button" data-month="-1" aria-label="Previous month">${ICONS.left}</button>
      <span>${esc(monthLabel(state.month))}</span>
      <button type="button" data-month="1" aria-label="Next month">${ICONS.right}</button>
    </div>`;
}

function bindMonthNav(rerender) {
  app.querySelectorAll('[data-month]').forEach((b) =>
    b.addEventListener('click', () => {
      state.month = shiftMonth(state.month, Number(b.dataset.month));
      rerender();
    }),
  );
}

// --- modal ----------------------------------------------------------------

function openModal(title, body, { sheet = false, sticky = false } = {}) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="overlay ${sheet ? 'sheet' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal">
        <div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn flat" data-close aria-label="Close">${ICONS.x}</button></div>
        ${body}
      </div>
    </div>`;
  const overlay = root.firstElementChild;
  const close = () => {
    root.innerHTML = '';
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => e.key === 'Escape' && close();
  document.addEventListener('keydown', onKey);
  // sticky: only the close/cancel buttons close it, so a stray tap can't lose what was typed.
  overlay.addEventListener('click', (e) => {
    if ((e.target === overlay && !sticky) || e.target.closest('[data-close]')) close();
  });
  const first = overlay.querySelector('input, select, textarea');
  if (first) setTimeout(() => first.focus(), 30);
  return { el: overlay.querySelector('.modal'), close };
}

// --- shell & routing ------------------------------------------------------

function setTitle(title, sub = '') {
  document.getElementById('page-title').innerHTML = `${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}`;
}

function currencySwitch() {
  const cur = displayCurrency();
  const noRate = !ngnRate();
  return ['USD', 'NGN']
    .map(
      (c) =>
        `<button type="button" data-cur="${c}" class="${c === cur ? 'on' : ''}" ${c === 'NGN' && noRate ? 'disabled title="No exchange rate yet"' : ''}>${c === 'USD' ? '$ USD' : '₦ NGN'}</button>`,
    )
    .join('');
}

function renderShell() {
  const user = state.info?.user;
  const teamName = state.info?.teamName || 'Prime Team';
  document.getElementById('shell').hidden = !user;
  document.getElementById('public').hidden = Boolean(user);
  app = document.getElementById(user ? 'app' : 'public');
  if (!user) {
    document.title = teamName;
    return;
  }

  const isAdmin = user.role === 'admin';
  const pending = state.info.pendingRequests || 0;
  const route = location.hash || '#/';
  const links = [['#/', 'Dashboard', ICONS.home]];
  if (isAdmin) links.push(['#/team', 'Team', ICONS.team]);
  links.push(['#/requests', 'Requests', ICONS.send, isAdmin ? pending : 0]);
  links.push(['#/scouting', 'Daily metrics', ICONS.scout]);
  links.push(['#/goals', 'Goals', ICONS.target]);
  links.push(['#/whys', 'My whys', ICONS.flame]);
  links.push(['#/podcast', 'Podcast', ICONS.mic]);
  links.push(['#/todo', 'To-do list', ICONS.todo]);
  links.push(['#/incentives', 'Incentives', ICONS.trophy]);
  links.push(['#/library', 'Library', ICONS.book]);
  links.push(['#/account', 'Account', ICONS.user]);
  document.getElementById('nav').innerHTML = links
    .map(([href, text, icon, badge]) => {
      const active = href === '#/' ? route === '#/' : route.startsWith(href);
      return `<a href="${href}" class="${active ? 'active' : ''}">${icon}<span>${text}</span>${badge ? `<span class="badge">${badge}</span>` : ''}</a>`;
    })
    .join('');

  document.getElementById('currency').innerHTML = currencySwitch();
  let mobileCur = document.querySelector('.topbar .mobile-cur');
  if (!mobileCur) {
    mobileCur = document.createElement('div');
    mobileCur.className = 'seg mobile-cur';
    document.querySelector('.topbar-right').prepend(mobileCur);
  }
  mobileCur.innerHTML = currencySwitch();

  // Bell: pending requests for the admin, unread announcements for members.
  const bell = document.getElementById('bell');
  const unread = isAdmin ? pending : unseenAnnouncements().length + (unreadGoalComment() ? 1 : 0);
  bell.href = isAdmin ? '#/requests' : '#/';
  bell.setAttribute('aria-label', isAdmin ? 'Fund requests' : 'Announcements');
  bell.innerHTML = `${ICONS.bell}${unread ? `<span class="badge">${unread}</span>` : ''}`;
  document.getElementById('avatar').innerHTML = avatar(user);
  document.getElementById('logout').innerHTML = ICONS.logout;
  // A red dot on the menu button when something inside is waiting (e.g. fund requests).
  const waiting = isAdmin ? pending : unseenAnnouncements().length + (unreadGoalComment() ? 1 : 0);
  document.getElementById('menu-btn').innerHTML = `${ICONS.menu}${waiting ? '<span class="menu-dot"></span>' : ''}`;
  document.getElementById('menu-close').innerHTML = ICONS.x;
  document.getElementById('drawer-logout').innerHTML = `${ICONS.logout}<span>Log out</span>`;
  document.title = (isAdmin && pending ? `(${pending}) ` : '') + teamName;
  renderWidget();
}

// Sidebar "Available" box, like a card balance.
function renderWidget() {
  const el = document.getElementById('side-widget');
  const pots = state.dash?.pots;
  if (!pots) {
    el.hidden = true;
    // Fill it in the background so every page shows the balance.
    if (state.info?.user && !renderWidget.loading) {
      renderWidget.loading = api(`/api/me/dashboard?month=${state.month}`)
        .then((d) => {
          state.dash = d;
          renderWidget();
        })
        .catch(() => {})
        .finally(() => (renderWidget.loading = null));
    }
    return;
  }
  el.hidden = false;
  const available = pots.reduce((s, p) => s + p.available, 0);
  const allocated = pots.reduce((s, p) => s + p.allocated, 0);
  const pct = allocated > 0 ? Math.max(0, Math.min(100, (available / allocated) * 100)) : 0;
  el.innerHTML = `
    <div class="lbl">Available</div>
    <div class="big ${available < 0 ? 'neg' : ''}">${money(available)}</div>
    <div class="of">of ${money(allocated)} received</div>
    <div class="bar"><div style="width:${pct}%"></div></div>
    <a class="btn small block" href="#/requests/new">Request funds ${ICONS.right}</a>`;
}

document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-cur]')?.dataset.cur;
  if (c && c !== state.currency && !e.target.closest('[data-cur]').disabled) {
    state.currency = c;
    try {
      localStorage.setItem('pm_currency', c);
    } catch {}
    route();
  }
});
document.getElementById('avatar').addEventListener('click', () => (location.hash = '#/account'));
// Phone menu: the sidebar slides in from the left when the ☰ button is tapped.
const shellEl = document.getElementById('shell');
function setMenu(open) {
  shellEl.classList.toggle('menu-open', open);
  document.getElementById('menu-btn').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('no-scroll', open);
}
document.getElementById('menu-btn').addEventListener('click', () => setMenu(true));
document.getElementById('menu-close').addEventListener('click', () => setMenu(false));
document.getElementById('menu-backdrop').addEventListener('click', () => setMenu(false));
document.getElementById('sidebar').addEventListener('click', (e) => {
  if (e.target.closest('a')) setMenu(false);
});
document.getElementById('drawer-logout').addEventListener('click', () => {
  setMenu(false);
  document.getElementById('logout').click();
});
document.addEventListener('keydown', (e) => e.key === 'Escape' && setMenu(false));
window.addEventListener('hashchange', () => setMenu(false));
// Swipe the menu to the left to close it.
let swipeX = null;
document.getElementById('sidebar').addEventListener('touchstart', (e) => (swipeX = e.touches[0].clientX), { passive: true });
document.getElementById('sidebar').addEventListener('touchend', (e) => {
  if (swipeX !== null && e.changedTouches[0].clientX - swipeX < -60) setMenu(false);
  swipeX = null;
});

document.getElementById('logout').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  state.dash = null;
  location.hash = '#/login';
  await boot();
});

async function boot() {
  state.info = await api('/api/state');
  route();
  finishIntro();
  if (state.info.user) {
    refreshPushDevice();
    scheduleGoalReminder();
  }
}

// --- goal reminder ("ad") -----------------------------------------------------
// When someone opens the app, once the welcome animation is gone, a card asks
// "Are you still working towards your goals?" with a few unfinished monthly and
// yearly goals (tick them off right there). Every time the app is opened or
// refreshed.
function scheduleGoalReminder() {
  const started = Date.now();
  const wait = setInterval(() => {
    if (document.getElementById('intro') && Date.now() - started < 15000) return;
    clearInterval(wait);
    showGoalReminder().catch(() => {});
  }, 300);
}

async function showGoalReminder() {
  // Not over another pop-up, or on the goals pages themselves.
  if (document.getElementById('modal-root').children.length || location.hash.startsWith('#/goals') || location.hash.startsWith('#/invite') || location.hash.startsWith('#/poll')) return;
  const month = new Date().toISOString().slice(0, 7);
  const year = new Date().getFullYear();
  const [monthly, yearly] = await Promise.all([api(`/api/me/goals?month=${month}`).catch(() => null), api(`/api/me/yearly-goals?year=${year}`).catch(() => null)]);
  if (!monthly && !yearly) return;
  const isAdmin = state.info.user.role === 'admin';
  const mine = (path) => (isAdmin ? `${path}/mine` : path);
  const openM = (monthly?.goals || []).filter((g) => !g.done).map((g) => ({ kind: 'm', id: g.id, text: g.text, tag: 'This month', icon: '🎯' }));
  const openY = (yearly?.categories || []).flatMap((c) => c.goals.filter((g) => !g.done).map((g) => ({ kind: 'y', id: g.id, text: g.text, tag: `${year} · ${c.label.replace(/ goals$/i, '')}`, icon: YEAR_CAT_META[c.key]?.icon || '⭐' })));
  // A few at random, mixing this month's and the year's.
  const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((x) => x[1]);
  const picks = shuffle([...shuffle(openM).slice(0, 2), ...shuffle(openY).slice(0, 2)]).slice(0, 3);
  const mTotal = monthly?.goals?.length || 0;
  const mDone = (monthly?.goals || []).filter((g) => g.done).length;
  const noMonthly = !mTotal;
  const first = state.info.user.displayName.split(' ')[0];

  let body;
  if (!picks.length && noMonthly && !(yearly?.total)) {
    body = `<p class="gad-lead">You haven't set any goals yet, ${esc(first)}. People who write their goals down are far more likely to reach them.</p>
      <div class="gad-acts"><a class="btn block" href="#${mine('/goals')}" data-gad-go>${ICONS.target} Set my goals</a><button type="button" class="btn soft block" data-close>Later</button></div>`;
  } else if (!picks.length) {
    body = `<p class="gad-lead">Every goal you've set is ticked off — amazing work, ${esc(first)}! 🎉 Time to set some new ones?</p>
      <div class="gad-acts"><a class="btn block" href="#${mine('/goals/yearly')}" data-gad-go>${ICONS.flag} Add new goals</a><button type="button" class="btn soft block" data-close>Later</button></div>`;
  } else {
    body = `<p class="gad-lead">${esc(first)}, remember what you set out to do${mTotal ? ` — <b>${mDone} of ${mTotal}</b> monthly goals done so far` : ''}:</p>
      <ul class="gad-goals">${picks
        .map(
          (g) => `<li><span class="gad-ico">${g.icon}</span><span class="gad-text"><b>${esc(g.text)}</b><small>${esc(g.tag)}</small></span>
          <button type="button" class="gad-tick" data-gad-tick="${g.kind}|${esc(g.id)}" aria-label="Mark as done">${ICONS.check}</button></li>`,
        )
        .join('')}</ul>
      ${noMonthly ? `<p class="gad-note">You haven't set goals for ${esc(monthLabel(month))} yet.</p>` : ''}
      <div class="gad-acts"><button type="button" class="btn block" data-close>Yes, I'm on it 💪</button><a class="btn soft block" href="#${mine('/goals')}" data-gad-go>See my goals</a></div>`;
  }
  const { el, close } = openModal('', `<div class="gad"><div class="gad-badge">${ICONS.flame}</div><h2 class="gad-title">Are you still working towards your goals?</h2>${body}</div>`, { sheet: true });
  el.closest('.overlay').classList.add('gad-overlay');
  el.querySelectorAll('[data-gad-go]').forEach((a) => a.addEventListener('click', () => close()));
  el.querySelectorAll('[data-gad-tick]').forEach((b) =>
    b.addEventListener('click', async () => {
      const [kind, id] = b.dataset.gadTick.split('|');
      b.disabled = true;
      try {
        if (kind === 'm') await api(`/api/me/goals/${id}`, { method: 'PATCH', body: { done: true } });
        else await api(`/api/me/yearly-goals/${year}/${id}`, { method: 'PATCH', body: { done: true } });
        b.closest('li').classList.add('done');
        toast('Goal achieved 🎉 Keep going!');
      } catch (err) {
        b.disabled = false;
        toast(err.message);
      }
    }),
  );
}

// Opening animation (markup in index.html): once the app is ready, greet the
// person by name, then fade away to reveal the page underneath.
function finishIntro() {
  const el = document.getElementById('intro');
  if (!el || el.dataset.done) return;
  el.dataset.done = '1';
  const first = state.info?.user?.displayName?.split(' ')[0] || '';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const elapsed = performance.now() - (window.__introStart || 0);
  let gone = false;
  const leave = () => {
    if (gone) return;
    gone = true;
    el.classList.add('out');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#eef1f6');
    setTimeout(() => el.remove(), 450);
  };
  el.addEventListener('click', leave); // tap to skip
  // The logo animation takes about 1.7s; the greeting follows it.
  setTimeout(() => {
    if (!first) return leave();
    document.getElementById('intro-name').textContent = first;
    el.classList.add('greet');
    setTimeout(leave, reduce ? 700 : 1200);
  }, reduce ? 0 : Math.max(0, 1700 - elapsed));
}

function takeNextPage() {
  try {
    const next = sessionStorage.getItem('pm_next');
    sessionStorage.removeItem('pm_next');
    return next;
  } catch {
    return null;
  }
}

function route() {
  const hash = location.hash || '#/';
  const { setupNeeded, user } = state.info;
  document.getElementById('modal-root').innerHTML = '';
  renderShell();
  window.scrollTo(0, 0);

  const invite = hash.match(/^#\/invite\/([\w-]+)$/);
  if (invite) return renderInvite(invite[1]);
  if (setupNeeded) return renderSetup();
  if (!user) {
    // Opened a link (e.g. a poll) before signing in: go there after.
    if (/^#\/poll\//.test(hash)) {
      try {
        sessionStorage.setItem('pm_next', hash);
      } catch {}
    }
    return renderLogin();
  }
  const poll = hash.match(/^#\/poll\/([\w-]+)$/);
  if (poll) return renderPoll(poll[1]);

  const member = hash.match(/^#\/team\/([\w-]+)$/);
  if (member && user.role === 'admin') return renderMemberView(member[1]);
  if (hash === '#/team' && user.role === 'admin') return renderTeam();
  if (hash.startsWith('#/requests/new')) return renderNewRequest(new URLSearchParams(hash.split('?')[1] || '').get('pot'));
  if (hash === '#/requests') return user.role === 'admin' ? renderReviewRequests() : renderMyRequests();
  const scoutMember = hash.match(/^#\/scouting\/([\w-]+)$/);
  if (scoutMember && user.role === 'admin') return renderMemberScouting(scoutMember[1]);
  if (hash === '#/scouting') return user.role === 'admin' ? renderScoutingBoard() : renderMyScouting();
  if (hash === '#/goals') return user.role === 'admin' ? renderGoalsBoard() : renderMyGoals();
  if (hash === '#/goals/mine') return renderMyGoals();
  if (hash === '#/goals/yearly') return user.role === 'admin' ? renderYearGoalsBoard() : renderMyYearGoals();
  if (hash === '#/goals/yearly/mine') return renderMyYearGoals();
  if (hash === '#/todo') return renderTodos();
  if (hash === '#/podcast') return renderPodcasts();
  if (hash === '#/whys' || hash === '#/whys/team') return renderWhys(hash === '#/whys/team' && user.role === 'admin' ? 'team' : 'mine');
  if (hash === '#/library' || hash === '#/library/mine') return renderLibrary(hash === '#/library/mine' ? 'mine' : 'team');
  if (hash === '#/incentives') return user.role === 'admin' ? renderIncentivesAdmin() : renderMyIncentives();
  if (hash === '#/account') return renderAccount();
  return renderDashboard();
}

window.addEventListener('hashchange', route);

// Every minute: the admin's request badge and tab title refresh.
// Members get new announcements the same way.
setInterval(async () => {
  if (!state.info?.user || document.hidden) return;
  try {
    const before = state.info.pendingRequests || 0;
    const knownIds = new Set((state.info.announcements || []).map((a) => a.id));
    const prevComment = state.info.goalComment ? goalCommentId(state.info.goalComment) : null;
    const next = await api('/api/state');
    if (!next.user) return;
    state.info = next;
    const fresh = (next.announcements || []).filter((a) => !knownIds.has(a.id));
    const newComment = next.goalComment && goalCommentId(next.goalComment) !== prevComment && unreadGoalComment();
    if ((next.pendingRequests || 0) > before) toast('New fund request waiting for you');
    else if (newComment) toast(`💬 ${next.goalComment.by || 'Your team lead'} commented on your goals`);
    else if (fresh.length) toast(`New announcement: ${fresh[0].message.slice(0, 80)}`);
    renderShell();
    if ((fresh.length || newComment) && (location.hash || '#/') === '#/') renderDashboard();
  } catch {}
}, 60_000);

// --- sign-in pages ----------------------------------------------------------

function authPage({ title, subtitle, body, foot = '' }) {
  return `
    <div class="auth">
      <section class="auth-brand">
        <img class="auth-wordmark" src="/prime-wordmark-white.png" alt="Prime Team">
        <img class="hero-logo" src="/prime-square.png" alt="">
        <div>
          <h2>Your team's money, <span>in one place.</span></h2>
          <p>Track what comes in, see your pots, and request funds — all approved by your team lead.</p>
        </div>
      </section>
      <section class="auth-form"><div class="auth-box">
        <img class="auth-mobile-logo" src="/logo-mark.png" alt="">
        <h1>${title}</h1>
        ${subtitle ? `<p>${subtitle}</p>` : '<p></p>'}
        ${body}
        ${foot ? `<div class="auth-foot">${foot}</div>` : ''}
      </div></section>
    </div>`;
}

function renderSetup() {
  app.innerHTML = authPage({
    title: 'Set up your team',
    subtitle: "Create the admin account. You'll be able to see everyone's dashboard.",
    body: `
      <form id="f">
        <label>Team name <input name="teamName" value="Prime Team" maxlength="60"></label>
        <label>Your name <input name="displayName" required maxlength="60"></label>
        <label>Username <input name="username" required autocomplete="username"></label>
        <div class="row2">
          <label>Password <input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
          <label>Confirm <input name="confirm" type="password" required autocomplete="new-password"></label>
        </div>
        <div class="error"></div>
        <button class="btn block" type="submit">Create team</button>
      </form>`,
  });
  onSubmit(app.querySelector('#f'), async (d) => {
    if (d.password !== d.confirm) throw new Error('Passwords do not match.');
    await api('/api/setup', { method: 'POST', body: d });
    location.hash = '#/team';
    await boot();
  });
}

function renderLogin() {
  app.innerHTML = authPage({
    title: 'Welcome back',
    subtitle: `Sign in to your ${esc(state.info.teamName)} account.`,
    body: `
      <form id="f">
        <label>Username <input name="username" required autocomplete="username" autofocus></label>
        <label>Password <input name="password" type="password" required autocomplete="current-password"></label>
        <div class="error"></div>
        <button class="btn block" type="submit">Sign in</button>
      </form>`,
    foot: 'First time here? Open the invite link your admin sent you.',
  });
  onSubmit(app.querySelector('#f'), async (d) => {
    await api('/api/login', { method: 'POST', body: d });
    location.hash = takeNextPage() || '#/';
    await boot();
  });
}

async function renderInvite(token) {
  app.innerHTML = '';
  let invite;
  try {
    invite = await api(`/api/invite/${token}`);
  } catch (err) {
    app.innerHTML = authPage({ title: 'Invite not valid', subtitle: esc(err.message), body: '<a class="btn block" href="#/login">Go to sign in</a>' });
    return;
  }
  app.innerHTML = authPage({
    title: `Welcome, ${esc(invite.displayName.split(' ')[0])}`,
    subtitle: `You've been invited to ${esc(invite.teamName)}. Choose a username and password — you'll use them to sign in from now on.`,
    body: `
      <form id="f">
        <label>Username <input name="username" required autocomplete="username" autofocus></label>
        <label>Password <input name="password" type="password" required minlength="8" autocomplete="new-password" placeholder="At least 8 characters"></label>
        <label>Confirm password <input name="confirm" type="password" required autocomplete="new-password"></label>
        <label>Email (optional) <input name="email" type="email" autocomplete="email" placeholder="So we can tell you when requests are approved"></label>
        <div class="error"></div>
        <button class="btn block" type="submit">Open my account</button>
      </form>`,
  });
  onSubmit(app.querySelector('#f'), async (d) => {
    if (d.password !== d.confirm) throw new Error('Passwords do not match.');
    await api(`/api/invite/${token}`, { method: 'POST', body: { username: d.username, password: d.password, email: d.email } });
    location.hash = '#/';
    await boot();
  });
}

// --- dashboard building blocks --------------------------------------------

function balanceCard({ title, summary, actions = '' }) {
  const [y, m] = state.month.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const now = new Date();
  const current = state.month === now.toISOString().slice(0, 7);
  const past = state.month < now.toISOString().slice(0, 7);
  const day = current ? now.getDate() : past ? days : 0;
  const pct = (day / days) * 100;
  const startLabel = new Date(y, m - 1, 1).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const endLabel = new Date(y, m - 1, days).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return `
    <section class="card balance-card">
      <div class="card-head">
        <h2>${esc(title)}</h2>
        <div style="display:flex;gap:8px;align-items:center">
          <button type="button" class="tag" id="toggle-hide" title="${state.hide ? 'Show' : 'Hide'} amounts">${state.hide ? ICONS.eye + ' Show' : ICONS.eyeOff + ' Hide'}</button>
          ${monthNav()}
        </div>
      </div>
      <div class="cap">Total made in ${esc(monthLabel(state.month))}</div>
      <div class="big">${money(summary.income)}</div>
      <div class="net ${tone(summary.net)}">${money(summary.net, { sign: true })} net after spending</div>
      <div class="timeline">
        <div class="rail"></div><div class="fill" style="width:${pct}%"></div>
        <div class="stops">
          <div class="stop"><span class="dot"></span><b>${esc(startLabel)}</b><span class="t">Start</span></div>
          ${current ? `<div class="stop"><span class="dot big"></span><b>Today</b><span class="t">Day ${day} of ${days}</span></div>` : ''}
          <div class="stop"><span class="dot ${past ? '' : 'off'}"></span><b>${esc(endLabel)}</b><span class="t">Month end</span></div>
        </div>
      </div>
      <div class="trio">
        <div>Income<b class="pos">${money(summary.income)}</b></div>
        <div>Spent<b class="neg">${money(summary.expense)}</b></div>
        <div>Net<b class="${tone(summary.net)}">${money(summary.net, { sign: true })}</b></div>
      </div>
      ${actions}
    </section>`;
}

// Dark wallet card: total balance, actions, and the pot cards peeking from the
// right edge. Tapping the edge opens the Cards sheet; a card opens that pot.
function moneyParts(n) {
  const str = money(n);
  const m = str.match(/^(.*?)([.,]\d{2})$/);
  return m ? `${esc(m[1])}<small>${esc(m[2])}</small>` : esc(str);
}

function walletCard(pots, { holder, canRequest }) {
  const total = pots.reduce((s, p) => s + p.available, 0);
  const spent = pots.reduce((s, p) => s + p.spent, 0);
  const first = (holder.displayName || '').split(' ')[0];
  return `
    <section class="wallet" id="wallet">
      <div class="wallet-top">
        <div class="wallet-who">${avatar(holder, 'sm')}<span>${esc(first)}</span></div>
        <button type="button" class="wallet-eye" id="toggle-hide-w" aria-label="${state.hide ? 'Show' : 'Hide'} amounts">${state.hide ? ICONS.eye : ICONS.eyeOff}</button>
      </div>
      <div class="wallet-main">
      <div class="wallet-cap">Total balance</div>
      <div class="wallet-big ${total < 0 ? 'neg' : ''}">${moneyParts(total)}</div>
      <div class="wallet-acts">
        ${canRequest ? `<a class="wallet-btn on" href="#/requests/new">${ICONS.send} Request</a>` : ''}
        <button type="button" class="wallet-btn" data-open-cards>${ICONS.card || ''} My pots</button>
      </div>
      </div>
      <button type="button" class="wallet-spend" data-open-cards>
        <span><small>Spent this month</small><b>${money(spent)}</b></span>
        <span class="wallet-dots">${pots.map((p) => `<i style="${potVars(p.pot)}">${POT_META[p.pot].icon}</i>`).join('')}</span>
      </button>
      <button type="button" class="wallet-peek" data-open-cards aria-label="Open your pots">
        ${pots.map((p, k) => `<span style="${potVars(p.pot)};--k:${k}"></span>`).join('')}
      </button>
    </section>`;
}

function potCardHtml(p, { userId, holder }) {
  const meta = POT_META[p.pot];
  const last4 = String(hash(`${userId}:${p.pot}`) % 10000).padStart(4, '0');
  const used = p.allocated > 0 ? Math.min(100, Math.max(0, (p.spent / p.allocated) * 100)) : 0;
  return `<button type="button" class="pcard" data-pot-open="${esc(p.pot)}" style="${potVars(p.pot)}">
      <span class="pcard-top"><span class="pcard-name">${meta.icon}${esc(meta.label)}</span><span class="pcard-num">•••• ${last4}</span></span>
      <span class="pcard-bal ${p.available < 0 ? 'neg' : ''}">${moneyParts(p.available)}</span>
      <span class="pcard-foot"><span>${esc((holder.displayName || '').toUpperCase())}</span><span>${p.percent}% share</span></span>
      <span class="pcard-track"><span style="width:${100 - used}%"></span></span>
    </button>`;
}

function bindWallet(pots, { holder, userId, canRequest, transactions = [], rerender }) {
  const openCards = () => {
    const { el, close } = openModal(
      'My pots',
      `<p class="muted" style="margin:-8px 0 16px;font-size:14px">Every income is split ${pots.map((p) => `${p.percent}% ${potLabel(p.pot).toLowerCase()}`).join(', ')}. Tap a pot to open it.</p>
       <div class="pcards">${pots.map((p) => potCardHtml(p, { userId, holder })).join('')}</div>`,
      { sheet: true },
    );
    el.querySelectorAll('[data-pot-open]').forEach((b) => b.addEventListener('click', () => {
      close();
      openPot(b.dataset.potOpen);
    }));
  };
  const openPot = (pot) => {
    const p = pots.find((x) => x.pot === pot);
    const meta = POT_META[pot];
    const used = p.allocated > 0 ? Math.min(100, Math.max(0, (p.spent / p.allocated) * 100)) : 0;
    const txs = transactions.filter((t) => t.type === 'expense' && (t.pot || 'personal') === pot).slice(0, 6);
    const { el } = openModal(
      `${meta.label} pot`,
      `<button type="button" class="link-btn" id="back-cards" style="margin:-8px 0 12px">${ICONS.left} All pots</button>
       <div class="pdetail" style="${potVars(pot)}">
         <div class="pdetail-cap">${meta.icon} Available</div>
         <div class="pdetail-big ${p.available < 0 ? 'neg' : ''}">${moneyParts(p.available)}</div>
         <div class="pcard-track light"><span style="width:${100 - used}%"></span></div>
         <div class="pdetail-row"><span>Put in<b>${money(p.allocated)}</b></span><span>Used<b>${money(p.spent)}</b></span>${p.pending ? `<span>Pending<b>${money(p.pending)}</b></span>` : ''}<span>Share<b>${p.percent}%</b></span></div>
       </div>
       <h3 class="pdetail-h">Recent spending from this pot</h3>
       ${
         txs.length
           ? `<ul class="pdetail-list">${txs.map((t) => `<li><span><b>${esc(t.category)}</b><small>${esc(formatDate(t.date))}${t.note ? ` · ${esc(t.note)}` : ''}</small></span><b class="neg">−${money(t.amount)}</b></li>`).join('')}</ul>`
           : '<p class="muted" style="font-size:14px;margin:4px 0 0">Nothing spent from this pot this month.</p>'
       }
       ${canRequest ? `<a class="btn block" style="margin-top:16px" href="#/requests/new?pot=${esc(pot)}">${ICONS.send} Request from ${esc(meta.label.toLowerCase())}</a>` : ''}`,
      { sheet: true },
    );
    el.querySelector('#back-cards').addEventListener('click', openCards);
    el.querySelectorAll('a[href^="#/"]').forEach((a) => a.addEventListener('click', () => (document.getElementById('modal-root').innerHTML = '')));
  };
  app.querySelectorAll('[data-open-cards]').forEach((b) => b.addEventListener('click', openCards));
  app.querySelector('#toggle-hide-w')?.addEventListener('click', () => {
    state.hide = !state.hide;
    try {
      localStorage.setItem('pm_hide', state.hide ? '1' : '0');
    } catch {}
    renderWidget();
    rerender();
  });
}

function requestSteps(r) {
  const declined = r.status === 'declined';
  const decided = r.status !== 'pending';
  return `
    <div class="steps">
      <div class="step done"><span class="dot">${ICONS.check}</span><b>Requested</b>${esc(formatDate(r.createdAt))}</div>
      <div class="step ${declined ? 'fail' : decided ? 'done' : 'now'}"><span class="dot">${decided ? (declined ? svg('<path d="M18 6 6 18M6 6l12 12"/>', 12) : ICONS.check) : ''}</span><b>${declined ? 'Declined' : decided ? 'Approved' : 'In review'}</b>${decided ? esc(formatDate(r.decidedAt)) : 'Waiting for admin'}</div>
      <div class="step ${r.receipt ? 'done' : r.status === 'approved' ? 'now' : ''}"><span class="dot">${r.receipt ? ICONS.check : ''}</span><b>${declined ? '—' : 'Paid'}</b>${r.receipt ? 'Receipt attached' : declined ? 'Not paid' : r.status === 'approved' ? 'Awaiting receipt' : 'After approval'}</div>
    </div>`;
}

function latestRequestCard(r, { canRequest }) {
  if (!r) {
    return `
      <section class="card">
        <div class="card-head"><h2>Fund requests</h2></div>
        <div class="empty">${ICONS.send.replace('width="20" height="20"', 'width="28" height="28"')}No requests yet.<br>Need money from one of your pots? Ask your admin.</div>
        ${canRequest ? '<a class="btn block" href="#/requests/new">Request funds</a>' : ''}
      </section>`;
  }
  return `
    <section class="card req-hero">
      <div class="card-head"><h2>Latest request</h2>${statusPill(r.status)}</div>
      <div style="text-align:center">
        <div class="muted" style="font-size:13px;font-weight:600">${esc(r.title)} · ${potLabel(r.pot)}</div>
        <div class="big">${money(r.amount)}</div>
      </div>
      ${requestSteps(r)}
      <div class="two-btns" style="margin-top:18px">
        <a class="btn soft" href="#/requests">View requests</a>
        ${r.receipt ? `<a class="btn outline" href="/api/requests/${esc(r.id)}/receipt" target="_blank" rel="noopener">Receipt</a>` : canRequest ? '<a class="btn outline" href="#/requests/new">New</a>' : ''}
      </div>
    </section>`;
}

function transactionsCard(txs, { editable, expanded, emptyHint = '' }) {
  const list = expanded ? txs : txs.slice(0, 6);
  const rows = list.length
    ? `<ul class="tx-list">${list
        .map((t) => {
          const date = new Date(t.date + 'T00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
          const orig = t.originalCurrency !== displayCurrency() && !state.hide ? `<div class="orig">${formatAmount(t.originalAmount, t.originalCurrency)}</div>` : '';
          return `
        <li class="tx">
          <span class="tx-ico ${t.type === 'income' ? 'in' : 'out'}">${t.type === 'income' ? ICONS.in : ICONS.out}</span>
          <div style="min-width:0"><div class="tx-title">${esc(t.category === 'Fund request' ? 'Fund request · ' + t.note : t.category)}</div>
            <div class="tx-sub">${esc(date)}${t.pot ? ' · ' + esc(potLabel(t.pot)) : ''}${t.note && t.category !== 'Fund request' ? ' · ' + esc(t.note) : ''}</div></div>
          <div style="display:flex;align-items:center">
            <div class="tx-amt ${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '−'}${money(t.amount)}${orig}</div>
            ${editable ? (t.category !== 'Fund request' ? `<button class="icon-btn del" data-del="${esc(t.id)}" title="Delete" aria-label="Delete">${ICONS.trash}</button>` : '<span class="del-space"></span>') : ''}
          </div>
        </li>`;
        })
        .join('')}</ul>`
    : `<div class="empty">${ICONS.inbox}No transactions in ${esc(monthLabel(state.month))}.${emptyHint ? `<br>${esc(emptyHint)}` : ''}</div>`;
  return `
    <section class="card">
      <div class="card-head">
        <h2>Transactions</h2>
        <div style="display:flex;gap:14px;align-items:center">
          ${editable ? `<button type="button" class="link-btn" id="add-tx">${ICONS.plus} Add</button>` : ''}
          ${txs.length > 6 ? `<button type="button" class="link-btn" id="view-all">${expanded ? 'Show less' : `View all (${txs.length})`}</button>` : ''}
        </div>
      </div>
      ${rows}
    </section>`;
}

function categoriesCard(s) {
  const catMax = Math.max(1, ...s.categories.map((c) => c.total));
  const body = s.categories.length
    ? s.categories
        .map((c) => {
          const color = catColor(c.category);
          return `
        <div class="cat-row">
          <span class="cat-ico" style="background:${color}1a;color:${color}">${esc(c.category[0])}</span>
          <div><div class="name"><span>${esc(c.category)}</span><span class="muted">${Math.round((c.total / Math.max(1, s.expense)) * 100)}%</span></div>
            <div class="track"><div style="width:${(c.total / catMax) * 100}%;background:${color}"></div></div></div>
          <span class="amt">${money(c.total)}</span>
        </div>`;
        })
        .join('')
    : `<div class="empty">${ICONS.inbox}No spending this month.</div>`;
  return `<section class="card"><div class="card-head"><h2>Spending by category</h2></div>${body}</section>`;
}

function cashFlowCard(s) {
  const max = Math.max(1, ...s.trend.flatMap((t) => [t.income, t.expense]));
  return `
    <section class="card">
      <div class="card-head"><h2>Cash flow</h2>
        <div class="legend"><span><i style="background:var(--navy)"></i>Income</span><span><i style="background:var(--gold-bright)"></i>Spending</span></div></div>
      <div class="bars">${s.trend
        .map(
          (t) => `
        <div class="col ${t.month === s.month ? 'current' : ''}" title="${esc(monthLabel(t.month))}: in ${money(t.income, { always: true })}, out ${money(t.expense, { always: true })}">
          <div class="pair"><div class="bar in" style="height:${(t.income / max) * 100}%"></div><div class="bar out" style="height:${(t.expense / max) * 100}%"></div></div>
          <div class="lbl">${esc(monthLabel(t.month, true))}</div>
        </div>`,
        )
        .join('')}</div>
    </section>`;
}

function openAddTransaction(rerender, { endpoint = '/api/me/transactions', type: startType = 'expense', forName = '' } = {}) {
  const today = new Date();
  const inMonth = state.month === today.toISOString().slice(0, 7);
  const date = inMonth ? today.toISOString().slice(0, 10) : `${state.month}-01`;
  const symbol = displayCurrency() === 'NGN' ? '₦' : '$';
  const { el, close } = openModal(
    forName ? `Add to ${forName}'s account` : 'Add transaction',
    `<form id="add">
      <div class="toggle2" role="group">
        <button type="button" data-type="income">Income</button>
        <button type="button" data-type="expense">Expense</button>
      </div>
      <input type="hidden" name="type" value="expense">
      <input type="hidden" name="currency" value="${displayCurrency()}">
      <label>Amount<div class="money-in" style="margin-top:6px"><span>${symbol}</span><input name="amount" type="number" step="0.01" min="0.01" required inputmode="decimal" placeholder="0.00"></div></label>
      <div class="row2">
        <label>Category <select name="category"></select></label>
        <label>Date <input name="date" type="date" value="${date}" required></label>
      </div>
      <label class="pot-field">Paid from pot
        <select name="pot">${state.info.pots.map((p) => `<option value="${p}" ${p === 'personal' ? 'selected' : ''}>${potLabel(p)}</option>`).join('')}</select>
      </label>
      <label>Note (optional) <input name="note" maxlength="200" placeholder="What was it for?"></label>
      <div class="error"></div>
      <button class="btn block" type="submit">Save transaction</button>
    </form>`,
  );
  const form = el.querySelector('#add');
  const setType = (type) => {
    form.elements.type.value = type;
    form.querySelectorAll('.toggle2 button').forEach((b) => b.classList.toggle('on', b.dataset.type === type));
    form.elements.category.innerHTML = state.info.categories[type].map((c) => `<option>${esc(c)}</option>`).join('');
    form.querySelector('.pot-field').hidden = type !== 'expense';
  };
  form.querySelectorAll('.toggle2 button').forEach((b) => b.addEventListener('click', () => setType(b.dataset.type)));
  setType(startType);
  onSubmit(form, async (d) => {
    const r = await api(endpoint, { method: 'POST', body: d });
    state.month = d.date.slice(0, 7);
    close();
    let phone = '';
    if (forName && r && r.notified === true) phone = ` · 🔔 ${forName.split(' ')[0]}'s phone was notified`;
    else if (forName && r && r.notified === false) phone = ` · ${forName.split(' ')[0]} hasn't turned on phone notifications, so no alert was sent`;
    toast(forName ? `Saved to ${forName}'s account${d.type === 'income' ? ' — split into their pots' : ''}${phone}` : 'Transaction saved');
    rerender();
  });
}

function bindCommon(rerender) {
  bindMonthNav(rerender);
  app.querySelector('#toggle-hide')?.addEventListener('click', () => {
    state.hide = !state.hide;
    try {
      localStorage.setItem('pm_hide', state.hide ? '1' : '0');
    } catch {}
    renderWidget();
    rerender();
  });
  app.querySelector('#view-all')?.addEventListener('click', () => {
    state.expanded = !state.expanded;
    rerender();
  });
}

// --- personal dashboard ---------------------------------------------------

async function renderDashboard() {
  const u = state.info.user;
  setTitle('Dashboard', `${greeting()}, ${u.displayName.split(' ')[0]}`);
  const isAdmin = u.role === 'admin';
  const [dash, requests, goals, scouting] = await Promise.all([
    api(`/api/me/dashboard?month=${state.month}`),
    api('/api/me/requests'),
    api(isAdmin ? `/api/admin/goals?month=${state.month}` : `/api/me/goals?month=${state.month}`).catch(() => null),
    api(isAdmin ? '/api/admin/scouting' : '/api/me/scouting').catch(() => null),
  ]);
  state.dash = dash;
  renderWidget();
  const { summary, pots, transactions } = dash;
  const goalsCard = !goals ? '' : isAdmin ? teamGoalsCard(goals) : myGoalsCard(goals);
  const scoutCard = !scouting ? '' : isAdmin ? teamScoutingCard(scouting) : myScoutingCard(scouting);
  app.innerHTML = `
    ${pollBanners()}
    ${announcementsHtml()}
    ${!isAdmin && unreadGoalComment() ? goalCommentBox(unreadGoalComment(), { banner: true }) : ''}
    <div id="push-prompt"></div>
    <div class="grid">
      <div class="s12">${walletCard(pots, { holder: u, canRequest: true })}</div>
      <div class="s12">${balanceCard({
        title: 'My account',
        summary,
        actions: isAdmin
          ? `<div class="btn-stack"><button type="button" class="btn block" id="add-tx-2">${ICONS.plus} Add transaction</button><a class="btn soft block" href="#/requests/new">Request funds</a></div>`
          : `<div class="btn-stack"><a class="btn block" href="#/requests/new">${ICONS.plus} Request funds</a></div>`,
      })}</div>
      <div class="s5">${scoutCard}</div>
      <div class="s7">${goalsCard}</div>
      <div class="s7">${transactionsCard(transactions, { editable: isAdmin, expanded: state.expanded, emptyHint: isAdmin ? '' : 'Your team lead records your income here.' })}</div>
      <div class="s5">${latestRequestCard(requests[0], { canRequest: true })}</div>
      <div class="s5">${categoriesCard(summary)}</div>
      <div class="s7">${cashFlowCard(summary)}</div>
    </div>`;
  bindCommon(renderDashboard);
  bindAnnouncements(renderDashboard);
  app.querySelector('#gc-open')?.addEventListener('click', markGoalCommentRead);
  app.querySelector('#gc-close')?.addEventListener('click', () => {
    markGoalCommentRead();
    renderShell();
    renderDashboard();
  });
  fillPushPrompt();
  bindWallet(pots, { holder: u, userId: u.id, canRequest: true, transactions, rerender: renderDashboard });
  bindGoalChecks(renderDashboard);
  app.querySelector('#log-scout')?.addEventListener('click', () => openScoutingForm(scouting, scouting.today, renderDashboard));
  const add = () => openAddTransaction(renderDashboard);
  app.querySelector('#add-tx')?.addEventListener('click', add);
  app.querySelector('#add-tx-2')?.addEventListener('click', add);
  app.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Delete this transaction?')) return;
      await api(`/api/me/transactions/${b.dataset.del}`, { method: 'DELETE' });
      toast('Transaction deleted');
      renderDashboard();
    }),
  );
}

// --- admin: team ------------------------------------------------------------

function rateText() {
  const r = state.info.rates.NGN;
  if (!r?.rate) return '<p class="neg" style="margin:0 0 14px">No exchange rate yet. Set one so members can use naira.</p>';
  const kind = r.source === 'manual' ? 'Fixed rate set by you' : 'Live market rate';
  return `<div class="rate-now">$1 = ${formatAmount(r.rate * 100, 'NGN')}</div><p class="muted" style="margin:2px 0 16px;font-size:13px">${kind}${r.updatedAt ? ` · updated ${formatDateTime(r.updatedAt)}` : ''}</p>`;
}

async function renderTeam() {
  setTitle('Team', 'Everyone at a glance');
  const [data, requests] = await Promise.all([api(`/api/admin/overview?month=${state.month}`), api('/api/admin/requests')]);
  const pending = requests.filter((r) => r.status === 'pending');
  if (state.info.pendingRequests !== pending.length) {
    state.info.pendingRequests = pending.length;
    renderShell();
  }
  const active = data.members.filter((m) => m.status === 'active').length;
  const rows = data.members
    .map((m) => {
      const link = m.status === 'invited' && m.inviteToken ? inviteLink(m.inviteToken) : '';
      return `
      <tr class="clickable" data-open="${esc(m.id)}">
        <td><div class="person">${avatar(m, `sm ${m.role === 'admin' ? '' : 'blue'}`)}
          <div><strong>${esc(m.displayName)}</strong> ${m.role === 'admin' ? '<span class="tag blue">Admin</span>' : ''} ${m.notifications ? '<span title="Phone notifications on" aria-label="Phone notifications on">🔔</span>' : ''}
          <div class="sub">${m.username ? '@' + esc(m.username) : 'Not signed up yet'}</div>
          ${link ? `<div class="invite-box"><input readonly value="${esc(link)}"><button class="btn soft small" data-copy="${esc(link)}">Copy link</button></div>` : ''}</div></div></td>
        <td>${statusPill(m.status)}</td>
        <td class="num pos">${money(m.income)}</td>
        <td class="num neg">${money(m.expense)}</td>
        <td class="num"><strong class="${tone(m.net)}">${money(m.net, { sign: true })}</strong></td>
        <td class="muted">${formatDateTime(m.lastLoginAt)}</td>
      </tr>`;
    })
    .join('');

  app.innerHTML = `
    ${pending.length ? `<a class="banner" href="#/requests">${ICONS.bell}<span><b>${pending.length} fund request${pending.length > 1 ? 's' : ''}</b> waiting for your approval</span><span class="go btn small">Review</span></a>` : ''}
    <div class="grid">
      <div class="s7">${balanceCard({ title: `${state.info.teamName} · ${active} active member${active === 1 ? '' : 's'}`, summary: { ...data.team, month: data.month } })}</div>
      <div class="s5"><section class="card" style="height:100%">
        <div class="card-head"><h2>Pending requests</h2><a class="link-btn" href="#/requests">View all</a></div>
        ${
          pending.length
            ? `<ul class="tx-list">${pending
                .slice(0, 5)
                .map(
                  (r) => `<li class="tx">${avatar(r.member, 'sm blue')}
                    <div style="min-width:0"><div class="tx-title">${esc(r.member?.displayName)}</div><div class="tx-sub">${esc(r.title)} · ${potLabel(r.pot)}</div></div>
                    <div class="tx-amt">${money(r.amount)}</div></li>`,
                )
                .join('')}</ul><a class="btn block" style="margin-top:14px" href="#/requests">Review requests</a>`
            : `<div class="empty">${ICONS.inbox}All caught up — no requests waiting.</div>`
        }
      </section></div>
      <div class="s12"><section class="card">
        <div class="card-head"><h2>Members</h2><span class="sub">${esc(monthLabel(state.month))} · click a member to open their dashboard</span></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Member</th><th>Status</th><th class="num">Income</th><th class="num">Spent</th><th class="num">Net</th><th>Last login</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </section></div>
      <div class="s12"><section class="card">
        <div class="card-head"><h2>Announcements</h2><span class="sub">Shown at the top of the dashboard, for everyone or for one person</span></div>
        <div class="grid" style="gap:20px">
          <form id="announce" class="s6">
            <label>Message <textarea name="message" rows="3" maxlength="500" required placeholder="e.g. Salaries will be paid on Friday."></textarea></label>
            <div class="inline-form">
              <label>Send to <select name="to"><option value="">Everyone</option>${data.members
                .filter((m) => m.role !== 'admin' && m.status !== 'deactivated')
                .map((m) => `<option value="${esc(m.id)}">${esc(m.displayName)}${m.status === 'invited' ? ' (not joined yet)' : ''}</option>`)
                .join('')}</select></label>
              <label>Type <select name="level"><option value="info">Announcement</option><option value="important">Important</option><option value="good news">Good news</option></select></label>
              <button class="btn navy" type="submit" id="announce-btn">${ICONS.megaphone} Post to everyone</button>
            </div>
            <div class="error" style="margin-top:8px"></div>
          </form>
          <div class="s6">
            ${
              state.info.announcements.length
                ? `<div class="ann-list">${state.info.announcements
                    .map((a) => {
                      const meta = LEVEL_META[a.level] || LEVEL_META.info;
                      const who = a.to ? data.members.find((m) => m.id === a.to)?.displayName || 'one member' : '';
                      return `<div class="ann-row"><span class="tag ${meta.cls}">${meta.label}</span><div><p>${esc(a.message)}</p><small>${who ? `To ${esc(who)} only · ` : 'Everyone · '}${esc(formatDateTime(a.createdAt))}</small></div><button type="button" class="btn soft small" data-unpost="${esc(a.id)}">Remove</button></div>`;
                    })
                    .join('')}</div>`
                : `<div class="empty" style="padding:18px 0">${ICONS.megaphone.replace('width="20" height="20"', 'width="28" height="28"')}No announcements yet.</div>`
            }
          </div>
        </div>
      </section></div>
      <div class="s6"><section class="card" style="height:100%">
        <div class="card-head"><h2>Invite a team member</h2></div>
        <form id="invite">
          <label>Member's name <input name="displayName" required maxlength="60" placeholder="e.g. Ada Obi"></label>
          <button class="btn navy" type="submit">Create invite link</button>
          <p class="muted" style="font-size:13px;margin:14px 0 0">They open the link and choose their own username and password.</p>
        </form>
      </section></div>
      <div class="s6"><section class="card" style="height:100%">
        <div class="card-head"><h2>Exchange rate</h2></div>
        ${rateText()}
        <form id="rate" class="inline-form">
          <label>Fixed rate (₦ per $1) <input name="rate" type="number" step="0.01" min="0.01" inputmode="decimal" placeholder="e.g. 1550"></label>
          <button class="btn" type="submit">Use this rate</button>
          ${state.info.rates.NGN?.source === 'manual' ? '<button class="btn soft" type="button" id="rate-live">Use live rate</button>' : ''}
        </form>
        <div class="error" id="rate-err"></div>
      </section></div>
      <div class="s6"><section class="card" style="height:100%">
        <div class="card-head"><h2>Email notifications</h2><span class="pill ${state.info.emailEnabled && state.info.notifyEmail ? 'active' : 'pending'}">${state.info.emailEnabled && state.info.notifyEmail ? 'On' : 'Off'}</span></div>
        ${state.info.emailEnabled ? '' : '<div class="warn" style="margin-bottom:14px">Email sending is not switched on yet — it needs <code>RESEND_API_KEY</code> in Vercel.</div>'}
        ${
          state.info.emailEnabled && !state.info.memberEmailsEnabled
            ? '<div class="warn" style="margin-bottom:14px">Emails to <b>members</b> are off: the free Resend plan only delivers to your own address. Add Gmail sending (<code>GMAIL_USER</code> + <code>GMAIL_APP_PASSWORD</code>) to email members too.</div>'
            : state.info.memberEmailsEnabled
              ? '<div class="ok" style="margin-bottom:14px">Members with an email address get updates when you approve, pay or decline their requests.</div>'
              : ''
        }
        <form id="notify">
          <div class="inline-form">
            <label>Send new-request emails to <input name="email" type="email" maxlength="200" placeholder="you@example.com" value="${esc(state.info.notifyEmail || '')}"></label>
            <button class="btn" type="submit">Save</button>
            <button class="btn soft" type="button" id="notify-test" ${state.info.notifyEmail && state.info.emailEnabled ? '' : 'disabled'}>Test</button>
          </div>
          <div class="error"></div>
        </form>
      </section></div>
      <div class="s6"><section class="card" style="height:100%">
        <div class="card-head"><h2>Income split</h2><span class="sub" id="alloc-sum"></span></div>
        <form id="alloc">
          <div class="alloc-row">
            ${state.info.pots
              .map(
                (p) => `<label style="${potVars(p)}"><span><span class="dot"></span>${potLabel(p)}</span>
                  <div class="pct-in"><input name="${p}" type="number" min="0" max="100" step="1" value="${state.info.allocation[p]}" required><span>%</span></div></label>`,
              )
              .join('')}
          </div>
          <button class="btn" type="submit">Save split</button>
          <div class="error" style="margin-top:8px"></div>
        </form>
      </section></div>
    </div>`;

  bindCommon(renderTeam);
  const saveRate = async (rate) => {
    state.info.rates.NGN = await api('/api/admin/rate', { method: 'PUT', body: { rate } });
    toast('Exchange rate updated');
    route();
  };
  onSubmit(app.querySelector('#rate'), async (d) => {
    try {
      await saveRate(d.rate);
    } catch (err) {
      app.querySelector('#rate-err').textContent = err.message;
    }
  });
  app.querySelector('#rate-live')?.addEventListener('click', () => saveRate(null).catch((e) => toast(e.message)));
  onSubmit(app.querySelector('#notify'), async (d) => {
    const { email } = await api('/api/admin/notify-email', { method: 'PUT', body: { email: d.email } });
    state.info.notifyEmail = email;
    toast(email ? 'Notification email saved' : 'Email notifications turned off');
    renderTeam();
  });
  app.querySelector('#notify-test').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await api('/api/admin/notify-email/test', { method: 'POST' });
      toast(`Test email sent to ${state.info.notifyEmail}`);
    } catch (err) {
      toast(err.message);
    } finally {
      e.target.disabled = false;
    }
  });
  const annForm = app.querySelector('#announce');
  const nameOf = (id) => data.members.find((m) => m.id === id)?.displayName.split(' ')[0];
  annForm.elements.to.addEventListener('change', () => {
    const who = nameOf(annForm.elements.to.value);
    app.querySelector('#announce-btn').innerHTML = `${ICONS.megaphone} ${who ? `Send to ${esc(who)}` : 'Post to everyone'}`;
  });
  onSubmit(annForm, async (d) => {
    const a = await api('/api/admin/announcements', { method: 'POST', body: { message: d.message, level: d.level, to: d.to || null } });
    state.info.announcements = [a, ...state.info.announcements];
    toast(a.to ? `Message sent to ${nameOf(a.to)}` : 'Announcement posted to everyone');
    renderTeam();
  });
  app.querySelectorAll('[data-unpost]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Remove this announcement?')) return;
      await api(`/api/admin/announcements/${b.dataset.unpost}`, { method: 'DELETE' });
      state.info.announcements = state.info.announcements.filter((a) => a.id !== b.dataset.unpost);
      toast('Announcement removed');
      renderTeam();
    }),
  );
  const allocForm = app.querySelector('#alloc');
  const showSum = () => {
    const sum = state.info.pots.reduce((s, p) => s + (Number(allocForm.elements[p].value) || 0), 0);
    const el = app.querySelector('#alloc-sum');
    el.textContent = `Total ${sum}%`;
    el.className = `sub ${sum === 100 ? 'pos' : 'neg'}`;
  };
  allocForm.addEventListener('input', showSum);
  showSum();
  onSubmit(allocForm, async (d) => {
    state.info.allocation = await api('/api/admin/allocation', { method: 'PUT', body: Object.fromEntries(state.info.pots.map((p) => [p, Number(d[p])])) });
    toast('Income split saved');
  });
  onSubmit(app.querySelector('#invite'), async (d) => {
    const { inviteToken } = await api('/api/admin/members', { method: 'POST', body: d });
    await navigator.clipboard?.writeText(inviteLink(inviteToken)).catch(() => {});
    toast('Invite link created and copied');
    renderTeam();
  });
  app.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      await navigator.clipboard?.writeText(b.dataset.copy).catch(() => {});
      toast('Link copied');
    }),
  );
  app.querySelectorAll('.invite-box input').forEach((i) => i.addEventListener('click', (e) => (e.stopPropagation(), i.select())));
  app.querySelectorAll('[data-open]').forEach((r) => r.addEventListener('click', () => (location.hash = `#/team/${r.dataset.open}`)));
}

async function renderMemberView(id) {
  let data;
  try {
    data = await api(`/api/admin/members/${id}/dashboard?month=${state.month}`);
  } catch (err) {
    app.innerHTML = `<section class="card"><p>${esc(err.message)}</p><a href="#/team">Back to team</a></section>`;
    return;
  }
  const { summary, pots, transactions, member: m } = data;
  const isSelf = id === state.info.user.id;
  setTitle(m.displayName, `${m.username ? '@' + m.username + ' · ' : ''}last login ${formatDateTime(m.lastLoginAt)}`);
  app.innerHTML = `
    <a class="link-btn" href="#/team">${ICONS.left} Back to team</a>
    <div class="grid">
      <div class="s12">${walletCard(pots, { holder: m, canRequest: false })}</div>
      <div class="s12">${balanceCard({
        title: `${m.displayName.split(' ')[0]}'s account`,
        summary,
        actions: `<div class="btn-stack"><button type="button" class="btn block" id="add-income">${ICONS.plus} Add income</button><button type="button" class="btn soft block" id="add-spend">Record spending</button></div>`,
      })}</div>
      <div class="s7">${transactionsCard(transactions, { editable: true, expanded: state.expanded })}</div>
      <div class="s5">${categoriesCard(summary)}</div>
      ${
        isSelf
          ? ''
          : `<div class="s12"><section class="card">
        <div class="card-head"><h2>Manage access</h2>${statusPill(m.status)}</div>
        <form id="member-email" style="margin-bottom:18px">
          <div class="inline-form">
            <label>Email for request updates <input name="email" type="email" maxlength="200" placeholder="Not set" value="${esc(m.email || '')}"></label>
            <button class="btn soft" type="submit">Save email</button>
          </div>
          <div class="error" style="margin-top:8px"></div>
        </form>
        <p class="muted" style="margin-top:0;font-size:14px">Forgot their password? Reset it to get a new invite link — they choose a new username and password. Their money data is kept.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn soft" id="reset">Reset login</button><button class="btn danger" id="toggle">${m.status === 'deactivated' ? 'Reactivate' : 'Deactivate'}</button></div>
      </section></div>`
      }
    </div>`;
  const rerender = () => renderMemberView(id);
  bindCommon(rerender);
  bindWallet(pots, { holder: m, userId: m.id, canRequest: false, transactions, rerender });
  const txUrl = `/api/admin/members/${id}/transactions`;
  const first = m.displayName.split(' ')[0];
  app.querySelector('#add-income').addEventListener('click', () => openAddTransaction(rerender, { endpoint: txUrl, type: 'income', forName: first }));
  app.querySelector('#add-spend').addEventListener('click', () => openAddTransaction(rerender, { endpoint: txUrl, type: 'expense', forName: first }));
  app.querySelector('#add-tx')?.addEventListener('click', () => openAddTransaction(rerender, { endpoint: txUrl, type: 'income', forName: first }));
  app.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm(`Delete this transaction from ${first}'s account?`)) return;
      await api(`${txUrl}/${b.dataset.del}`, { method: 'DELETE' });
      toast('Transaction deleted');
      rerender();
    }),
  );
  if (isSelf) return;
  onSubmit(app.querySelector('#member-email'), async (d) => {
    const { email } = await api(`/api/admin/members/${id}/email`, { method: 'PUT', body: { email: d.email } });
    toast(email ? `Email saved for ${m.displayName}` : 'Email removed');
  });
  app.querySelector('#reset').addEventListener('click', async () => {
    if (!confirm(`Reset ${m.displayName}'s login? Their current password stops working.`)) return;
    const { inviteToken } = await api(`/api/admin/members/${id}/reset`, { method: 'POST' });
    await navigator.clipboard?.writeText(inviteLink(inviteToken)).catch(() => {});
    toast('New invite link created and copied');
    rerender();
  });
  app.querySelector('#toggle').addEventListener('click', async () => {
    const activate = m.status === 'deactivated';
    if (!activate && !confirm(`Deactivate ${m.displayName}? They will not be able to sign in.`)) return;
    await api(`/api/admin/members/${id}`, { method: 'PATCH', body: { active: activate } });
    toast(activate ? 'Reactivated' : 'Deactivated');
    rerender();
  });
}

// --- fund requests ------------------------------------------------------

function itemsTable(r) {
  return `
    <table class="items" style="margin-top:14px"><tbody>
      ${r.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="num">${formatAmount(i.price, r.originalCurrency)}</td></tr>`).join('')}
      <tr class="total"><td>Total</td><td class="num">${formatAmount(r.originalAmount, r.originalCurrency)}${
        r.originalCurrency !== 'USD' ? `<div class="muted" style="font-size:12px;font-weight:500">≈ ${formatAmount(r.amount, 'USD')}</div>` : ''
      }</td></tr>
    </tbody></table>`;
}

async function renderNewRequest(preselect) {
  setTitle('Request funds', 'Ask your admin for money from one of your pots');
  const dash = state.dash || (await api(`/api/me/dashboard?month=${state.month}`));
  state.dash = dash;
  renderWidget();
  const { pots } = dash;
  const cur = displayCurrency();
  const symbol = cur === 'NGN' ? '₦' : '$';
  const chosen = pots.some((p) => p.pot === preselect) ? preselect : 'business';

  app.innerHTML = `
    <form id="req" class="grid">
      <div class="s7" style="display:grid;gap:20px;align-content:start">
        <section class="card">
          <div class="card-head"><h2>1. Choose a pot</h2></div>
          <div class="pot-pick">
            ${pots
              .map(
                (p) => `<label><input type="radio" name="pot" value="${p.pot}" ${p.pot === chosen ? 'checked' : ''}>
                  <span class="opt" style="${potVars(p.pot)}"><span><b>${potLabel(p.pot)}</b><br><small>${p.percent}% of income</small></span><span><small>Available</small><div class="amt">${money(p.available)}</div></span></span></label>`,
              )
              .join('')}
          </div>
        </section>
        <section class="card">
          <div class="card-head"><h2>2. What do you need?</h2><span class="sub">Prices in ${cur}</span></div>
          <div id="items"></div>
          <button type="button" class="btn soft small" id="add-item">${ICONS.plus} Add item</button>
          <div class="total-line"><span class="muted" style="font-weight:700">Total</span><b id="total">${formatAmount(0, cur)}</b></div>
          <div id="over" class="warn" hidden></div>
          <label style="margin:14px 0 0">Reason (optional) <input name="reason" maxlength="300" placeholder="What is this for?"></label>
        </section>
      </div>
      <div class="s5"><section class="card">
        <div class="card-head"><h2>3. Pay to</h2></div>
        <label>Bank name <input name="bankName" required maxlength="60" placeholder="e.g. GTBank"></label>
        <label>Account number <input name="accountNumber" required inputmode="numeric" maxlength="34" placeholder="10-digit account number"></label>
        <label>Account name <input name="accountName" required maxlength="80" value="${esc(state.info.user.displayName)}"></label>
        <div class="error"></div>
        <button class="btn block" type="submit">${ICONS.send} Send request</button>
        <p class="muted" style="font-size:13px;margin:14px 0 0">Your admin is notified and will approve or decline. Once paid, the transfer receipt appears on your request.</p>
      </section></div>
    </form>`;

  const form = app.querySelector('#req');
  const itemsEl = form.querySelector('#items');
  const update = () => {
    const total = [...itemsEl.querySelectorAll('.i-price')].reduce((sum, i) => sum + (Number(i.value) || 0), 0);
    form.querySelector('#total').textContent = formatAmount(Math.round(total * 100), cur);
    const pot = pots.find((p) => p.pot === form.querySelector('[name=pot]:checked').value);
    const availInCur = cur === 'NGN' ? pot.available * ngnRate() : pot.available;
    const over = form.querySelector('#over');
    over.hidden = total * 100 <= availInCur;
    over.textContent = `This is more than the ${money(pot.available, { always: true })} in your ${potLabel(pot.pot).toLowerCase()} pot. You can still send it — your admin decides.`;
  };
  const addRow = () => {
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `
      <input class="i-name" placeholder="Item (e.g. Laptop)" maxlength="80" required>
      <div class="money-in"><span>${symbol}</span><input class="i-price" type="number" step="0.01" min="0.01" inputmode="decimal" placeholder="0.00" required></div>
      <button type="button" class="icon-btn flat" aria-label="Remove item">${ICONS.x}</button>`;
    row.querySelector('button').addEventListener('click', () => {
      if (itemsEl.children.length > 1) row.remove();
      update();
    });
    row.querySelector('.i-price').addEventListener('input', update);
    itemsEl.appendChild(row);
    row.querySelector('.i-name').focus();
  };
  form.querySelector('#add-item').addEventListener('click', addRow);
  form.querySelectorAll('[name=pot]').forEach((r) => r.addEventListener('change', update));
  addRow();
  update();

  onSubmit(form, async (d) => {
    const items = [...itemsEl.querySelectorAll('.item-row')].map((row) => ({
      name: row.querySelector('.i-name').value,
      price: row.querySelector('.i-price').value,
    }));
    await api('/api/me/requests', {
      method: 'POST',
      body: { pot: d.pot, items, currency: cur, reason: d.reason, bankName: d.bankName, accountNumber: d.accountNumber, accountName: d.accountName },
    });
    state.dash = null;
    toast(state.info.user.role === 'admin' ? 'Request saved' : 'Request sent to your admin');
    location.hash = '#/requests';
  });
}

function requestCard(r, { admin }) {
  const over = admin && r.status === 'pending' && r.potAvailable !== undefined && r.amount > r.potAvailable;
  const receiptUrl = `/api/requests/${esc(r.id)}/receipt`;
  return `
    <article class="card">
      <div class="req-top">
        ${
          admin
            ? `<div class="person">${avatar(r.member, 'sm blue')}<div><strong>${esc(r.member?.displayName ?? 'Member')}</strong><div class="sub">${r.member?.username ? '@' + esc(r.member.username) + ' · ' : ''}${esc(formatDateTime(r.createdAt))}</div></div></div>`
            : `<div><strong style="font-size:16px">${esc(r.title)}</strong><div class="muted" style="font-size:13px">${esc(formatDateTime(r.createdAt))}</div></div>`
        }
        <div class="amt"><b>${money(r.amount, { always: true })}</b><div>${potChip(r.pot)} ${statusPill(r.status)}</div></div>
      </div>
      ${requestSteps(r)}
      ${admin && r.status === 'pending' ? `<div class="${over ? 'warn' : 'ok'}" style="margin-top:14px">${over ? 'Exceeds' : 'Within'} the ${money(r.potAvailable, { always: true })} available in their ${potLabel(r.pot).toLowerCase()} pot</div>` : ''}
      ${itemsTable(r)}
      ${r.reason ? `<p class="req-reason">“${esc(r.reason)}”</p>` : ''}
      <div class="bank">
        <div><span>Bank</span><b>${esc(r.bankName)}</b></div>
        <div><span>Account number</span><b>${esc(r.accountNumber)}</b>${admin ? `<button type="button" class="icon-btn" data-copy="${esc(r.accountNumber)}" title="Copy account number">${ICONS.copy}</button>` : ''}</div>
        <div><span>Account name</span><b>${esc(r.accountName)}</b></div>
      </div>
      ${r.adminNote ? `<div class="note-box"><b style="color:var(--text)">Admin note:</b> ${esc(r.adminNote)}</div>` : ''}
      ${r.receipt ? `<div class="receipt-row">${ICONS.receipt} Payment receipt attached<a class="btn small" href="${receiptUrl}" target="_blank" rel="noopener">View receipt</a></div>` : ''}
      ${
        admin && r.status === 'pending'
          ? `<div class="req-actions"><button class="btn danger" data-decline="${esc(r.id)}">Decline</button><button class="btn" data-approve="${esc(r.id)}">Approve & attach receipt</button></div>`
          : ''
      }
      ${admin && r.status === 'approved' && !r.receipt ? `<div class="req-actions"><button class="btn navy" data-receipt="${esc(r.id)}">${ICONS.receipt} Attach payment receipt</button></div>` : ''}
      ${!admin && r.status === 'pending' ? `<div class="req-actions"><button class="btn soft small" data-cancel="${esc(r.id)}">Cancel request</button></div>` : ''}
    </article>`;
}

async function renderMyRequests() {
  setTitle('Requests', 'Your fund requests and their status');
  const list = await api('/api/me/requests');
  const nudge = state.info.user.email
    ? ''
    : `<a class="banner" href="#/account">${ICONS.bell}<span><b>Get an email</b> when your requests are approved or paid — add your email address</span><span class="go btn small">Add email</span></a>`;
  app.innerHTML = `
    ${nudge}
    <div class="mobile-only" style="justify-content:flex-end"><a class="btn" href="#/requests/new">${ICONS.send} Request funds</a></div>
    ${list.length ? `<div class="req-list">${list.map((r) => requestCard(r, { admin: false })).join('')}</div>` : `<section class="card empty">${ICONS.inbox}You haven't requested any funds yet.</section>`}`;
  app.querySelectorAll('[data-cancel]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Cancel this request?')) return;
      await api(`/api/me/requests/${b.dataset.cancel}`, { method: 'DELETE' });
      toast('Request cancelled');
      renderMyRequests();
    }),
  );
}

// Shrink photos before upload so they stay well under the size limit.
async function prepareReceipt(file) {
  if (file.type === 'application/pdf') {
    if (file.size > 4 * 1024 * 1024) throw new Error('That PDF is over 4 MB. Please use a smaller file or a screenshot.');
    return { blob: file, type: 'application/pdf', name: file.name };
  }
  if (!file.type.startsWith('image/')) throw new Error('Use a photo/screenshot (JPG, PNG) or a PDF.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This image type can't be read here. Please upload a JPG or PNG screenshot.");
  }
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
  return { blob, type: 'image/jpeg', name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
}

async function uploadReceipt(id, prepared) {
  const res = await fetch(`/api/admin/requests/${id}/receipt`, {
    method: 'POST',
    headers: { 'Content-Type': prepared.type, 'X-Filename': encodeURIComponent(prepared.name), 'X-Requested-With': 'prime-money' },
    body: prepared.blob,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
}

function dropzone() {
  return `
    <label class="drop" id="drop">
      <input type="file" name="receipt" accept="image/*,application/pdf">
      <span id="drop-body">${ICONS.upload}<b>Add the transfer receipt</b>Screenshot or PDF of the payment — tap to choose</span>
    </label>`;
}

function bindDropzone(el) {
  const drop = el.querySelector('#drop');
  const input = drop.querySelector('input');
  const body = drop.querySelector('#drop-body');
  const show = () => {
    const f = input.files[0];
    if (!f) return;
    body.innerHTML = f.type.startsWith('image/')
      ? `<img src="${URL.createObjectURL(f)}" alt="Receipt preview"><span>${esc(f.name)} · tap to change</span>`
      : `${ICONS.receipt}<b>${esc(f.name)}</b><span>tap to change</span>`;
  };
  input.addEventListener('change', show);
  ['dragover', 'dragenter'].forEach((ev) => drop.addEventListener(ev, (e) => (e.preventDefault(), drop.classList.add('over'))));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer.files.length) {
      input.files = e.dataTransfer.files;
      show();
    }
  });
  return () => input.files[0];
}

async function renderReviewRequests(filter = state.requestFilter || 'pending') {
  state.requestFilter = filter;
  setTitle('Fund requests', 'Approve, decline and attach payment receipts');
  const all = await api('/api/admin/requests');
  const list = filter === 'pending' ? all.filter((r) => r.status === 'pending') : all;
  const pendingCount = all.filter((r) => r.status === 'pending').length;
  if (state.info.pendingRequests !== pendingCount) {
    state.info.pendingRequests = pendingCount;
    renderShell();
  }
  app.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div class="seg">
        <button type="button" data-filter="pending" class="${filter === 'pending' ? 'on' : ''}">Pending (${pendingCount})</button>
        <button type="button" data-filter="all" class="${filter === 'all' ? 'on' : ''}">All requests</button>
      </div>
      <a class="btn soft small mobile-only" href="#/requests/new">${ICONS.send} Request funds</a>
    </div>
    ${list.length ? `<div class="req-list">${list.map((r) => requestCard(r, { admin: true })).join('')}</div>` : `<section class="card empty">${ICONS.inbox}${filter === 'pending' ? 'All caught up — no requests waiting.' : 'No fund requests yet.'}</section>`}`;

  const byId = (id) => all.find((x) => x.id === id);
  app.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => renderReviewRequests(b.dataset.filter)));
  app.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', async () => {
      await navigator.clipboard?.writeText(b.dataset.copy).catch(() => {});
      toast('Account number copied');
    }),
  );

  app.querySelectorAll('[data-approve]').forEach((b) =>
    b.addEventListener('click', () => {
      const r = byId(b.dataset.approve);
      const { el, close } = openModal(
        `Approve ${money(r.amount, { always: true })}`,
        `<p class="muted" style="margin:-8px 0 16px;font-size:14px">For <b style="color:var(--text)">${esc(r.member?.displayName)}</b> from their ${potLabel(r.pot).toLowerCase()} pot. Send the money to <b style="color:var(--text)">${esc(r.bankName)} · ${esc(r.accountNumber)} · ${esc(r.accountName)}</b>, then attach the receipt.</p>
        <form id="approve">
          ${dropzone()}
          <label>Note to ${esc(r.member?.displayName?.split(' ')[0] ?? 'member')} (optional) <input name="note" maxlength="300" placeholder="e.g. Sent via GTBank transfer"></label>
          <div class="error"></div>
          <button class="btn block" type="submit">Approve request</button>
          <p class="muted" style="font-size:12px;margin:10px 0 0;text-align:center">No receipt yet? You can approve now and attach it later.</p>
        </form>`,
      );
      const getFile = bindDropzone(el);
      onSubmit(el.querySelector('#approve'), async (d) => {
        const file = getFile();
        const prepared = file ? await prepareReceipt(file) : null; // validate before approving
        await api(`/api/admin/requests/${r.id}/decision`, { method: 'POST', body: { decision: 'approve', note: d.note, receiptFollows: Boolean(prepared) } });
        if (prepared) {
          try {
            await uploadReceipt(r.id, prepared);
          } catch (err) {
            close();
            toast(`Approved, but the receipt didn't upload: ${err.message}`);
            return renderReviewRequests();
          }
        }
        close();
        toast(prepared ? 'Approved and receipt attached' : 'Approved — attach the receipt when you have it');
        renderReviewRequests();
      });
    }),
  );

  app.querySelectorAll('[data-receipt]').forEach((b) =>
    b.addEventListener('click', () => {
      const r = byId(b.dataset.receipt);
      const { el, close } = openModal(
        'Attach payment receipt',
        `<p class="muted" style="margin:-8px 0 16px;font-size:14px">${esc(r.member?.displayName)} · ${money(r.amount, { always: true })} to ${esc(r.bankName)} ${esc(r.accountNumber)}</p>
        <form id="rcpt">${dropzone()}<div class="error"></div><button class="btn block" type="submit">Upload receipt</button></form>`,
      );
      const getFile = bindDropzone(el);
      onSubmit(el.querySelector('#rcpt'), async () => {
        const file = getFile();
        if (!file) throw new Error('Choose the receipt file first.');
        await uploadReceipt(r.id, await prepareReceipt(file));
        close();
        toast('Receipt attached');
        renderReviewRequests();
      });
    }),
  );

  app.querySelectorAll('[data-decline]').forEach((b) =>
    b.addEventListener('click', () => {
      const r = byId(b.dataset.decline);
      const { el, close } = openModal(
        'Decline request',
        `<p class="muted" style="margin:-8px 0 16px;font-size:14px">${esc(r.member?.displayName)} asked for ${money(r.amount, { always: true })} (${esc(r.title)}).</p>
        <form id="decline">
          <label>Reason (optional, the member will see it) <input name="note" maxlength="300" placeholder="e.g. Not in this month's budget"></label>
          <div class="error"></div>
          <button class="btn danger block" type="submit">Decline request</button>
        </form>`,
      );
      onSubmit(el.querySelector('#decline'), async (d) => {
        await api(`/api/admin/requests/${r.id}/decision`, { method: 'POST', body: { decision: 'decline', note: d.note } });
        close();
        toast('Request declined');
        renderReviewRequests();
      });
    }),
  );
}

// --- scouting -------------------------------------------------------------

const prettyDay = (day, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${day}T00:00:00`).toLocaleDateString(undefined, opts);
const shiftDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function statTiles(t, label) {
  return `
    <div class="mini-label">${esc(label)}</div>
    <div class="stat-tiles">
      <div><span class="ico dm">${ICONS.dm}</span><b>${t.dms}</b><small>Messages</small></div>
      <div><span class="ico post">${ICONS.post}</span><b>${t.posts}</b><small>Posts</small></div>
      <div><span class="ico eng">${ICONS.heartSm}</span><b>${t.engagements}</b><small>Comments</small></div>
      <div><span class="ico resp">${ICONS.reply}</span><b>${t.responses ?? 0}</b><small>Responses</small></div>
      <div><span class="ico podc">${ICONS.mic}</span><b>${t.podcasts}</b><small>Podcasts</small></div>
    </div>`;
}

function scoutingStatsCard(data) {
  return `
    <section class="card">
      <div class="card-head"><h2>Your progress</h2></div>
      <div class="streak"><span>🔥</span><div><b>${data.streak} day${data.streak === 1 ? '' : 's'}</b><small>${data.streak ? 'logging in a row' : 'Log today to start a streak'}</small></div></div>
      ${data.minimum ? `<div class="min-note" style="margin-bottom:16px">${ICONS.target} Minimum met on <b>${data.week.metDays} of the last 7 days</b></div>` : ''}
      ${statTiles(data.week, 'Last 7 days')}
      ${statTiles(data.month, 'This month')}
    </section>`;
}

function scoutingHistory(entries, title = 'History') {
  if (!entries.length) return `<section class="card"><div class="card-head"><h2>${esc(title)}</h2></div><div class="empty">${ICONS.inbox}No daily metrics logged yet.</div></section>`;
  return `
    <section class="card">
      <div class="card-head"><h2>${esc(title)}</h2><span class="sub">Last 60 days</span></div>
      <div class="day-list">
        ${entries
          .map(
            (e) => `
          <details class="day" ${e === entries[0] ? 'open' : ''}>
            <summary>
              <b>${esc(prettyDay(e.date))} ${e.metMinimum === undefined ? '' : e.metMinimum ? '<span class="pill active">Minimum met</span>' : '<span class="pill declined">Below minimum</span>'}</b>
              <span class="chips"><span>${ICONS.dm}${e.dms}</span><span>${ICONS.post}${e.posts}</span><span>${ICONS.heartSm}${e.engagements}</span><span title="Responses">${ICONS.reply}${e.responses ?? 0}</span><span>${ICONS.mic}${e.podcasts.length}</span>${e.optimised ? `<span title="Social media optimisation done">${ICONS.spark}Optimised</span>` : ''}${e.watchedPodcast ? `<span title="Watched the day's podcast">🎧${e.watchedPodcast === 'yes' ? '✓' : '✗'}</span>` : ''}${e.screenshots?.length ? `<span title="Screenshots">${ICONS.image}${e.screenshots.length}</span>` : ''}</span>
            </summary>
            ${
              e.upworkProposals || e.fiverrOffers || e.upworkNotes || e.fiverrNotes || e.watchedPodcast
                ? `<div class="day-extra">
              ${e.upworkProposals || e.upworkNotes ? `<span>Upwork: <b>${e.upworkProposals || 0}</b> proposal${e.upworkProposals === 1 ? '' : 's'}${e.upworkNotes ? ` · ${esc(e.upworkNotes)}` : ''}</span>` : ''}
              ${e.fiverrOffers || e.fiverrNotes ? `<span>Fiverr: <b>${e.fiverrOffers || 0}</b> offer${e.fiverrOffers === 1 ? '' : 's'}${e.fiverrNotes ? ` · ${esc(e.fiverrNotes)}` : ''}</span>` : ''}
              ${e.watchedPodcast ? `<span>Day's podcast: <b>${e.watchedPodcast === 'yes' ? 'Watched ✓' : 'Not watched'}</b>${e.podcastLesson ? ` · “${esc(e.podcastLesson)}”` : ''}</span>` : ''}
            </div>`
                : ''
            }
            ${e.screenshots?.length ? `<div class="shots view">${e.screenshots.map((u, i) => `<div class="shot"><a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Screenshot ${i + 1}" loading="lazy"></a></div>`).join('')}</div>` : ''}
            ${e.orders ? `<div class="pod"><div class="pod-title">${ICONS.bag}<b>Orders</b></div><p>${esc(e.orders)}</p></div>` : ''}
            ${
              e.podcasts.length
                ? e.podcasts
                    .map(
                      (p) => `<div class="pod"><div class="pod-title">${ICONS.mic}<b>${esc(p.title)}</b>${p.speaker ? `<span>· ${esc(p.speaker)}</span>` : ''}</div><p>${esc(p.lesson)}</p></div>`,
                    )
                    .join('')
                : e.watchedPodcast
                  ? ''
                  : '<p class="muted" style="margin:6px 0 0;font-size:13px">No podcasts this day.</p>'
            }
          </details>`,
          )
          .join('')}
      </div>
    </section>`;
}

async function renderMyScouting() {
  setTitle('Daily metrics', 'Log your outreach and learning every day');
  const data = await api('/api/me/scouting');
  const yesterday = shiftDay(data.today, -1);
  const t = data.entries.find((e) => e.date === data.today);
  const y = data.entries.find((e) => e.date === yesterday);
  const v = t || { dms: 0, posts: 0, engagements: 0, responses: 0, optimised: false, orders: '', podcasts: [] };
  const status = !t ? '<span class="pill declined">Not logged yet</span>' : t.metMinimum ? '<span class="pill active">Minimum met</span>' : '<span class="pill pending">Below minimum</span>';

  app.innerHTML = `
    <div class="grid">
      <div class="s7"><section class="card">
        <div class="card-head"><h2>Today's metrics</h2>${status}</div>
        <p class="muted" style="margin:-8px 0 14px;font-size:13px">${esc(prettyDay(data.today, { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
        ${minRow(ICONS.dm, 'dm', 'Scouting messages', v.dms, data.minimum.dms)}
        ${minRow(ICONS.post, 'post', 'Social media posts', v.posts, data.minimum.posts)}
        ${minRow(ICONS.heartSm, 'eng', 'Scouting comments', v.engagements, data.minimum.engagements)}
        <div class="ds-foot">
          <span>${ICONS.reply} <b>${v.responses ?? 0}</b> responses</span>
          <span>${ICONS.mic} <b>${v.podcasts.length}</b> podcast${v.podcasts.length === 1 ? '' : 's'}</span>
          <span>${ICONS.spark} Optimisation <b>${v.optimised ? 'done' : '—'}</b></span>
          ${v.orders ? `<span>${ICONS.bag} Orders: <b>${esc(v.orders)}</b></span>` : ''}
        </div>
        <button type="button" class="btn block big-log" id="log-today">${ICONS.plus} ${t ? 'Update today’s metrics' : 'Log today’s metrics'}</button>
        <button type="button" class="link-btn" id="log-yesterday" style="margin:12px auto 0;display:flex">${y ? 'Edit yesterday’s metrics' : 'Forgot yesterday? Log it here'}</button>
      </section></div>
      <div class="s5">${scoutingStatsCard(data)}</div>
      <div class="s12">${scoutingHistory(data.entries, 'Your daily metrics history')}</div>
    </div>`;
  app.querySelector('#log-today').addEventListener('click', () => openScoutingForm(data, data.today, renderMyScouting));
  app.querySelector('#log-yesterday').addEventListener('click', () => openScoutingForm(data, yesterday, renderMyScouting));
}

// The daily metrics form, in a pop-up (a bottom sheet on phones).
function openScoutingForm(data, day, onSaved) {
  const entry = data.entries.find((e) => e.date === day) || { dms: '', posts: '', engagements: '', responses: '', optimised: false, orders: '', podcasts: [], screenshots: [], upworkProposals: '', upworkNotes: '', fiverrOffers: '', fiverrNotes: '', watchedPodcast: null, podcastLesson: '' };
  const dayPodcast = data.podcastOn?.[day];
  const isToday = day === data.today;
  const { el, close } = openModal(
    isToday ? 'Today’s metrics' : 'Yesterday’s metrics',
    `<p class="muted" style="margin:-10px 0 14px;font-size:13px">${esc(prettyDay(day, { weekday: 'long', day: 'numeric', month: 'long' }))}${data.entries.some((e) => e.date === day) ? ' · already saved — you can update it' : ''}</p>
     <div class="min-note">${ICONS.target}<span>Daily minimum: <b>${data.minimum.dms} messages</b>, <b>${data.minimum.engagements} comments</b>, <b>${data.minimum.posts} posts</b></span></div>
     <form id="scout">
       <div class="num-row">
         <label><span class="num-ico dm">${ICONS.dm}</span>Scouting messages (DMs)<input name="dms" type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${esc(entry.dms)}">
           <span class="min-bar" data-min="dms"><span class="min-track"><span></span></span><small></small></span></label>
         <label><span class="num-ico eng">${ICONS.heartSm}</span>Scouting comments<input name="engagements" type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${esc(entry.engagements)}">
           <span class="min-bar" data-min="engagements"><span class="min-track"><span></span></span><small></small></span></label>
         <label><span class="num-ico post">${ICONS.post}</span>Social media posts<input name="posts" type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${esc(entry.posts)}">
           <span class="min-bar" data-min="posts"><span class="min-track"><span></span></span><small></small></span></label>
         <label><span class="num-ico resp">${ICONS.reply}</span>Responses<input name="responses" type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${esc(entry.responses ?? '')}">
           <small class="muted hint">People who replied to you</small></label>
         <label><span class="num-ico bagc">${ICONS.bag}</span>Orders<input name="orders" maxlength="300" placeholder="e.g. incoming, 2 closed" value="${esc(entry.orders ?? '')}" style="font-size:16px;font-weight:600">
           <small class="muted hint">Any orders today</small></label>
         <label class="opt-box"><span class="num-ico sparkc">${ICONS.spark}</span>Social media optimisation
           <span class="opt-check"><input name="optimised" type="checkbox" ${entry.optimised ? 'checked' : ''}><span>Done</span></span></label>
       </div>
       <div class="card-head" style="margin:8px 0 6px"><h2 style="font-size:15px">${ICONS.image} Screenshots of your messages</h2></div>
       <p class="muted" style="margin:0 0 10px;font-size:13px">If you sent any scouting messages${isToday ? ' today' : ''}, attach at least one screenshot of them. No messages? You can skip this.</p>
       <div class="shots" id="shots"></div>
       <label class="btn soft small shot-add">${ICONS.plus} Add screenshots<input type="file" accept="image/*" multiple id="shot-input" hidden></label>

       <div class="card-head" style="margin:20px 0 10px"><h2 style="font-size:15px">Upwork &amp; Fiverr</h2></div>
       <div class="plat-grid">
         <div class="plat upwork"><div class="plat-name"><span class="plat-dot"></span>Upwork</div>
           <label>Proposals sent <input name="upworkProposals" type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${esc(entry.upworkProposals || '')}"></label>
           <label>Anything else? <input name="upworkNotes" maxlength="300" placeholder="e.g. updated profile, 1 interview" value="${esc(entry.upworkNotes || '')}"></label></div>
         <div class="plat fiverr"><div class="plat-name"><span class="plat-dot"></span>Fiverr</div>
           <label>Offers / briefs sent <input name="fiverrOffers" type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${esc(entry.fiverrOffers || '')}"></label>
           <label>Anything else? <input name="fiverrNotes" maxlength="300" placeholder="e.g. new gig, replied to 2 buyers" value="${esc(entry.fiverrNotes || '')}"></label></div>
       </div>

       ${
         dayPodcast
           ? `<div class="watch-q">
         <div class="watch-head">🎧 Did you watch ${isToday ? "today's" : "yesterday's"} podcast?</div>
         <div class="watch-title">${esc(dayPodcast.map((x) => x.title).join(' · '))}</div>
         <div class="toggle2 watch-toggle" role="group">
           <button type="button" data-watch="yes" class="${entry.watchedPodcast === 'yes' ? 'on' : ''}">Yes, I watched it</button>
           <button type="button" data-watch="no" class="${entry.watchedPodcast === 'no' ? 'on' : ''}">Not yet</button>
         </div>
         <label class="watch-lesson" ${entry.watchedPodcast === 'yes' ? '' : 'hidden'}>One thing you learned (optional) <textarea name="podcastLesson" rows="2" maxlength="1000" placeholder="The key idea you'll use">${esc(entry.podcastLesson || '')}</textarea></label>
       </div>`
           : ''
       }

       <div class="card-head" style="margin:8px 0 12px"><h2 style="font-size:15px">${ICONS.mic} Other podcasts watched</h2></div>
       <div id="pods"></div>
       <button type="button" class="btn soft small" id="add-pod">${ICONS.plus} Add podcast</button>
       <div class="error" style="margin-top:12px"></div>
       <div class="sheet-actions"><button type="button" class="btn outline" data-close>Cancel</button><button class="btn" type="submit">Save metrics</button></div>
     </form>`,
    { sheet: true, sticky: true },
  );
  const form = el.querySelector('#scout');
  // Live progress towards the daily minimum.
  const updateMins = () => {
    for (const key of ['dms', 'posts', 'engagements']) {
      const val = Number(form.elements[key].value) || 0;
      const min = data.minimum[key];
      const bar = form.querySelector(`[data-min="${key}"]`);
      const met = val >= min;
      bar.classList.toggle('met', met);
      bar.querySelector('.min-track span').style.width = `${min ? Math.min(100, (val / min) * 100) : 100}%`;
      bar.querySelector('small').textContent = met ? `✓ Minimum met (${min})` : `${min - val} more to reach ${min}`;
    }
  };
  form.addEventListener('input', updateMins);
  updateMins();
  const pods = el.querySelector('#pods');
  const addPod = (p = {}) => {
    const row = document.createElement('div');
    row.className = 'pod-row';
    row.innerHTML = `
      <div class="row2">
        <label>Podcast / episode <input class="p-title" maxlength="150" placeholder="e.g. Beat procrastination" value="${esc(p.title || '')}"></label>
        <label>Who was speaking <input class="p-speaker" maxlength="100" placeholder="e.g. Myron Golden" value="${esc(p.speaker || '')}"></label>
      </div>
      <label>What did you learn? <textarea class="p-lesson" rows="3" maxlength="1500" placeholder="The key lessons you took away">${esc(p.lesson || '')}</textarea></label>
      <button type="button" class="link-btn remove-pod" style="color:var(--expense)">${ICONS.trash} Remove</button>`;
    row.querySelector('.remove-pod').addEventListener('click', () => row.remove());
    pods.appendChild(row);
    return row;
  };
  entry.podcasts.forEach(addPod);

  // Screenshots: each one uploads as soon as it's picked.
  const shots = [...(entry.screenshots || [])];
  let uploading = 0;
  const shotBox = el.querySelector('#shots');
  const drawShots = () => {
    shotBox.innerHTML =
      shots.map((u, i) => `<div class="shot"><img src="${esc(u)}" alt="Screenshot ${i + 1}"><button type="button" class="shot-x" data-shot="${i}" aria-label="Remove">×</button></div>`).join('') +
      Array.from({ length: uploading }, () => '<div class="shot loading"><span>Uploading…</span></div>').join('');
    shotBox.querySelectorAll('[data-shot]').forEach((b) =>
      b.addEventListener('click', () => {
        shots.splice(Number(b.dataset.shot), 1);
        drawShots();
      }),
    );
  };
  drawShots();
  el.querySelector('#shot-input').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, 10 - shots.length);
    e.target.value = '';
    if (!files.length) return toast('Up to 10 screenshots per day.');
    uploading += files.length;
    drawShots();
    await Promise.all(
      files.map(async (f, i) => {
        try {
          shots.push(await uploadPicture(f, { folder: 'scouting', name: `${day}-${i + 1}`, handleUploadUrl: '/api/me/scouting/upload', max: 1600 }));
        } catch (err) {
          toast(err.message);
        } finally {
          uploading--;
          drawShots();
        }
      }),
    );
  });

  // The podcast question.
  let watched = entry.watchedPodcast || null;
  el.querySelectorAll('[data-watch]').forEach((b) =>
    b.addEventListener('click', () => {
      watched = b.dataset.watch;
      el.querySelectorAll('[data-watch]').forEach((x) => x.classList.toggle('on', x === b));
      el.querySelector('.watch-lesson').hidden = watched !== 'yes';
    }),
  );
  el.querySelector('#add-pod').addEventListener('click', () => addPod().querySelector('.p-title').focus());
  onSubmit(form, async (d) => {
    const podcasts = [...pods.querySelectorAll('.pod-row')].map((r) => ({
      title: r.querySelector('.p-title').value,
      speaker: r.querySelector('.p-speaker').value,
      lesson: r.querySelector('.p-lesson').value,
    }));
    if (uploading) throw new Error('Wait for the screenshots to finish uploading.');
    if (Number(d.dms) > 0 && !shots.length) throw new Error(`You sent ${d.dms} scouting message${Number(d.dms) === 1 ? '' : 's'} — attach at least one screenshot of them (or set messages to 0).`);
    if (dayPodcast && !watched) throw new Error(`Answer the podcast question: did you watch ${isToday ? "today's" : "yesterday's"} podcast?`);
    await api(`/api/me/scouting/${day}`, {
      method: 'PUT',
      body: {
        dms: d.dms, posts: d.posts, engagements: d.engagements, responses: d.responses, orders: d.orders, optimised: form.elements.optimised.checked, podcasts,
        screenshots: shots,
        upworkProposals: d.upworkProposals || 0, upworkNotes: d.upworkNotes, fiverrOffers: d.fiverrOffers || 0, fiverrNotes: d.fiverrNotes,
        watchedPodcast: watched, podcastLesson: d.podcastLesson || '',
      },
    });
    const met = ['dms', 'posts', 'engagements'].every((k) => Number(d[k]) >= data.minimum[k]);
    close();
    toast(met ? 'Daily metrics saved — minimum met 💪' : 'Saved — still below the daily minimum');
    onSaved();
  });
}

async function renderScoutingBoard() {
  setTitle('Daily metrics', "Your team's daily outreach");
  const data = await api('/api/admin/scouting');
  const logged = data.members.filter((m) => m.today).length;
  const rows = data.members
    .map(
      (m, i) => `
    <tr class="clickable" data-scout="${esc(m.id)}">
      <td><div class="person">${avatar(m, `sm ${m.role === 'admin' ? '' : 'blue'}`)}<div><strong>${i < 3 && m.week.dms ? ['🥇', '🥈', '🥉'][i] + ' ' : ''}${esc(m.displayName)}</strong><div class="sub">${m.username ? '@' + esc(m.username) : ''}</div></div></div></td>
      <td>${!m.today ? '<span class="pill declined">Not yet</span>' : m.today.metMinimum ? '<span class="pill active">Minimum met</span>' : '<span class="pill pending">Below minimum</span>'}</td>
      <td class="num ${m.today ? (m.today.dms >= data.minimum.dms ? 'pos' : 'neg') : ''}"><b>${m.today ? m.today.dms : '—'}</b></td>
      <td class="num ${m.today ? (m.today.posts >= data.minimum.posts ? 'pos' : 'neg') : ''}"><b>${m.today ? m.today.posts : '—'}</b></td>
      <td class="num ${m.today ? (m.today.engagements >= data.minimum.engagements ? 'pos' : 'neg') : ''}"><b>${m.today ? m.today.engagements : '—'}</b></td>
      <td class="num">${m.today ? m.today.responses : '—'}</td>
      <td class="num">${m.today ? (m.today.optimised ? '<span class="pos">✓</span>' : '—') : '—'}</td>
      <td class="num">${m.today ? m.today.podcasts.length : '—'}</td>
      <td class="num"><b>${m.week.dms}</b> / ${m.week.posts} / ${m.week.engagements}</td>
      <td class="num">${m.week.metDays}/7</td>
      <td class="num">${m.streak ? `🔥 ${m.streak}` : '0'}</td>
    </tr>`,
    )
    .join('');
  const team = data.members.reduce(
    (t, m) => ({ dms: t.dms + m.week.dms, posts: t.posts + m.week.posts, engagements: t.engagements + m.week.engagements, responses: t.responses + m.week.responses, podcasts: t.podcasts + m.week.podcasts }),
    { dms: 0, posts: 0, engagements: 0, responses: 0, podcasts: 0 },
  );
  app.innerHTML = `
    <div class="grid">
      <div class="s4"><section class="card">
        <div class="card-head"><h2>Today</h2><span class="sub">${esc(prettyDay(data.today, { weekday: 'long', day: 'numeric', month: 'long' }))}</span></div>
        <div class="big-count"><b>${logged}</b><span>of ${data.members.length} logged</span></div>
        <div class="track" style="margin-top:12px"><div style="width:${data.members.length ? (logged / data.members.length) * 100 : 0}%;background:var(--income)"></div></div>
        <p class="muted" style="font-size:13px;margin:12px 0 0">${data.members.filter((m) => m.today?.metMinimum).length} hit the minimum today. Anyone who hasn't logged by 7pm gets a reminder by email and phone notification.</p>
      </section></div>
      <div class="s8"><section class="card">${statTiles(team, 'Whole team · last 7 days')}
        <form id="min-form" class="inline-form">
          <label>Daily minimum messages <input name="dms" type="number" min="0" step="1" value="${data.minimum.dms}"></label>
          <label>Daily minimum posts <input name="posts" type="number" min="0" step="1" value="${data.minimum.posts}"></label>
          <label>Daily minimum comments <input name="engagements" type="number" min="0" step="1" value="${data.minimum.engagements}"></label>
          <button class="btn soft" type="submit">Save minimum</button>
        </form>
        <div class="error" id="min-err"></div>
      </section></div>
      <div class="s12"><section class="card">
        <div class="card-head"><h2>Team board</h2><span class="sub">Ranked by DMs in the last 7 days · click a member for their history</span></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Member</th><th>Today</th><th class="num">DMs</th><th class="num">Posts</th><th class="num">Comm.</th><th class="num">Resp.</th><th class="num" title="Social media optimisation">Optim.</th><th class="num">Podcasts</th><th class="num">7 days (msg / post / comm.)</th><th class="num">Min. met</th><th class="num">Streak</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </section></div>
    </div>`;
  app.querySelectorAll('[data-scout]').forEach((r) => r.addEventListener('click', () => (location.hash = `#/scouting/${r.dataset.scout}`)));
  onSubmit(app.querySelector('#min-form'), async (d) => {
    try {
      state.info.scoutingMinimum = await api('/api/admin/scouting-minimum', { method: 'PUT', body: { dms: d.dms, posts: d.posts, engagements: d.engagements } });
      toast('Daily minimum updated');
      renderScoutingBoard();
    } catch (err) {
      app.querySelector('#min-err').textContent = err.message;
    }
  });
}

async function renderMemberScouting(id) {
  const data = await api(`/api/admin/members/${id}/scouting`);
  setTitle(`${data.member.displayName} · Daily metrics`, data.member.username ? '@' + data.member.username : '');
  app.innerHTML = `
    <a class="link-btn" href="#/scouting">${ICONS.left} Back to team board</a>
    <div class="grid">
      <div class="s5">${scoutingStatsCard(data).replace('Your progress', 'Progress')}</div>
      <div class="s7">${scoutingHistory(data.entries, 'Daily log')}</div>
    </div>`;
}

// --- goals ------------------------------------------------------------------

function goalList(goals, { editable }) {
  if (!goals.length) return `<div class="empty">${ICONS.target.replace('width="20" height="20"', 'width="28" height="28"')}No goals for this month yet.</div>`;
  return `<ul class="goal-list">${goals
    .map(
      (g) => `<li class="goal ${g.done ? 'done' : ''}">
        <label>
          <input type="checkbox" ${g.done ? 'checked' : ''} ${editable ? `data-goal="${esc(g.id)}"` : 'disabled'}>
          <span class="box">${ICONS.check}</span>
          <span class="goal-text">${esc(g.text)}</span>
        </label>
        ${g.done && g.doneAt ? `<small>Done ${esc(prettyDay(g.doneAt, { day: 'numeric', month: 'short' }))}</small>` : ''}
      </li>`,
    )
    .join('')}</ul>`;
}

function progressBar(goals) {
  const done = goals.filter((g) => g.done).length;
  const pct = goals.length ? Math.round((done / goals.length) * 100) : 0;
  return `<div class="goal-progress"><div><b>${done} of ${goals.length}</b> done</div><span>${pct}%</span></div>
    <div class="track" style="height:10px"><div style="width:${pct}%;background:linear-gradient(90deg,var(--gold-bright),var(--gold))"></div></div>`;
}

function minRow(icon, cls, label, value, min) {
  const met = value >= min;
  const pct = min ? Math.min(100, (value / min) * 100) : 100;
  return `<div class="ds-row">
    <span class="ds-ico ${cls}">${icon}</span>
    <div><div class="ds-top"><span>${label}</span><b class="${met ? 'pos' : ''}">${value}<small> / ${min}</small></b></div>
    <div class="track"><div style="width:${pct}%;background:${met ? 'var(--income)' : 'var(--gold)'}"></div></div></div>
  </div>`;
}

function myScoutingCard(data) {
  const t = data.entries.find((e) => e.date === data.today);
  const v = t || { dms: 0, posts: 0, engagements: 0, responses: 0, podcasts: [] };
  const status = !t ? '<span class="pill declined">Not logged</span>' : t.metMinimum ? '<span class="pill active">Minimum met</span>' : '<span class="pill pending">Below minimum</span>';
  return `
    <section class="card">
      <div class="card-head"><h2>Today's metrics</h2>${status}</div>
      ${minRow(ICONS.dm, 'dm', 'Scouting messages', v.dms, data.minimum.dms)}
      ${minRow(ICONS.post, 'post', 'Posts', v.posts, data.minimum.posts)}
      ${minRow(ICONS.heartSm, 'eng', 'Scouting comments', v.engagements, data.minimum.engagements)}
      <div class="ds-foot"><span>🔥 <b>${data.streak}</b> day streak</span><span>Minimum met <b>${data.week.metDays}/7</b> days</span><span>${ICONS.reply} <b>${v.responses}</b> response${v.responses === 1 ? '' : 's'}</span><span>${ICONS.mic} <b>${v.podcasts.length}</b> podcast${v.podcasts.length === 1 ? '' : 's'} today</span></div>
      <button type="button" class="btn ${t ? 'soft' : ''} block" id="log-scout">${t ? 'Update today’s metrics' : 'Log today’s metrics'}</button>
    </section>`;
}

function teamScoutingCard(data) {
  const logged = data.members.filter((m) => m.today).length;
  const met = data.members.filter((m) => m.today?.metMinimum).length;
  return `
    <section class="card">
      <div class="card-head"><h2>Team daily metrics today</h2><a class="link-btn" href="#/scouting">Board</a></div>
      <div class="ds-summary"><div><b>${logged}/${data.members.length}</b><small>logged</small></div><div><b class="pos">${met}</b><small>hit the minimum</small></div></div>
      ${
        data.members.length
          ? `<ul class="tx-list">${data.members
              .map(
                (m) => `<li class="tx">${avatar(m, 'sm blue')}
                  <div style="min-width:0"><div class="tx-title">${esc(m.displayName)}</div>
                  <div class="tx-sub">${m.today ? `${m.today.dms} messages · ${m.today.posts} posts · ${m.today.engagements} comments · ${m.today.responses} responses` : 'Not logged yet'}</div></div>
                  ${!m.today ? '<span class="pill declined">Not yet</span>' : m.today.metMinimum ? '<span class="pill active">Met</span>' : '<span class="pill pending">Below</span>'}</li>`,
              )
              .join('')}</ul>`
          : `<div class="empty">${ICONS.inbox}No members yet.</div>`
      }
    </section>`;
}

function myGoalsCard(data) {
  const shown = data.goals.slice(0, 6);
  const more = data.goals.length - shown.length;
  return `
    <section class="card">
      <div class="card-head"><h2>My goals · ${esc(monthLabel(data.month, true))}</h2><a class="link-btn" href="#/goals">${data.goals.length ? 'View all' : ''}</a></div>
      ${data.comment ? goalCommentBox({ text: data.comment, by: data.commentBy, at: data.commentAt, month: data.month }) : ''}
      ${
        data.goals.length
          ? `${progressBar(data.goals)}<div style="margin-top:14px">${goalList(shown, { editable: true })}</div>
             ${more > 0 ? `<a class="link-btn" style="margin-top:12px" href="#/goals">+ ${more} more goal${more > 1 ? 's' : ''}</a>` : ''}`
          : `<div class="empty">${ICONS.target.replace('width="20" height="20"', 'width="28" height="28"')}No goals set for this month yet.</div>
             ${data.canAdd ? '<a class="btn block" href="#/goals">Set my goals</a>' : ''}`
      }
    </section>`;
}

function teamGoalsCard(data) {
  const members = data.members.filter((m) => m.goals.length);
  return `
    <section class="card">
      <div class="card-head"><h2>Team goals · ${esc(monthLabel(data.month, true))}</h2><a class="link-btn" href="#/goals">View all</a></div>
      ${
        members.length
          ? `<div class="team-goals">${members
              .map((m) => {
                const done = m.goals.filter((g) => g.done).length;
                const pct = Math.round((done / m.goals.length) * 100);
                return `<div class="tg-row">${avatar(m, 'sm blue')}
                  <div><div class="tg-name"><b>${esc(m.displayName)}</b><span>${done}/${m.goals.length}</span></div>
                  <div class="track"><div style="width:${pct}%;background:linear-gradient(90deg,var(--gold-bright),var(--gold))"></div></div></div></div>`;
              })
              .join('')}</div>`
          : `<div class="empty">${ICONS.target.replace('width="20" height="20"', 'width="28" height="28"')}No one has sent goals for this month yet.</div>`
      }
    </section>`;
}

// Ticking a goal off (members only), shared by the dashboard and Goals page.
function bindGoalChecks(rerender) {
  app.querySelectorAll('[data-goal]').forEach((c) =>
    c.addEventListener('change', async () => {
      c.closest('.goal').classList.toggle('done', c.checked);
      try {
        await api(`/api/me/goals/${c.dataset.goal}`, { method: 'PATCH', body: { done: c.checked } });
        if (c.checked) toast('Nice work — goal completed 🎉');
      } catch (err) {
        toast(err.message);
      }
      rerender();
    }),
  );
}

// Monthly / Yearly switch at the top of the Goals pages.
// The admin also gets Team / Mine, to set their own goals as well.
const goalTabs = (tab, mine = false) => {
  const isAdmin = state.info.user.role === 'admin';
  const sfx = isAdmin && mine ? '/mine' : '';
  const main = `<div class="lib-tabs seg"><a href="#/goals${sfx}" class="${tab === 'monthly' ? 'on' : ''}">${ICONS.target} Monthly goals</a><a href="#/goals/yearly${sfx}" class="${tab === 'yearly' ? 'on' : ''}">${ICONS.flag} Yearly goals</a></div>`;
  if (!isAdmin) return main;
  const base = tab === 'yearly' ? '#/goals/yearly' : '#/goals';
  return `${main}<div class="goal-who"><a href="${base}" class="${mine ? '' : 'on'}">${ICONS.team} Team</a><a href="${base}/mine" class="${mine ? 'on' : ''}">${ICONS.user} My goals</a></div>`;
};

const YEAR_CAT_META = {
  business: { icon: '💼', c: '#2b5ce6' },
  personal: { icon: '🌱', c: '#12a46a' },
  event: { icon: '🎉', c: '#e5487a' },
  financial: { icon: '💰', c: '#e0ad3c' },
  health: { icon: '💪', c: '#ef6b3a' },
  academic: { icon: '🎓', c: '#7c5ce6' },
  relationship: { icon: '❤️', c: '#e5484d' },
  spiritual: { icon: '🙏', c: '#0ea5b7' },
};
state.goalYear = new Date().getFullYear();
const yearNav = (year) => {
  const now = new Date().getFullYear();
  return `<div class="month-nav"><button type="button" data-year="-1" ${year <= now - 1 ? 'disabled' : ''} aria-label="Previous year">${ICONS.left}</button><b>${year}</b><button type="button" data-year="1" ${year >= now + 1 ? 'disabled' : ''} aria-label="Next year">${ICONS.right}</button></div>`;
};
const bindYearNav = (rerender) =>
  app.querySelectorAll('[data-year]').forEach((b) =>
    b.addEventListener('click', () => {
      state.goalYear += Number(b.dataset.year);
      rerender();
    }),
  );

async function renderMyYearGoals() {
  const year = state.goalYear;
  setTitle('Goals', `Your goals for ${year}`);
  const data = await api(`/api/me/yearly-goals?year=${year}`);
  const pct = data.total ? Math.round((data.done / data.total) * 100) : 0;
  const nextYearHint = new Date().getMonth() === 11 && year === new Date().getFullYear();
  app.innerHTML = `
    ${goalTabs('yearly', true)}
    <div class="grid">
      <div class="s12"><section class="card year-head">
        <div class="card-head"><h2>My ${year} goals</h2>${yearNav(year)}</div>
        <div class="year-progress"><div class="inc-track"><span style="width:${pct}%" class="${pct === 100 && data.total ? 'won' : ''}"></span></div>
          <span><b>${data.done}</b> of <b>${data.total}</b> achieved${data.total ? ` · ${pct}%` : ''}</span></div>
        ${nextYearHint ? `<p class="muted" style="margin:10px 0 0;font-size:13px">Planning ahead? Tap › to set your ${year + 1} goals.</p>` : ''}
      </section></div>
      ${data.categories
        .map((c) => {
          const meta = YEAR_CAT_META[c.key];
          const done = c.goals.filter((g) => g.done).length;
          return `<div class="s6"><section class="card ycat" style="--yc:${meta.c}">
            <div class="ycat-head"><span class="ycat-ico">${meta.icon}</span><h3>${esc(c.label)}</h3>${c.goals.length ? `<span class="ycat-count">${done}/${c.goals.length}</span>` : ''}</div>
            ${
              c.goals.length
                ? `<ul class="ygoals">${c.goals
                    .map(
                      (g) => `<li class="${g.done ? 'done' : ''}">
                  <label class="todo-check"><input type="checkbox" data-ygoal="${esc(g.id)}" ${g.done ? 'checked' : ''}><span></span></label>
                  <span class="ygoal-text">${esc(g.text)}${g.done && g.doneAt ? `<small>Achieved ${esc(prettyDay(g.doneAt, { day: 'numeric', month: 'short' }))}</small>` : ''}</span>
                  <button type="button" class="icon-btn flat del" data-ydel="${esc(g.id)}" aria-label="Remove">${ICONS.trash}</button></li>`,
                    )
                    .join('')}</ul>`
                : ''
            }
            <form class="yadd" data-cat="${c.key}"><input name="text" maxlength="200" autocomplete="off" placeholder="${(() => { const n = c.label.replace(/ goals$/i, '').toLowerCase(); return `Add ${/^[aeiou]/.test(n) ? 'an' : 'a'} ${esc(n)} goal`; })()}"><button class="btn small" type="submit" aria-label="Add">${ICONS.plus}</button></form>
          </section></div>`;
        })
        .join('')}
    </div>`;
  bindYearNav(renderMyYearGoals);
  app.querySelectorAll('.yadd').forEach((f) =>
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = f.elements.text.value.trim();
      if (!text) return;
      f.querySelector('button').disabled = true;
      try {
        await api('/api/me/yearly-goals', { method: 'POST', body: { year, category: f.dataset.cat, text } });
        await renderMyYearGoals();
        app.querySelector(`.yadd[data-cat="${f.dataset.cat}"] input`)?.focus();
      } catch (err) {
        toast(err.message);
        f.querySelector('button').disabled = false;
      }
    }),
  );
  app.querySelectorAll('[data-ygoal]').forEach((c) =>
    c.addEventListener('change', async () => {
      await api(`/api/me/yearly-goals/${year}/${c.dataset.ygoal}`, { method: 'PATCH', body: { done: c.checked } });
      if (c.checked) toast('Goal achieved 🎉');
      renderMyYearGoals();
    }),
  );
  app.querySelectorAll('[data-ydel]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Remove this goal?')) return;
      await api(`/api/me/yearly-goals/${year}/${b.dataset.ydel}`, { method: 'DELETE' });
      renderMyYearGoals();
    }),
  );
}

async function renderYearGoalsBoard() {
  const year = state.goalYear;
  setTitle('Goals', `Your team's goals for ${year}`);
  const data = await api(`/api/admin/yearly-goals?year=${year}`);
  app.innerHTML = `
    ${goalTabs('yearly')}
    <div class="grid">
      <div class="s12"><section class="card"><div class="card-head"><h2>Team goals for ${year}</h2>${yearNav(year)}</div>
        <p class="muted" style="margin:0;font-size:14px">Each member sets their yearly goals in eight areas of life. Tap a member to see theirs.</p></section></div>
      ${
        data.members.length
          ? data.members
              .map((m) => {
                const pct = m.total ? Math.round((m.done / m.total) * 100) : 0;
                return `<div class="s12"><details class="card ymember">
              <summary><div class="person">${avatar(m, 'sm blue')}<div><strong>${esc(m.name)}</strong><div class="sub">${m.total ? `${m.done} of ${m.total} achieved · ${pct}%` : 'No yearly goals yet'}</div></div></div>
                <span class="ymember-cats">${m.categories.filter((c) => c.goals.length).map((c) => `<span title="${esc(c.label)}">${YEAR_CAT_META[c.key].icon}</span>`).join('')}</span></summary>
              ${
                m.total
                  ? `<div class="ymember-grid">${m.categories
                      .filter((c) => c.goals.length)
                      .map(
                        (c) => `<div class="ymember-cat" style="--yc:${YEAR_CAT_META[c.key].c}"><b>${YEAR_CAT_META[c.key].icon} ${esc(c.label)}</b><ul>${c.goals
                          .map((g) => `<li class="${g.done ? 'done' : ''}">${g.done ? '✓' : '○'} ${esc(g.text)}</li>`)
                          .join('')}</ul></div>`,
                      )
                      .join('')}</div>`
                  : '<p class="muted" style="margin:12px 0 0">They haven\'t set any goals for this year yet.</p>'
              }
            </details></div>`;
              })
              .join('')
          : `<div class="s12"><section class="card"><div class="empty">${ICONS.team}No members yet.</div></section></div>`
      }
    </div>`;
  bindYearNav(renderYearGoalsBoard);
}

async function renderMyGoals() {
  setTitle('Goals', 'Your monthly goals');
  const data = await api(`/api/me/goals?month=${state.month}`);
  if (data.comment && state.info.goalComment?.month === data.month) {
    markGoalCommentRead();
    renderShell();
  }
  const isAdmin = state.info.user.role === 'admin';
  app.innerHTML = `
    ${goalTabs('monthly', true)}
    <div class="grid">
      <div class="s7"><section class="card">
        <div class="card-head"><h2>${esc(monthLabel(state.month))}</h2>${monthNav()}</div>
        ${data.comment ? goalCommentBox({ text: data.comment, by: data.commentBy, at: data.commentAt, month: data.month }) : ''}
        ${progressBar(data.goals)}
        <div style="margin-top:18px">${goalList(data.goals, { editable: true })}</div>
      </section></div>
      <div class="s5">
        ${
          data.canAdd
            ? `<section class="card">
          <div class="card-head"><h2>Add goals</h2></div>
          ${data.carryOver ? `<div class="warn" style="margin-bottom:14px;display:flex;align-items:center;gap:10px;justify-content:space-between">You have ${data.carryOver} unfinished goal${data.carryOver > 1 ? 's' : ''} from ${esc(monthLabel(shiftMonth(state.month, -1)))}. <button type="button" class="btn small" id="carry">Carry over</button></div>` : ''}
          <form id="goals-form">
            <label>Your goals — one per line <textarea name="goals" rows="6" placeholder="Close 3 new clients&#10;Post every day&#10;Read 2 books"></textarea></label>
            <div class="error"></div>
            <button class="btn block" type="submit">${ICONS.send} ${isAdmin ? 'Save my goals' : 'Send to admin'}</button>
            <p class="muted" style="font-size:12px;margin:10px 0 0;text-align:center">Once ${isAdmin ? 'saved' : 'sent'}, goals can't be edited or deleted — you can only add more and tick them off.</p>
          </form>
        </section>`
            : `<section class="card"><div class="card-head"><h2>Past month</h2></div><p class="muted" style="margin:0">Goals can only be added for this month or next month. You can still tick these off.</p></section>`
        }
      </div>
    </div>`;
  bindMonthNav(renderMyGoals);
  bindGoalChecks(renderMyGoals);
  app.querySelector('#carry')?.addEventListener('click', async () => {
    await api('/api/me/goals/carry-over', { method: 'POST', body: { month: state.month } });
    toast('Unfinished goals carried over');
    renderMyGoals();
  });
  const form = app.querySelector('#goals-form');
  if (form) {
    onSubmit(form, async (d) => {
      const goals = d.goals.split('\n').map((g) => g.trim()).filter(Boolean);
      if (!goals.length) throw new Error('Write at least one goal.');
      if (!confirm(`${isAdmin ? 'Save' : 'Send'} ${goals.length} goal${goals.length > 1 ? 's' : ''}${isAdmin ? '' : ' to your admin'}? They can't be edited or deleted afterwards.`)) return;
      await api('/api/me/goals', { method: 'POST', body: { month: state.month, goals } });
      toast(isAdmin ? 'Your goals are saved' : 'Goals sent to your admin');
      renderMyGoals();
    });
  }
}

async function renderGoalsBoard() {
  setTitle('Goals', "Your team's monthly goals");
  const data = await api(`/api/admin/goals?month=${state.month}`);
  const tabsHtml = goalTabs('monthly');
  const cards = data.members
    .map(
      (m) => `
    <div class="s6"><section class="card">
      <div class="card-head"><div class="person">${avatar(m, `sm ${m.role === 'admin' ? '' : 'blue'}`)}<div><strong>${esc(m.displayName)}</strong><div class="sub">${m.username ? '@' + esc(m.username) : ''}</div></div></div></div>
      ${m.goals.length ? progressBar(m.goals) : ''}
      <div style="margin-top:14px">${goalList(m.goals, { editable: false })}</div>
      <form class="comment-form" data-user="${esc(m.id)}" style="margin-top:14px">
        <label>Your comment <textarea name="comment" rows="2" maxlength="1000" placeholder="Feedback for ${esc(m.displayName.split(' ')[0])}">${esc(m.comment)}</textarea></label>
        <div class="error"></div>
        <button class="btn soft small" type="submit">Save comment</button>
      </form>
    </section></div>`,
    )
    .join('');
  const all = data.members.flatMap((m) => m.goals);
  app.innerHTML = `${tabsHtml}
    <div class="grid">
      <div class="s12"><section class="card">
        <div class="card-head"><h2>${esc(monthLabel(state.month))}</h2>${monthNav()}</div>
        ${all.length ? progressBar(all) : '<p class="muted" style="margin:0">No goals have been sent for this month yet.</p>'}
      </section></div>
      ${cards}
    </div>`;
  bindMonthNav(renderGoalsBoard);
  app.querySelectorAll('.comment-form').forEach((f) =>
    onSubmit(f, async (d) => {
      await api('/api/admin/goals/comment', { method: 'PUT', body: { userId: f.dataset.user, month: state.month, comment: d.comment } });
      toast('Comment saved');
    }),
  );
}

// --- account --------------------------------------------------------------

function renderAccount() {
  const u = state.info.user;
  setTitle('Account', 'Your profile and password');
  app.innerHTML = `
    <div class="grid">
      <div class="s7"><section class="card profile-card">
        <div class="card-head"><h2>Profile picture</h2></div>
        <div class="profile-row">
          ${avatar(u, 'xl')}
          <div class="profile-act">
            <b>${esc(u.displayName)}</b>
            <span class="muted">Your team sees this picture next to your name.</span>
            <div class="profile-btns">
              <label class="btn small" id="photo-btn">${ICONS.image} ${state.info.avatars?.[u.id] ? 'Change picture' : 'Add a picture'}<input type="file" accept="image/*" id="photo-input" hidden></label>
              ${state.info.avatars?.[u.id] ? '<button type="button" class="btn soft small" id="photo-remove">Remove</button>' : ''}
            </div>
          </div>
        </div>
      </section></div>
      <div class="s5"><section class="card">
        <div class="cardstack" style="height:200px;margin-bottom:10px">
          <div class="vcard front" style="${potVars('business')}">
            <div class="top"><span class="logo"><img src="/logo-mark.png" alt="">${esc(state.info.teamName)}</span><span class="chip-tag">${u.role === 'admin' ? 'Admin' : 'Member'}</span></div>
            <div class="number">@${esc(u.username)}</div>
            <div class="meta"><div>Account holder<b>${esc(u.displayName)}</b></div></div>
          </div>
        </div>
        <p class="muted" style="margin:0;font-size:14px">Your money data is private to you — only the team admin can view it.</p>
      </section></div>
      <div class="s12"><section class="card">
        <div class="card-head"><h2>Email notifications</h2><span class="pill ${u.email ? 'active' : 'pending'}">${u.email ? 'On' : 'Off'}</span></div>
        <p class="muted" style="margin:-6px 0 14px;font-size:14px">We'll email you when your fund requests are approved, paid or declined.</p>
        <form id="email-form">
          <div class="inline-form">
            <label>Your email <input name="email" type="email" autocomplete="email" maxlength="200" placeholder="you@example.com" value="${esc(u.email || '')}"></label>
            <button class="btn" type="submit">Save email</button>
          </div>
          <div class="error" style="margin-top:8px"></div>
        </form>
      </section></div>
      <div class="s12"><section class="card" id="push-card"></section></div>
      <div class="s7"><section class="card">
        <div class="card-head"><h2>Change password</h2></div>
        <form id="f">
          <label>Current password <input name="currentPassword" type="password" required autocomplete="current-password"></label>
          <div class="row2">
            <label>New password <input name="newPassword" type="password" required minlength="8" autocomplete="new-password"></label>
            <label>Confirm <input name="confirm" type="password" required autocomplete="new-password"></label>
          </div>
          <div class="error"></div>
          <button class="btn" type="submit">Update password</button>
        </form>
      </section></div>
    </div>`;
  fillPushCard();
  const setAvatar = async (url) => {
    await api('/api/me/avatar', { method: 'PUT', body: { avatar: url } });
    state.info.avatars = { ...(state.info.avatars || {}) };
    if (url) state.info.avatars[u.id] = url;
    else delete state.info.avatars[u.id];
    renderShell();
    renderAccount();
  };
  app.querySelector('#photo-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // so picking the same photo again still opens the frame
    if (!file) return;
    openPhotoCropper(file, {
      onSaved: async (jpeg) => {
        const url = await uploadPicture(jpeg, { folder: 'avatars', name: u.username, handleUploadUrl: '/api/me/avatar/upload', prepared: true });
        await setAvatar(url);
        toast('Profile picture saved');
      },
    });
  });
  app.querySelector('#photo-remove')?.addEventListener('click', async () => {
    if (!confirm('Remove your profile picture?')) return;
    await setAvatar(null);
    toast('Picture removed');
  });
  onSubmit(app.querySelector('#email-form'), async (d) => {
    const { email } = await api('/api/me/email', { method: 'PUT', body: { email: d.email } });
    state.info.user.email = email;
    toast(email ? 'Email saved — you will get request updates' : 'Email removed');
    renderAccount();
  });
  onSubmit(app.querySelector('#f'), async (d) => {
    if (d.newPassword !== d.confirm) throw new Error('Passwords do not match.');
    await api('/api/me/password', { method: 'POST', body: d });
    app.querySelector('#f').reset();
    toast('Password updated');
  });
}

// --- phone notifications (Web Push) ----------------------------------------

const pushApi = {
  supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  ios: () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  installed: () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
  async subscription() {
    if (!pushApi.supported()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  },
  // 'on' | 'off' | 'blocked' | 'install' (iPhone: add to home screen first) | 'unsupported' | 'unavailable'
  async status() {
    if (!state.info?.pushKey) return 'unavailable';
    if (!pushApi.supported()) return pushApi.ios() && !pushApi.installed() ? 'install' : 'unsupported';
    if (Notification.permission === 'denied') return 'blocked';
    return Notification.permission === 'granted' && (await pushApi.subscription()) ? 'on' : 'off';
  },
  label() {
    const ua = navigator.userAgent;
    const device = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android phone' : /windows/i.test(ua) ? 'Windows' : /mac/i.test(ua) ? 'Mac' : 'Device';
    const browser = /edg\//i.test(ua) ? 'Edge' : /chrome|crios/i.test(ua) ? 'Chrome' : /firefox|fxios/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'browser';
    return `${device} · ${browser}${pushApi.installed() ? ' app' : ''}`;
  },
  async enable() {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error(permission === 'denied' ? 'Notifications are blocked for this site. Allow them in your phone or browser settings, then try again.' : 'Notifications were not allowed.');
    }
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(state.info.pushKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    let sub = await reg.pushManager.getSubscription();
    try {
      sub = sub || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    } catch {
      // An old subscription made with a different key: start fresh.
      await sub?.unsubscribe();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    }
    await api('/api/me/devices', { method: 'POST', body: { subscription: sub.toJSON(), label: pushApi.label() } });
  },
  async disable() {
    const sub = await pushApi.subscription();
    if (!sub) return;
    await api('/api/me/devices', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  },
};

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'open' && e.data.url) location.href = e.data.url;
  });
}

// Once per visit, make sure the server still knows this device.
async function refreshPushDevice() {
  try {
    if (sessionStorage.getItem('pm_push_synced') || (await pushApi.status()) !== 'on') return;
    const sub = await pushApi.subscription();
    await api('/api/me/devices', { method: 'POST', body: { subscription: sub.toJSON(), label: pushApi.label() } });
    sessionStorage.setItem('pm_push_synced', '1');
  } catch {}
}

const PUSH_PROMPT_KEY = 'pm_push_prompt_closed';
// Dashboard prompt to turn on phone notifications (until they do, or close it).
async function fillPushPrompt() {
  const el = document.getElementById('push-prompt');
  if (!el) return;
  let closed = false;
  try {
    closed = localStorage.getItem(PUSH_PROMPT_KEY) === '1';
  } catch {}
  const status = await pushApi.status();
  if (closed || !['off', 'install'].includes(status)) return;
  el.innerHTML = `<div class="announce info push-prompt">
      <span class="announce-ico">${ICONS.bell}</span>
      <div class="announce-body"><div class="announce-top"><b>Get updates on your phone</b></div>
        ${
          status === 'install'
            ? '<p>On iPhone, first add the app to your Home Screen: tap <b>Share</b> → <b>Add to Home Screen</b>, open Prime Team from there, then turn on notifications on the Account page.</p>'
            : '<p>Approvals, payments, announcements and daily metrics reminders will pop up like a normal app notification.</p><button type="button" class="btn small" id="push-on" style="margin-top:10px">Turn on notifications</button>'
        }
      </div>
      <button type="button" class="icon-btn flat" id="push-close" title="Close" aria-label="Close">${ICONS.x}</button>
    </div>`;
  el.querySelector('#push-close').addEventListener('click', () => {
    try {
      localStorage.setItem(PUSH_PROMPT_KEY, '1');
    } catch {}
    el.innerHTML = '';
  });
  el.querySelector('#push-on')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await pushApi.enable();
      el.innerHTML = '';
      toast('Notifications are on 🔔');
    } catch (err) {
      e.target.disabled = false;
      toast(err.message);
    }
  });
}

async function fillPushCard() {
  const el = document.getElementById('push-card');
  if (!el) return;
  const status = await pushApi.status();
  const pill = { on: ['active', 'On'], blocked: ['declined', 'Blocked'] }[status] || ['pending', 'Off'];
  const text = {
    on: 'This device gets a notification when something needs you: fund requests, approvals and payments, announcements, goal comments and the evening daily metrics reminder. Tap one to open the app.',
    off: 'Get a phone notification when something needs you: fund requests, approvals and payments, announcements, goal comments and the evening daily metrics reminder.',
    blocked: 'Notifications are blocked for this site. Allow them in your phone or browser settings (site settings → Notifications), then come back here.',
    install: 'On iPhone, notifications work once the app is on your Home Screen: tap <b>Share</b> → <b>Add to Home Screen</b>, open Prime Team from your Home Screen and sign in, then turn notifications on here.',
    unsupported: "This browser can't show notifications. On Android use Chrome; on iPhone add the app to your Home Screen.",
    unavailable: "Phone notifications aren't set up on the server yet.",
  }[status];
  el.innerHTML = `
    <div class="card-head"><h2>Phone notifications</h2><span class="pill ${pill[0]}">${pill[1]}</span></div>
    <p class="muted" style="margin:-6px 0 14px;font-size:14px">${text}</p>
    <div class="two-btns" style="max-width:420px">
      ${status === 'off' ? '<button type="button" class="btn" id="push-enable">Turn on notifications</button>' : ''}
      ${status === 'on' ? '<button type="button" class="btn soft" id="push-test">Send a test</button><button type="button" class="btn outline" id="push-disable">Turn off</button>' : ''}
    </div>
    <div class="error" style="margin-top:8px"></div>`;
  const err = el.querySelector('.error');
  const run = (id, fn) =>
    el.querySelector(id)?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      err.textContent = '';
      try {
        await fn();
      } catch (x) {
        err.textContent = x.message;
      }
      fillPushCard();
    });
  run('#push-enable', async () => {
    await pushApi.enable();
    toast('Notifications are on 🔔');
  });
  run('#push-test', async () => {
    await api('/api/me/devices/test', { method: 'POST' });
    toast('Test sent — check your notifications');
  });
  run('#push-disable', async () => {
    await pushApi.disable();
    toast('Notifications turned off on this device');
  });
}

// --- incentives -------------------------------------------------------------

const INC_STATUS = {
  won: ['active', '🏆 Unlocked'],
  in_progress: ['pending', '🔥 On the way'],
  available: ['info-pill', 'Up for grabs'],
  upcoming: ['muted-pill', 'Coming soon'],
  missed: ['declined', 'Ended'],
};
const incAmount = (inc, n) => (inc.money ? money(n) : `${Number(n).toLocaleString()}`);
function incTarget(inc) {
  const goal = inc.goal ? `<div class="inc-goal"><span>To unlock</span>${esc(inc.goal)}</div>` : '';
  if (inc.metric === 'manual') return goal;
  return `${goal}<div class="inc-tracked">Tracked by the app · ${esc(inc.metricLabel)}: <b>${inc.money ? money(inc.target) : `${inc.target.toLocaleString()} ${esc(inc.unit)}`}</b></div>`;
}
const naira = (n) => `₦${Math.round(n).toLocaleString('en-US')}`;
const isRepeatInc = (inc) => inc.repeat === 'each' || inc.repeat === 'weekly';
const REPEAT_LABEL = { each: '🔁 Every time', weekly: '📅 Every week' };
function incWhen(inc) {
  if (!inc.end) {
    if (inc.start > state.incToday) return `Starts ${prettyDay(inc.start, { day: 'numeric', month: 'short' })} · no end date`;
    return inc.repeat === 'weekly' ? 'Every week · no end date' : 'Ongoing · no end date';
  }
  const range = `${prettyDay(inc.start, { day: 'numeric', month: 'short' })} – ${prettyDay(inc.end, { day: 'numeric', month: 'short' })}`;
  if (inc.daysLeft < 0) return `Ended · ${range}`;
  if (inc.start > state.incToday) return `Starts ${prettyDay(inc.start, { day: 'numeric', month: 'short' })} · ${range}`;
  if (inc.daysLeft === 0) return `Ends today · ${range}`;
  return `${inc.daysLeft} day${inc.daysLeft === 1 ? '' : 's'} left · ${range}`;
}
function incBar(inc, progress, won) {
  if (inc.metric === 'manual') return '';
  const pct = Math.max(0, Math.min(100, inc.target ? (progress / inc.target) * 100 : 0));
  return `<div class="inc-progress"><div class="inc-track"><span style="width:${won ? 100 : pct}%" class="${won ? 'won' : ''}"></span></div>
    <div class="inc-nums"><b>${incAmount(inc, Math.min(progress, inc.target))}</b> / ${incAmount(inc, inc.target)}${won ? '' : ` · ${Math.round(pct)}%`}</div></div>`;
}

function incentiveCard(inc) {
  const [cls, label] = INC_STATUS[inc.status] || INC_STATUS.available;
  const won = inc.status === 'won';
  const others = inc.winners.filter((w) => !(won && w.name === state.info.user.displayName));
  return `
    <section class="card inc-card ${won ? 'is-won' : ''} ${inc.status === 'missed' ? 'is-missed' : ''}">
      <div class="inc-top"><span class="inc-ico">${won ? '🏆' : '🎁'}</span><span class="pill ${cls}">${label}</span></div>
      <div class="inc-reward">${esc(inc.reward)}</div>
      <h3>${esc(inc.title)}</h3>
      <div class="inc-target">${incTarget(inc)}</div>
      ${incBar(inc, inc.progress, won)}
      ${won ? `<div class="inc-wonbox">Unlocked ${esc(formatDateTime(inc.wonAt))} · ${inc.paid ? '<b>Reward received ✓</b>' : 'Reward on its way'}</div>` : ''}
      <div class="inc-foot"><span>${esc(incWhen(inc))}</span>
        <span>${others.length ? `Unlocked by ${esc(others.slice(0, 3).map((w) => w.name.split(' ')[0]).join(', '))}${others.length > 3 ? ` +${others.length - 3}` : ''}` : won ? '' : 'Be the first to unlock it'}</span></div>
    </section>`;
}

// An incentive that can be won again and again (every time / every week).
function repeatCard(inc) {
  const ended = inc.status === 'missed';
  const weekly = inc.repeat === 'weekly';
  const unit = weekly ? (inc.count === 1 ? 'week won' : 'weeks won') : inc.count === 1 ? 'time earned' : 'times earned';
  const leaders = inc.winners.filter((w) => w.name !== state.info.user.displayName);
  const history = inc.awards.length
    ? `<ul class="inc-history">${inc.awards
        .slice(0, 4)
        .map((a) => `<li><span>${weekly ? `Week of ${esc(prettyDay(a.week, { day: 'numeric', month: 'short' }))}` : `×${a.qty}${a.note ? ` · ${esc(a.note)}` : ''}`}</span><span class="muted">${esc(formatDateTime(a.at))}</span></li>`)
        .join('')}</ul>`
    : '';
  return `
    <section class="card inc-card inc-repeat ${inc.count ? 'is-won' : ''} ${ended ? 'is-missed' : ''}">
      <div class="inc-top"><span class="inc-ico">${weekly ? '📅' : '🔁'}</span><span class="pill ${ended ? 'declined' : inc.status === 'upcoming' ? 'muted-pill' : 'info-pill'}">${ended ? 'Ended' : inc.status === 'upcoming' ? 'Coming soon' : REPEAT_LABEL[inc.repeat]}</span></div>
      <div class="inc-reward">${esc(inc.reward)}${inc.amount != null ? `<small> ${weekly ? 'per week' : 'each time'}</small>` : ''}</div>
      <h3>${esc(inc.title)}</h3>
      <div class="inc-target">${incTarget(inc)}</div>
      <div class="inc-count"><div><b>${inc.count}</b><small>${unit}</small></div>${inc.earned != null ? `<div><b>${naira(inc.earned)}</b><small>earned${inc.unpaid && inc.amount != null ? ` · ${naira(inc.unpaid * inc.amount)} on its way` : inc.count ? ' · all received ✓' : ''}</small></div>` : inc.unpaid ? `<div><b>${inc.unpaid}</b><small>on its way</small></div>` : ''}</div>
      ${weekly && !ended && inc.status !== 'upcoming' ? `<div class="inc-week ${inc.thisWeek ? 'on' : ''}">${inc.thisWeek ? '✅ You won this week' : '⏳ This week is still open — go win it'}</div>` : ''}
      ${history}
      <div class="inc-foot"><span>${esc(incWhen(inc))}</span>
        <span>${leaders.length ? `Also earning: ${esc(leaders.slice(0, 3).map((w) => `${w.name.split(' ')[0]} ×${w.count}`).join(', '))}` : ''}</span></div>
    </section>`;
}

async function renderMyIncentives() {
  setTitle('Incentives', 'Rewards you can unlock');
  const { incentives, today } = await api('/api/incentives');
  state.incToday = today;
  const repeats = incentives.filter(isRepeatInc);
  const once = incentives.filter((i) => !isRepeatInc(i));
  const by = (st) => once.filter((i) => i.status === st);
  const ongoing = repeats.filter((i) => i.status !== 'missed');
  const earned = repeats.reduce((s, i) => s + (i.earned || 0), 0);
  const going = [...by('in_progress'), ...by('available')].sort((a, b) => (b.target ? b.progress / b.target : 0) - (a.target ? a.progress / a.target : 0));
  const section = (title, list, empty) =>
    list.length ? `<div class="s12"><h2 class="inc-h">${title}</h2><div class="inc-grid">${list.map(incentiveCard).join('')}</div></div>` : empty ? `<div class="s12"><h2 class="inc-h">${title}</h2><section class="card"><div class="empty">${empty}</div></section></div>` : '';
  app.innerHTML = `
    <div class="grid">
      <div class="s12"><div class="inc-summary">
        <div><span>🏆</span><b>${by('won').length}</b><small>Won</small></div>
        <div><span>🔥</span><b>${by('in_progress').length}</b><small>On the way</small></div>
        <div><span>🎁</span><b>${by('available').length + ongoing.length}</b><small>Up for grabs</small></div>
        ${earned ? `<div><span>💰</span><b>${naira(earned)}</b><small>Earned</small></div>` : ''}
      </div></div>
      ${ongoing.length ? `<div class="s12"><h2 class="inc-h">Earn again and again</h2><div class="inc-grid">${ongoing.map(repeatCard).join('')}</div></div>` : ''}
      ${section('Up for grabs', going, incentives.length ? (ongoing.length ? '' : 'Nothing open right now — check back soon.') : 'No incentives yet. Your team lead will add rewards here.')}
      ${section('Coming soon', by('upcoming'))}
      ${section('Won 🏆', by('won'))}
      ${section('Ended', by('missed'))}
      ${repeats.some((i) => i.status === 'missed') ? `<div class="s12"><h2 class="inc-h">Ended</h2><div class="inc-grid">${repeats.filter((i) => i.status === 'missed').map(repeatCard).join('')}</div></div>` : ''}
    </div>`;
}

async function renderIncentivesAdmin() {
  setTitle('Incentives', 'Rewards your team can unlock');
  const { incentives, metrics, today } = await api('/api/incentives');
  state.incToday = today;
  const monthEnd = (() => {
    const [y, m] = today.split('-').map(Number);
    return `${today.slice(0, 7)}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  })();
  const order = (i) => (i.daysLeft < 0 ? 2 : i.start > today ? 1 : 0);
  const sorted = [...incentives].sort((a, b) => order(a) - order(b) || (a.end || '9999').localeCompare(b.end || '9999'));
  const repeatRows = (inc) =>
    inc.members.length
      ? `<div class="inc-members">${inc.members
          .map((m) => {
            const weekly = inc.repeat === 'weekly';
            const owed = m.unpaid ? (inc.amount != null ? naira(m.unpaid * inc.amount) : `${m.unpaid} reward${m.unpaid > 1 ? 's' : ''}`) : '';
            const hist = m.awards.length
              ? `<details class="inc-hist"><summary>History</summary><ul class="inc-history">${m.awards
                  .map((a) => `<li><span>${weekly ? `Week of ${esc(prettyDay(a.week, { day: 'numeric', month: 'short' }))}` : `×${a.qty}`}${a.note ? ` · ${esc(a.note)}` : ''}</span><span class="muted">${esc(formatDateTime(a.at))} <button type="button" class="link-btn" data-unaward="${esc(inc.id)}" data-user="${esc(m.id)}" data-award-id="${esc(a.id)}" title="Take back this award">✕</button></span></li>`)
                  .join('')}</ul></details>`
              : '';
            return `<div class="inc-mrow">
              ${avatar(m, 'sm blue')}
              <div class="inc-mmain"><div class="inc-mname"><b>${esc(m.name)}</b>
                <span class="pill ${m.count ? 'active' : 'muted-pill'}">${weekly ? `${m.count} week${m.count === 1 ? '' : 's'}` : `×${m.count}`}</span>
                ${weekly && m.thisWeek ? '<span class="pill active">This week ✓</span>' : ''}</div>
                <div class="inc-msub">${m.count ? `${inc.amount != null ? `${naira(m.earned)} earned` : `${m.count} earned`}${owed ? ` · <b>${owed} to give</b>` : ' · all given ✓'}` : 'Nothing yet'}</div>
                ${hist}</div>
              <div class="inc-mact">
                ${m.status === 'missed' ? '' : `<button type="button" class="btn navy small" data-award-repeat="${esc(inc.id)}" data-user="${esc(m.id)}" data-name="${esc(m.name)}">${weekly ? 'Award week' : 'Award'}</button>`}
                ${m.unpaid ? `<button type="button" class="btn small" data-give="${esc(inc.id)}" data-user="${esc(m.id)}">Mark given</button>` : ''}
              </div>
            </div>`;
          })
          .join('')}</div>`
      : '<p class="muted" style="margin:0">No active members yet.</p>';
  const memberRows = (inc) =>
    inc.members.length
      ? `<div class="inc-members">${inc.members
          .map((m) => {
            const [cls, label] = INC_STATUS[m.status] || INC_STATUS.available;
            const won = m.status === 'won';
            return `<div class="inc-mrow">
              ${avatar(m, 'sm blue')}
              <div class="inc-mmain"><div class="inc-mname"><b>${esc(m.name)}</b><span class="pill ${cls}">${label}</span></div>${incBar(inc, m.progress, won)}</div>
              <div class="inc-mact">${
                won
                  ? `<label class="paid-toggle"><input type="checkbox" data-paid="${esc(inc.id)}" data-user="${esc(m.id)}" ${m.paid ? 'checked' : ''}> Reward given</label>`
                  : `<button type="button" class="btn soft small" data-award="${esc(inc.id)}" data-user="${esc(m.id)}">Award</button>`
              }</div>
            </div>`;
          })
          .join('')}</div>`
      : '<p class="muted" style="margin:0">No active members yet.</p>';
  app.innerHTML = `
    <div class="grid">
      <div class="s12"><section class="card">
        <div class="card-head"><h2>New incentive</h2><span class="sub">Everyone gets a notification · award it to whoever achieves it</span></div>
        <form id="inc-form">
          <div class="row2">
            <label>Name <input name="title" maxlength="80" required placeholder="e.g. Outreach machine"></label>
            <label>Reward <input name="reward" maxlength="80" required placeholder="e.g. ₦20,000 bonus"></label>
          </div>
          <label>What has to be achieved <textarea name="goal" rows="2" maxlength="300" required placeholder="e.g. Close 3 new clients and post every day this month"></textarea></label>
          <div class="row2">
            <label>How often can it be won? <select name="repeat">
              <option value="once">Once — first to achieve it unlocks it</option>
              <option value="each">Every time they achieve it (e.g. per prospect)</option>
              <option value="weekly">Every week (e.g. punctuality)</option>
            </select></label>
            <label class="inc-amount-field">Cash value per award (₦, optional) <input name="amount" type="number" min="0" step="1" inputmode="numeric" placeholder="e.g. 2000"></label>
          </div>
          <details class="inc-auto">
            <summary>Let the app track it automatically (optional)</summary>
            <p class="muted" style="font-size:13px;margin:8px 0 12px">Only for things the app already counts. Leave it on "No" and award it yourself with the Award button.</p>
            <div class="row2">
              <label>Track <select name="metric">${[['manual', metrics.manual], ...Object.entries(metrics).filter(([k]) => k !== 'manual')].map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
              <label class="inc-target-field"><span id="inc-target-label">Target</span> <input name="target" type="number" min="1" step="1" inputmode="decimal" placeholder="e.g. 20"></label>
            </div>
          </details>
          <div class="row2">
            <label>Starts <input name="start" type="date" value="${today.slice(0, 8)}01" required></label>
            <label class="inc-end-field">Ends <input name="end" type="date" value="${monthEnd}" required></label>
          </div>
          <label class="check inc-noend-field" hidden><input type="checkbox" name="noEnd" checked> No end date — keeps going until I remove it</label>
          <div class="error"></div>
          <button class="btn navy" type="submit">${ICONS.trophy} Create incentive</button>
        </form>
      </section></div>
      ${
        sorted.length
          ? sorted
              .map(
                (inc) => `<div class="s12"><section class="card inc-admin ${inc.daysLeft < 0 ? 'is-missed' : ''}">
          <div class="card-head"><div><div class="inc-reward" style="font-size:20px">${esc(inc.reward)}</div><h2 style="margin-top:2px">${esc(inc.title)}</h2></div>
            <button type="button" class="btn soft small" data-del-inc="${esc(inc.id)}">${ICONS.trash} Remove</button></div>
          <div class="inc-target" style="margin-top:-2px">${incTarget(inc)}</div>
          <div class="inc-foot" style="margin:8px 0 14px"><span>${isRepeatInc(inc) ? `${REPEAT_LABEL[inc.repeat]}${inc.amount != null ? ` · ${naira(inc.amount)} each` : ''} · ${inc.end ? esc(incWhen(inc)) : 'no end date'}` : esc(incWhen(inc))}</span><span>${
            isRepeatInc(inc) ? `${inc.members.reduce((s, m) => s + m.count, 0)} awarded in total` : `${inc.winners.length} of ${inc.members.length} unlocked`
          }</span></div>
          ${isRepeatInc(inc) ? repeatRows(inc) : memberRows(inc)}
        </section></div>`,
              )
              .join('')
          : `<div class="s12"><section class="card"><div class="empty">${ICONS.trophy}No incentives yet. Create the first one above.</div></section></div>`
      }
    </div>`;
  const form = app.querySelector('#inc-form');
  const syncTarget = () => {
    const metric = form.elements.metric.value;
    form.querySelector('.inc-target-field').hidden = metric === 'manual';
    form.elements.target.required = metric !== 'manual';
    form.elements.target.step = metric === 'income' ? '0.01' : '1';
    app.querySelector('#inc-target-label').textContent = metric === 'income' ? `Target (${displayCurrency() === 'NGN' ? '₦' : '$'})` : 'Target';
  };
  form.elements.metric.addEventListener('change', syncTarget);
  syncTarget();
  const syncRepeat = () => {
    const repeat = form.elements.repeat.value !== 'once';
    form.querySelector('.inc-auto').hidden = repeat;
    if (repeat) form.elements.metric.value = 'manual';
    syncTarget();
    form.querySelector('.inc-noend-field').hidden = !repeat;
    const noEnd = repeat && form.elements.noEnd.checked;
    form.querySelector('.inc-end-field').hidden = noEnd;
    form.elements.end.required = !noEnd;
  };
  form.elements.repeat.addEventListener('change', syncRepeat);
  form.elements.noEnd.addEventListener('change', syncRepeat);
  syncRepeat();
  onSubmit(form, async (d) => {
    let target = d.target;
    // Money targets are entered in the currency on screen and stored in dollars.
    if (d.metric === 'income' && displayCurrency() === 'NGN') target = Number(d.target) / (state.info.rates.NGN?.rate || 1);
    const body = { ...d, target, noEnd: d.repeat !== 'once' && form.elements.noEnd.checked };
    if (body.noEnd) delete body.end;
    await api('/api/admin/incentives', { method: 'POST', body });
    toast('Incentive created — the team has been notified');
    renderIncentivesAdmin();
  });
  app.querySelectorAll('[data-del-inc]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Remove this incentive? Its winners list goes too.')) return;
      await api(`/api/admin/incentives/${b.dataset.delInc}`, { method: 'DELETE' });
      toast('Incentive removed');
      renderIncentivesAdmin();
    }),
  );
  app.querySelectorAll('[data-award]').forEach((b) =>
    b.addEventListener('click', async () => {
      await api(`/api/admin/incentives/${b.dataset.award}/award`, { method: 'POST', body: { userId: b.dataset.user } });
      toast('Awarded — they have been notified');
      renderIncentivesAdmin();
    }),
  );
  const byId = new Map(incentives.map((i) => [i.id, i]));
  app.querySelectorAll('[data-award-repeat]').forEach((b) =>
    b.addEventListener('click', () => openAwardForm(byId.get(b.dataset.awardRepeat), b.dataset.user, b.dataset.name)),
  );
  app.querySelectorAll('[data-give]').forEach((b) =>
    b.addEventListener('click', async () => {
      await api(`/api/admin/incentives/${b.dataset.give}/paid`, { method: 'POST', body: { userId: b.dataset.user, paid: true } });
      toast('Marked as given — they have been notified');
      renderIncentivesAdmin();
    }),
  );
  app.querySelectorAll('[data-unaward]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Take back this award?')) return;
      await api(`/api/admin/incentives/${b.dataset.unaward}/award`, { method: 'POST', body: { userId: b.dataset.user, won: false, awardId: b.dataset.awardId } });
      toast('Award taken back');
      renderIncentivesAdmin();
    }),
  );
  app.querySelectorAll('[data-paid]').forEach((c) =>
    c.addEventListener('change', async () => {
      await api(`/api/admin/incentives/${c.dataset.paid}/paid`, { method: 'POST', body: { userId: c.dataset.user, paid: c.checked } });
      toast(c.checked ? 'Marked as given — they have been notified' : 'Marked as not given yet');
    }),
  );
}

// Award a repeating incentive: how many times (every time) or which week (weekly).
function openAwardForm(inc, userId, name) {
  const weekly = inc.repeat === 'weekly';
  const first = name.split(' ')[0];
  const fmt = (d) => prettyDay(d, { day: 'numeric', month: 'short' });
  const thisWeek = inc.weekOf;
  const lastWeek = shiftDay(thisWeek, -7);
  const { el, close } = openModal(
    `Award ${first}: ${inc.title}`,
    `<form id="award">
      ${
        weekly
          ? `<label>Which week? <select name="week">
              <option value="${thisWeek}">This week (from ${esc(fmt(thisWeek))})</option>
              <option value="${lastWeek}">Last week (from ${esc(fmt(lastWeek))})</option>
            </select></label>`
          : `<label>How many times? <input name="qty" type="number" min="1" max="100" step="1" value="1" required inputmode="numeric"></label>`
      }
      ${inc.amount != null ? `<p class="muted award-total" style="margin:0 0 12px"></p>` : ''}
      <label>Note (optional) <input name="note" maxlength="120" placeholder="${weekly ? 'e.g. On time every day' : 'e.g. 5 prospects from Instagram'}"></label>
      <div class="error"></div>
      <button class="btn block" type="submit">${ICONS.trophy} Award</button>
    </form>`,
  );
  const form = el.querySelector('#award');
  const total = el.querySelector('.award-total');
  const sync = () => {
    if (total) total.textContent = `${first} gets ${naira((weekly ? 1 : Number(form.elements.qty.value) || 0) * inc.amount)}.`;
  };
  form.elements.qty?.addEventListener('input', sync);
  sync();
  onSubmit(form, async (d) => {
    await api(`/api/admin/incentives/${inc.id}/award`, { method: 'POST', body: { userId, ...d, qty: d.qty ? Number(d.qty) : undefined } });
    close();
    toast(`Awarded — ${first} has been notified`);
    renderIncentivesAdmin();
  });
}

// --- time polls ----------------------------------------------------------------

const clock12 = (t) => {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;
};
const slotLabel = (start, end) => `${clock12(start)} – ${clock12(end)}`;

// Dashboard banner while a poll is open.
function pollBanners() {
  return (state.info.polls || [])
    .filter((p) => !p.decision && (state.info.user.role === 'admin' || !p.voted))
    .map(
      (p) => `<a class="banner poll-banner" href="#/poll/${esc(p.id)}">🗳️<span><b>${esc(p.title)}</b> · ${
        state.info.user.role === 'admin' ? 'see how the team is voting' : 'vote for the class time that suits you'
      }</span><span class="go btn small">${state.info.user.role === 'admin' ? 'Results' : 'Vote'}</span></a>`,
    )
    .join('');
}

async function renderPoll(id) {
  let p;
  try {
    p = await api(`/api/polls/${id}`);
  } catch (err) {
    app.innerHTML = `<section class="card"><div class="empty">${esc(err.message)}</div></section>`;
    return;
  }
  const isAdmin = state.info.user.role === 'admin';
  setTitle(p.title, `Daily ${p.hours}-hour class · ${p.days.length} days`);
  const dayName = (d) => prettyDay(d, { weekday: 'short', day: 'numeric', month: 'short' });
  const first = prettyDay(p.days[0], { weekday: 'long', day: 'numeric', month: 'long' });
  const last = prettyDay(p.days[p.days.length - 1], { weekday: 'long', day: 'numeric', month: 'long' });
  const decided = p.decision ? p.tally.find((t) => t.start === p.decision) : null;
  const maxVotes = Math.max(1, ...p.tally.map((t) => t.votes));
  const ranked = [...p.tally].filter((t) => t.votes).sort((a, b) => b.votes - a.votes || b.favourites - a.favourites);
  const leader = ranked[0];

  const intro = `<section class="card poll-hero">
      <div class="poll-badge">🤖</div>
      <h2>${esc(p.title)}</h2>
      <p class="poll-dates">${esc(first)} – ${esc(last)} · ${p.days.length} days · ${p.hours} hours a day</p>
      <p class="poll-intro">${esc(p.intro)}</p>
      <div class="poll-topics"><b>What we'll learn</b><ul>${p.topics.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>
      <div class="poll-days">${p.days.map((d) => `<span>${esc(dayName(d))}</span>`).join('')}</div>
    </section>`;

  const decisionCard = decided
    ? `<section class="card poll-decided"><div class="poll-decided-ico">📅</div><div><b>Class time chosen</b><p>Every day, <b>${esc(slotLabel(decided.start, decided.end))}</b> (Lagos time)</p><small>${esc(first)} to ${esc(last)}</small></div>
       ${isAdmin ? '<button type="button" class="btn soft small" id="poll-reopen">Reopen the vote</button>' : ''}</section>`
    : '';

  const results = `<section class="card">
      <div class="card-head"><h2>${isAdmin ? 'Results' : 'How the team is voting'}</h2><span class="pill ${p.voters >= p.members && p.members ? 'active' : 'pending'}">${p.voters} of ${p.members} voted</span></div>
      ${
        ranked.length
          ? `<div class="poll-bars">${p.tally
              .filter((t) => t.votes)
              .sort((a, b) => b.votes - a.votes || b.favourites - a.favourites)
              .map(
                (t) => `<div class="poll-bar ${leader && t.start === leader.start ? 'lead' : ''} ${p.decision === t.start ? 'chosen' : ''}">
              <div class="poll-bar-top"><b>${esc(slotLabel(t.start, t.end))}</b><span>${t.votes} vote${t.votes === 1 ? '' : 's'}${t.favourites ? ` · ⭐ ${t.favourites}` : ''}</span></div>
              <div class="inc-track"><span style="width:${(t.votes / maxVotes) * 100}%"></span></div>
              ${isAdmin && t.names?.length ? `<small class="poll-names">${esc(t.names.join(', '))}</small>` : ''}
              ${isAdmin && !p.decision ? `<button type="button" class="btn small poll-pick" data-pick="${esc(t.start)}">Pick this time</button>` : ''}
            </div>`,
              )
              .join('')}</div>`
          : '<p class="muted" style="margin:0">No votes yet.</p>'
      }
      ${isAdmin && p.waiting?.length ? `<p class="muted poll-waiting">Still to vote: ${esc(p.waiting.join(', '))}</p>` : ''}
      ${
        isAdmin && p.responses?.length
          ? `<details class="poll-resp"><summary>Everyone's answers</summary>${p.responses
              .map(
                (r) => `<div class="poll-resp-row"><b>${esc(r.name)}</b>
              <span>${r.slots.map((s) => esc(clock12(s))).join(', ')}${r.favourite ? ` · ⭐ ${esc(clock12(r.favourite))}` : ''}</span>
              ${r.cantMake.length ? `<span class="neg">Can't make: ${r.cantMake.map((d) => esc(dayName(d))).join(', ')}</span>` : ''}
              ${r.note ? `<span class="muted">“${esc(r.note)}”</span>` : ''}</div>`,
              )
              .join('')}</details>`
          : ''
      }
    </section>`;

  const mine = p.mine || { slots: [], favourite: null, cantMake: [], note: '' };
  const form = p.decision
    ? ''
    : `<section class="card">
      <div class="card-head"><h2>${p.mine ? 'Your vote' : 'When works for you?'}</h2>${p.mine ? '<span class="pill active">Voted ✓</span>' : ''}</div>
      <p class="muted" style="margin:-6px 0 12px;font-size:14px">Tap <b>every</b> time that works for you (each is a ${p.hours}-hour class, Lagos time). Then tap ⭐ on your favourite.</p>
      <form id="poll-form">
        <div class="poll-slots">${p.tally
          .map(
            (t) => `<div class="poll-slot ${mine.slots.includes(t.start) ? 'on' : ''}" data-slot="${esc(t.start)}">
            <button type="button" class="poll-slot-main">${esc(slotLabel(t.start, t.end))}</button>
            <button type="button" class="poll-star ${mine.favourite === t.start ? 'on' : ''}" data-star="${esc(t.start)}" aria-label="Favourite">★</button>
          </div>`,
          )
          .join('')}</div>
        <div class="poll-cant"><b>Any day you can't make it?</b> <span class="muted">(optional)</span>
          <div class="poll-cant-days">${p.days
            .map((d) => `<label class="poll-day"><input type="checkbox" name="cant" value="${esc(d)}" ${mine.cantMake.includes(d) ? 'checked' : ''}><span>${esc(dayName(d))}</span></label>`)
            .join('')}</div></div>
        <label>Anything else? <span class="muted">(optional)</span><input name="note" maxlength="500" placeholder="e.g. Evenings are best because of work" value="${esc(mine.note || '')}"></label>
        <div class="error"></div>
        <button class="btn block" type="submit">${p.mine ? 'Update my vote' : 'Send my vote'}</button>
      </form>
    </section>`;

  app.innerHTML = `<div class="poll-wrap">${intro}${decisionCard}${isAdmin ? results + form : form + (p.mine || p.decision ? results : '')}</div>`;

  const f = app.querySelector('#poll-form');
  if (f) {
    let fav = mine.favourite;
    f.querySelectorAll('.poll-slot-main').forEach((b) =>
      b.addEventListener('click', () => {
        const box = b.closest('.poll-slot');
        box.classList.toggle('on');
        if (!box.classList.contains('on') && fav === box.dataset.slot) {
          fav = null;
          box.querySelector('.poll-star').classList.remove('on');
        }
      }),
    );
    f.querySelectorAll('[data-star]').forEach((b) =>
      b.addEventListener('click', () => {
        fav = fav === b.dataset.star ? null : b.dataset.star;
        f.querySelectorAll('[data-star]').forEach((x) => x.classList.toggle('on', x.dataset.star === fav));
        if (fav) b.closest('.poll-slot').classList.add('on');
      }),
    );
    onSubmit(f, async (d) => {
      const slots = [...f.querySelectorAll('.poll-slot.on')].map((x) => x.dataset.slot);
      if (!slots.length) throw new Error('Tap at least one time that works for you.');
      const cantMake = [...f.querySelectorAll('input[name=cant]:checked')].map((x) => x.value);
      await api(`/api/polls/${id}/vote`, { method: 'PUT', body: { slots, favourite: fav, cantMake, note: d.note } });
      toast('Thanks — your vote is in 🗳️');
      const st = (state.info.polls || []).find((x) => x.id === id);
      if (st) st.voted = true;
      renderPoll(id);
    });
  }
  app.querySelectorAll('[data-pick]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm(`Set the class for every day, ${slotLabel(b.dataset.pick, p.tally.find((t) => t.start === b.dataset.pick).end)}? The team will be notified.`)) return;
      await api(`/api/admin/polls/${id}/decision`, { method: 'PUT', body: { start: b.dataset.pick } });
      const st = (state.info.polls || []).find((x) => x.id === id);
      if (st) st.decision = b.dataset.pick;
      toast('Time set — the team has been notified 📅');
      renderPoll(id);
    }),
  );
  app.querySelector('#poll-reopen')?.addEventListener('click', async () => {
    if (!confirm('Reopen the vote? The chosen time will be cleared.')) return;
    await api(`/api/admin/polls/${id}/decision`, { method: 'PUT', body: { start: null } });
    const st = (state.info.polls || []).find((x) => x.id === id);
    if (st) st.decision = null;
    renderPoll(id);
  });
}

// --- my whys -----------------------------------------------------------------

async function renderWhys(tab = 'mine') {
  const isAdmin = state.info.user.role === 'admin';
  setTitle('My whys', tab === 'team' ? "Why your team is doing this" : 'Why you are doing this business');
  const tabs = isAdmin
    ? `<div class="lib-tabs seg"><a href="#/whys" class="${tab === 'mine' ? 'on' : ''}">${ICONS.flame} My whys</a><a href="#/whys/team" class="${tab === 'team' ? 'on' : ''}">${ICONS.team} Team whys</a></div>`
    : '';
  if (tab === 'team') {
    const { members } = await api('/api/admin/whys');
    app.innerHTML = `${tabs}
      <div class="whys-team">${
        members.length
          ? members
              .map((m) => {
                const filled = m.whys.filter(Boolean);
                return `<section class="card">
                <div class="card-head"><div class="person">${avatar(m, 'sm blue')}<div><strong>${esc(m.name)}</strong><div class="sub">${m.updatedAt ? `Updated ${esc(formatDateTime(m.updatedAt))}` : 'Not written yet'}</div></div></div><span class="pill ${filled.length === 5 ? 'active' : filled.length ? 'pending' : 'muted-pill'}">${filled.length}/5</span></div>
                ${
                  filled.length || m.more
                    ? `<ol class="whys-read">${m.whys.map((w, i) => (w ? `<li><span class="why-num">${i + 1}</span><p>${esc(w)}</p></li>` : '')).join('')}</ol>${m.more ? `<div class="why-more-read"><b>More</b><p>${esc(m.more)}</p></div>` : ''}`
                    : '<p class="muted" style="margin:0">They haven\'t written their whys yet.</p>'
                }
              </section>`;
              })
              .join('')
          : `<section class="card"><div class="empty">${ICONS.team}No members yet.</div></section>`
      }</div>`;
    return;
  }
  const w = await api('/api/me/whys');
  const prompts = [
    'e.g. To give my family a better life',
    'e.g. To be financially free by 30',
    'e.g. To prove to myself I can build something',
    'e.g. To help others the way I was helped',
    'e.g. To have the freedom to travel',
  ];
  app.innerHTML = `${tabs}
    <section class="card whys-card">
      <div class="whys-intro">${ICONS.flame}<div><h2>Why do you want to do this business?</h2><p class="muted">Write your five biggest reasons. Come back and read them on the hard days.</p></div></div>
      <form id="whys-form">
        <div class="whys">${w.whys
          .map(
            (text, i) => `<label class="why-box"><span class="why-num">${i + 1}</span>
              <textarea name="why${i}" rows="2" maxlength="500" placeholder="${esc(prompts[i])}">${esc(text)}</textarea></label>`,
          )
          .join('')}</div>
        <label class="why-more">Anything more you want to write? <span class="muted">(optional)</span>
          <textarea name="more" rows="5" maxlength="3000" placeholder="Your story, your goals, what success looks like for you…">${esc(w.more)}</textarea></label>
        <div class="error"></div>
        <div class="whys-foot"><span class="muted" id="whys-saved">${w.updatedAt ? `Last saved ${esc(formatDateTime(w.updatedAt))}` : ''}</span><button class="btn" type="submit">${ICONS.check} Save my whys</button></div>
      </form>
      ${isAdmin ? '' : '<p class="muted lock-note" style="margin:14px 0 0;font-size:12px">Only you and your team lead can see this.</p>'}
    </section>`;
  const form = app.querySelector('#whys-form');
  // Each box grows with what's written in it.
  form.querySelectorAll('textarea').forEach((t) => {
    const fit = () => {
      t.style.height = 'auto';
      t.style.height = `${t.scrollHeight + 2}px`;
    };
    t.addEventListener('input', fit);
    fit();
  });
  onSubmit(form, async (d) => {
    const saved = await api('/api/me/whys', { method: 'PUT', body: { whys: [0, 1, 2, 3, 4].map((i) => d[`why${i}`] || ''), more: d.more || '' } });
    app.querySelector('#whys-saved').textContent = `Last saved ${formatDateTime(saved.updatedAt)}`;
    toast('Your whys are saved 🔥');
  });
}

// --- podcast ----------------------------------------------------------------

// Video card in YouTube's style: thumbnail with length, channel picture, title,
// "channel · views · age". Tapping plays it right here in the app.
const fmtDuration = (sec) => {
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};
const fmtViews = (n) => {
  if (n == null) return '';
  const short = (v, d) => (v >= 10 || Number.isInteger(v) ? Math.floor(v) : Math.floor(v * 10) / 10) + d;
  const v = n >= 1e9 ? short(n / 1e9, 'B') : n >= 1e6 ? short(n / 1e6, 'M') : n >= 1e3 ? short(n / 1e3, 'K') : String(n);
  return `${v} view${n === 1 ? '' : 's'}`;
};
const fmtAgo = (iso) => {
  if (!iso) return '';
  const days = Math.max(0, (Date.now() - Date.parse(iso)) / 86400000);
  const [n, u] = days < 1 ? [Math.max(1, Math.round(days * 24)), 'hour'] : days < 7 ? [Math.floor(days), 'day'] : days < 30 ? [Math.floor(days / 7), 'week'] : days < 365 ? [Math.floor(days / 30), 'month'] : [Math.floor(days / 365), 'year'];
  return `${n} ${u}${n === 1 ? '' : 's'} ago`;
};

function podcastCard(p, { big = false, date = null, admin = false } = {}) {
  const meta = [p.channel, fmtViews(p.views), fmtAgo(p.publishedAt)].filter(Boolean).join(' · ');
  const channelPic = p.channelAvatar
    ? `<img class="pod-chan" src="${esc(p.channelAvatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="pod-chan pod-chan-x">${esc((p.channel || '?').trim().charAt(0).toUpperCase())}</span>`;
  return `<article class="pod-card ${big ? 'big' : ''}" data-video="${esc(p.videoId)}" data-embed="${p.embeddable === false ? '0' : '1'}" data-watch="${esc(p.watchUrl)}">
    <button type="button" class="pod-thumb" data-play aria-label="Play: ${esc(p.title)}">
      <img src="https://i.ytimg.com/vi/${esc(p.videoId)}/maxresdefault.jpg" data-fallback="${esc(p.thumbnail)}" alt="" loading="lazy">
      <span class="pod-play"><svg viewBox="0 0 68 48" aria-hidden="true"><path d="M66.5 7.7a8.5 8.5 0 0 0-6-6C55.2.2 34 .2 34 .2s-21.2 0-26.5 1.5a8.5 8.5 0 0 0-6 6C0 13 0 24 0 24s0 11 1.5 16.3a8.5 8.5 0 0 0 6 6C12.8 47.8 34 47.8 34 47.8s21.2 0 26.5-1.5a8.5 8.5 0 0 0 6-6C68 35 68 24 68 24s0-11-1.5-16.3z" fill="#f00"/><path d="M27 34V14l18 10z" fill="#fff"/></svg></span>
      ${p.duration ? `<span class="pod-len">${fmtDuration(p.duration)}</span>` : ''}
    </button>
    <div class="pod-body">
      ${channelPic}
      <div class="pod-text">
        <button type="button" class="pod-title" data-play>${esc(p.title)}</button>
        ${meta ? `<div class="pod-channel">${esc(meta)}</div>` : ''}
        ${p.note ? `<p class="pod-note">${esc(p.note)}</p>` : ''}
        ${admin ? `<button type="button" class="link-btn pod-del" data-del-pod="${esc(date)}|${esc(p.id)}">${ICONS.trash} Remove</button>` : ''}
      </div>
    </div>
  </article>`;
}

// Video id from a YouTube link (same rules as the server).
function youtubeIdOf(link) {
  try {
    const u = new URL(String(link).trim());
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    const id = host === 'youtu.be' ? u.pathname.slice(1).split('/')[0] : host === 'youtube.com' ? u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/) || [])[1] : null;
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}
// Ask YouTube's official player (loaded hidden) for a video's length and
// whether it can play inside the app. Gives up quietly after a few seconds.
function probeVideo(videoId) {
  return new Promise((resolve) => {
    const done = (v) => {
      clearTimeout(timer);
      try {
        player?.destroy();
      } catch {}
      box.remove();
      resolve(v);
    };
    const timer = setTimeout(() => done({}), 8000);
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:-9999px;top:0;width:320px;height:180px;';
    const slot = document.createElement('div');
    box.appendChild(slot);
    document.body.appendChild(box);
    let player;
    const start = () => {
      player = new window.YT.Player(slot, {
        videoId,
        host: 'https://www.youtube-nocookie.com',
        playerVars: { playsinline: 1 },
        events: {
          onReady: () => done({ duration: Math.round(player.getDuration() || 0) || undefined }),
          onError: (e) => done(e.data === 101 || e.data === 150 ? { embeddable: false } : {}),
        },
      });
    };
    if (window.YT?.Player) return start();
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      start();
    };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.onerror = () => done({});
      document.head.appendChild(tag);
    }
  });
}

// Swap a card's thumbnail for the YouTube player and start it (one at a time).
function playPodcast(card) {
  if (card.querySelector('iframe')) return;
  document.querySelectorAll('.pod-card.playing').forEach((other) => {
    if (other === card) return;
    other.classList.remove('playing');
    other.querySelector('.pod-frame')?.replaceWith(other.__thumb);
  });
  if (card.dataset.embed === '0') {
    // The channel doesn't allow playing outside YouTube.
    toast("This video can only be played on YouTube — opening it there.");
    window.open(card.dataset.watch, '_blank', 'noopener');
    return;
  }
  const thumb = card.querySelector('.pod-thumb');
  card.__thumb = thumb;
  const frame = document.createElement('div');
  frame.className = 'pod-frame';
  frame.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(card.dataset.video)}?autoplay=1&rel=0&playsinline=1&modestbranding=1" title="Podcast" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  thumb.replaceWith(frame);
  card.classList.add('playing');
}

async function renderPodcasts() {
  const isAdmin = state.info.user.role === 'admin';
  const { today, days, upcoming = [], rotation = [], watched } = await api('/api/podcasts');
  const speakerOn = (d) => (rotation.length ? rotation[((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) % rotation.length] : '');
  setTitle('Podcast', speakerOn(today) ? `Today is a ${speakerOn(today)} day` : "Today's podcast to watch");
  const todays = days.find((d) => d.date === today);
  const past = days.filter((d) => d.date !== today);
  const day = (d) => prettyDay(d, { weekday: 'long', day: 'numeric', month: 'short' });
  const dayHead = (d) => `${esc(day(d))}${speakerOn(d) ? ` · <span class="pod-speaker">${esc(speakerOn(d))}</span>` : ''}`;
  const searchUrl = (name) => `https://www.youtube.com/results?search_query=${encodeURIComponent(`${name} podcast`)}`;
  // This week, Monday to Sunday.
  const monday = shiftDay(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => shiftDay(monday, i));
  const posted = new Set([...days, ...upcoming].map((d) => d.date));
  const weekStrip = rotation.length
    ? `<div class="s12"><div class="pod-week">${week
        .map(
          (d) => `<div class="pod-wd ${d === today ? 'today' : ''} ${d < today ? 'past' : ''}">
            <small>${esc(prettyDay(d, { weekday: 'short' }))}</small>
            <b>${esc(speakerOn(d))}</b>
            <span>${posted.has(d) ? '✓ Posted' : d === today ? 'Today' : ''}</span>
          </div>`,
        )
        .join('')}</div></div>`
    : '';
  app.innerHTML = `
    <div class="grid">
      ${
        isAdmin
          ? `<div class="s12"><section class="card">
        <div class="card-head"><h2>Post a podcast</h2><span class="sub">The team gets a notification when it's for today</span></div>
        <form id="pod-form">
          <div class="pod-hint" id="pod-hint"></div>
          <label>YouTube link <input name="url" type="url" required inputmode="url" placeholder="https://youtu.be/... or https://www.youtube.com/watch?v=..."></label>
          <div class="row2">
            <label>For which day <input name="date" type="date" value="${today}" required></label>
            <label>Note for the team (optional) <input name="note" maxlength="300" placeholder="e.g. Watch from 12:00 — the part on closing"></label>
          </div>
          <div class="error"></div>
          <button class="btn navy" type="submit">${ICONS.mic} Post podcast</button>
        </form>
        <details class="pod-rot">
          <summary>Change the rotation (now: ${esc(rotation.join(' → '))})</summary>
          <form id="rot-form" class="inline-form" style="margin-top:10px">
            <label>Speakers in order, starting Monday (separate with commas) <input name="speakers" value="${esc(rotation.join(', '))}" required></label>
            <button class="btn soft" type="submit">Save rotation</button>
          </form>
          <p class="muted" style="font-size:12px;margin:6px 0 0">The list repeats through the week and starts again every Monday.</p>
        </details>
      </section></div>`
          : ''
      }
      ${weekStrip}
      <div class="s12">
        <h2 class="inc-h">Today · ${dayHead(today)}</h2>
        ${
          todays
            ? `<div class="pod-today">${todays.items.map((p) => podcastCard(p, { big: true, date: today, admin: isAdmin })).join('')}</div>`
            : `<section class="card"><div class="empty">${ICONS.mic}${isAdmin ? `No podcast for today yet. Paste a ${esc(speakerOn(today) || 'YouTube')} link above.` : `Today's ${esc(speakerOn(today))} podcast isn't up yet. You'll get a notification when it is.`}</div></section>`
        }
      </div>
      ${
        isAdmin && todays && watched
          ? `<div class="s12"><section class="card">
        <div class="card-head"><h2>Who watched today's podcast</h2><span class="pill ${watched.filter((w) => w.answer === 'yes').length === watched.length && watched.length ? 'active' : 'pending'}">${watched.filter((w) => w.answer === 'yes').length} / ${watched.length}</span></div>
        ${
          watched.length
            ? `<div class="watch-list">${watched
                .map(
                  (w) => `<div class="watch-row">${avatar(w, 'sm blue')}<div class="watch-main"><b>${esc(w.name)}</b>${w.lesson ? `<span>“${esc(w.lesson)}”</span>` : ''}</div>
                  ${w.answer === 'yes' ? '<span class="pill active">Watched ✓</span>' : w.answer === 'no' ? '<span class="pill declined">Not yet</span>' : '<span class="pill muted-pill">Hasn\'t logged</span>'}</div>`,
                )
                .join('')}</div>`
            : '<p class="muted" style="margin:0">No active members yet.</p>'
        }
        <p class="muted" style="margin:12px 0 0;font-size:12px">Members answer this in their daily metrics checklist.</p>
      </section></div>`
          : ''
      }
      ${
        isAdmin && upcoming.length
          ? `<div class="s12"><h2 class="inc-h">Scheduled</h2>${upcoming
              .map((d) => `<div class="pod-day"><div class="pod-date">${dayHead(d.date)}</div><div class="pod-grid">${d.items.map((p) => podcastCard(p, { date: d.date, admin: true })).join('')}</div></div>`)
              .join('')}</div>`
          : ''
      }
      ${
        past.length
          ? `<div class="s12"><h2 class="inc-h">Earlier podcasts <span class="sub" style="font-size:13px;font-weight:600;color:var(--muted)">· only you can see these</span></h2>${past
              .map((d) => `<div class="pod-day"><div class="pod-date">${dayHead(d.date)}</div><div class="pod-grid">${d.items.map((p) => podcastCard(p, { date: d.date, admin: isAdmin })).join('')}</div></div>`)
              .join('')}</div>`
          : ''
      }
    </div>`;
  // Older videos have no HD thumbnail: YouTube then sends a small grey placeholder.
  app.querySelectorAll('.pod-thumb img[data-fallback]').forEach((img) => {
    const swap = () => {
      if (img.dataset.fallback && img.src !== img.dataset.fallback) img.src = img.dataset.fallback;
    };
    img.addEventListener('error', swap);
    img.addEventListener('load', () => img.naturalWidth <= 120 && swap());
    if (img.complete && img.naturalWidth && img.naturalWidth <= 120) swap();
  });
  app.querySelectorAll('.pod-card [data-play]').forEach((b) => b.addEventListener('click', () => playPodcast(b.closest('.pod-card'))));
  const form = app.querySelector('#pod-form');
  if (form) {
    const hint = () => {
      const d = form.elements.date.value || today;
      const who = speakerOn(d);
      app.querySelector('#pod-hint').innerHTML = who
        ? `${d === today ? 'Today' : esc(prettyDay(d, { weekday: 'long' }))} is a <b>${esc(who)}</b> day · <a href="${esc(searchUrl(who))}" target="_blank" rel="noopener">Find a ${esc(who)} video on YouTube ↗</a>`
        : '';
    };
    form.elements.date.addEventListener('input', hint);
    hint();
    onSubmit(app.querySelector('#rot-form'), async (d) => {
      await api('/api/admin/podcasts/rotation', { method: 'PUT', body: { speakers: d.speakers.split(',').map((x) => x.trim()).filter(Boolean) } });
      toast('Rotation saved');
      renderPodcasts();
    });
    onSubmit(form, async (d) => {
      const id = youtubeIdOf(d.url);
      const extra = id ? await probeVideo(id) : {};
      const p = await api('/api/admin/podcasts', { method: 'POST', body: { ...d, ...extra } });
      toast(d.date === today ? `Posted "${p.title}" — the team has been notified 🎧` : `Scheduled for ${day(d.date)}`);
      renderPodcasts();
    });
  }
  app.querySelectorAll('[data-del-pod]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Remove this podcast?')) return;
      const [date, id] = b.dataset.delPod.split('|');
      await api(`/api/admin/podcasts/${date}/${id}`, { method: 'DELETE' });
      toast('Podcast removed');
      renderPodcasts();
    }),
  );
}

// --- to-do list --------------------------------------------------------------

// "14:30" -> "2:30 PM"
function clock(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
// Current time in the team's time zone, "HH:MM".
const teamNow = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());

function todoTimeFields(t = {}) {
  return `<div class="todo-times">
      <label>Start <input name="start" type="time" value="${esc(t.start || '')}"></label>
      <label>End <input name="end" type="time" value="${esc(t.end || '')}"></label>
    </div>`;
}
// Read the time fields; both or neither.
function readTodoTimes(form) {
  const start = form.elements.start.value;
  const end = form.elements.end.value;
  if (!start && !end) return { start: null, end: null };
  if (!start || !end) throw new Error('Set both a start time and an end time (or leave both empty).');
  if (end <= start) throw new Error('The end time must be after the start time.');
  return { start, end };
}

function openTodoEdit(t, rerender) {
  const { el, close } = openModal(
    'Edit task',
    `<form id="todo-edit">
      <label>Task <input name="text" maxlength="200" required value="${esc(t.text)}"></label>
      ${todoTimeFields(t)}
      <p class="muted" style="font-size:13px;margin:0 0 12px">You'll get a phone notification at the end time if it isn't ticked off.</p>
      <div class="error"></div>
      <button class="btn block" type="submit">Save</button>
    </form>`,
  );
  const form = el.querySelector('#todo-edit');
  onSubmit(form, async (d) => {
    const times = readTodoTimes(form);
    await api(`/api/me/todos/${t.id}`, { method: 'PATCH', body: { text: d.text, ...times } });
    close();
    rerender();
  });
}

async function renderTodos() {
  const { today, todos } = await api('/api/me/todos');
  setTitle('To-do list', prettyDay(today, { weekday: 'long', day: 'numeric', month: 'long' }));
  const now = teamNow();
  const done = todos.filter((t) => t.done).length;
  const pct = todos.length ? Math.round((done / todos.length) * 100) : 0;
  const open = todos.filter((t) => !t.done);
  const finished = todos.filter((t) => t.done);
  const when = (t) => {
    if (!t.start) return '<span class="todo-when anytime">Any time</span>';
    let state = '';
    if (!t.done && t.end <= now) state = '<span class="pill declined">Overdue</span>';
    else if (!t.done && t.start <= now) state = '<span class="pill active">Now</span>';
    return `<span class="todo-when">${ICONS.clock} ${clock(t.start)} – ${clock(t.end)}</span>${state}`;
  };
  const item = (t) => `<li class="todo ${t.done ? 'done' : ''} ${!t.done && t.end && t.end <= now ? 'late' : ''}">
      <label class="todo-check"><input type="checkbox" data-todo="${esc(t.id)}" ${t.done ? 'checked' : ''}><span></span></label>
      <div class="todo-main" data-edit-todo="${esc(t.id)}" title="Tap to edit"><span class="todo-text">${esc(t.text)}</span><div class="todo-meta">${when(t)}</div></div>
      <button type="button" class="icon-btn flat del" data-del-todo="${esc(t.id)}" aria-label="Delete">${ICONS.trash}</button>
    </li>`;
  app.innerHTML = `
    <div class="grid">
      <div class="s12"><section class="card todo-card">
        <div class="todo-head">
          <div><h2>Today's tasks</h2><p class="muted lock-note">${ICONS.lock} Private to you · clears at midnight for a fresh start</p></div>
          ${todos.length ? `<div class="todo-score"><b>${done}/${todos.length}</b><small>done</small></div>` : ''}
        </div>
        ${todos.length ? `<div class="inc-track todo-bar"><span style="width:${pct}%" class="${pct === 100 ? 'won' : ''}"></span></div>` : ''}
        ${pct === 100 && todos.length ? '<div class="todo-cheer">🎉 Everything done for today. Great work!</div>' : ''}
        <form id="todo-form" class="todo-add">
          <div class="todo-add-row">
            <input name="text" maxlength="200" autocomplete="off" required placeholder="Add a task, e.g. Send 20 DMs">
            <button class="btn" type="submit">${ICONS.plus} Add</button>
          </div>
          ${todoTimeFields()}
          <p class="todo-hint">Set a start and end time and your phone will remind you at the end time if the task isn't ticked off.</p>
        </form>
        <div class="error" id="todo-error"></div>
        ${
          todos.length
            ? `<ul class="todo-list">${open.map(item).join('')}</ul>${finished.length ? `<div class="todo-sub">Done</div><ul class="todo-list">${finished.map(item).join('')}</ul>` : ''}`
            : `<div class="empty">${ICONS.todo}Nothing on today's list yet. What do you want to get done?</div>`
        }
      </section></div>
    </div>`;
  const form = app.querySelector('#todo-form');
  const input = form.elements.text;
  if (matchMedia('(hover: hover)').matches) input.focus();
  // Picking a start time suggests an end time an hour later.
  form.elements.start.addEventListener('change', () => {
    const st = form.elements.start.value;
    if (!st || form.elements.end.value) return;
    const [h, m] = st.split(':').map(Number);
    if (h < 23) form.elements.end.value = `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = app.querySelector('#todo-error');
    err.textContent = '';
    const text = input.value.trim();
    if (!text) return;
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const times = readTodoTimes(form);
      await api('/api/me/todos', { method: 'POST', body: { text, ...times } });
      await renderTodos();
      app.querySelector('#todo-form [name=text]')?.focus();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
  app.querySelectorAll('[data-todo]').forEach((c) =>
    c.addEventListener('change', async () => {
      c.closest('.todo').classList.toggle('done', c.checked);
      await api(`/api/me/todos/${c.dataset.todo}`, { method: 'PATCH', body: { done: c.checked } });
      renderTodos();
    }),
  );
  app.querySelectorAll('[data-del-todo]').forEach((b) =>
    b.addEventListener('click', async () => {
      await api(`/api/me/todos/${b.dataset.delTodo}`, { method: 'DELETE' });
      renderTodos();
    }),
  );
  app.querySelectorAll('[data-edit-todo]').forEach((el) =>
    el.addEventListener('click', () => openTodoEdit(todos.find((x) => x.id === el.dataset.editTodo), renderTodos)),
  );
  // Keep "Now" / "Overdue" current while the page is open.
  clearInterval(renderTodos.timer);
  renderTodos.timer = setInterval(() => {
    if (location.hash !== '#/todo') return clearInterval(renderTodos.timer);
    if (!document.querySelector('.overlay') && document.activeElement?.closest?.('#todo-form') == null) renderTodos();
  }, 60000);
}

// --- library ----------------------------------------------------------------

const fileSize = (bytes) => (!bytes ? '' : bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
// A simple "cover" for a book: its initials on a colour picked from the title.
function bookCover(title) {
  const colours = [['#1d3f9e', '#4f7cff'], ['#0b1f4d', '#2563eb'], ['#7a4b0c', '#f0a92a'], ['#0e5c49', '#22b07d'], ['#5b2a86', '#9d6bff'], ['#8a1f3d', '#e5487a']];
  const [a, b] = colours[hash(title) % colours.length];
  const initials = title.split(/\s+/).map((w) => (w.match(/[A-Za-z]/) || [''])[0].toUpperCase()).filter(Boolean).slice(0, 2).join('') || 'B';
  return `<div class="book-cover" style="background:linear-gradient(150deg,${a},${b})"><span>${esc(initials)}</span>${ICONS.book}</div>`;
}

// Shrink a photo to a book-cover size JPEG before uploading (phone photos are big).
async function coverJpeg(file, { square = false, max = 900 } = {}) {
  if (!/^image\//.test(file.type || '')) throw new Error('Please choose a picture (JPG or PNG).');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // Square pictures (profile photos) are cropped from the middle.
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const [sx, sy, sw, sh] = square ? [(img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side] : [0, 0, img.naturalWidth, img.naturalHeight];
    const scale = Math.min(1, max / Math.max(sw, sh));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(sw * scale));
    c.height = Math.max(1, Math.round(sh * scale));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not read that picture.'))), 'image/jpeg', 0.85));
  } catch (err) {
    throw new Error(err.message?.includes('picture') ? err.message : 'Could not read that picture. Try a JPG or PNG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
// Upload a cover picture; returns its URL.
function uploadCover(file, title) {
  return uploadPicture(file, { folder: 'covers', name: title, handleUploadUrl: '/api/admin/library/upload' });
}
async function uploadPicture(file, { folder, name, handleUploadUrl, square = false, max = 900, prepared = false }) {
  const [{ upload }, jpeg] = await Promise.all([loadBlobUpload(), prepared ? file : coverJpeg(file, { square, max })]);
  const safe = String(name || 'picture').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'picture';
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 60000);
  try {
    const result = await upload(`${folder}/${safe}.jpg`, jpeg, {
      access: 'public',
      handleUploadUrl,
      headers: { 'X-Requested-With': 'prime-money' },
      contentType: 'image/jpeg',
      abortSignal: stop.signal,
    });
    return result.url;
  } catch (err) {
    throw new Error(stop.signal.aborted ? 'The picture upload timed out. Check your connection and try again.' : `Picture upload failed: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
}
const coverHtml = (b) => (b.cover ? `<div class="book-cover has-img"><img src="${esc(b.cover)}" alt="" loading="lazy"></div>` : bookCover(b.title));

// Position a photo inside a round frame (drag to move, pinch / slider / wheel
// to zoom), then upload the framed part as the profile picture.
async function openPhotoCropper(file, { onSaved }) {
  if (!/^image\//.test(file.type || '')) return toast('Please choose a picture (JPG or PNG).');
  const src = URL.createObjectURL(file);
  const img = new Image();
  img.src = src;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(src);
    return toast('Could not read that picture. Try a JPG or PNG.');
  }
  const { el, close } = openModal(
    'Position your picture',
    `<div class="crop">
      <div class="crop-stage" id="crop-stage"><img src="${src}" alt="" draggable="false"><div class="crop-ring"></div></div>
      <p class="muted crop-tip">Drag to move · pinch or use the slider to zoom</p>
      <label class="crop-zoom"><span>−</span><input type="range" id="crop-zoom" min="1" max="4" step="0.01" value="1"><span>+</span></label>
      <div class="error"></div>
      <div class="crop-btns"><button type="button" class="btn soft" data-close>Cancel</button><button type="button" class="btn" id="crop-save">Save picture</button></div>
    </div>`,
    { sticky: true },
  );
  const stage = el.querySelector('#crop-stage');
  const pic = stage.querySelector('img');
  const slider = el.querySelector('#crop-zoom');
  const S = () => stage.clientWidth; // frame size on screen
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  let zoom = 1;
  let x = 0;
  let y = 0; // image top-left inside the frame, in screen pixels
  const base = () => S() / Math.min(iw, ih); // "cover" scale at zoom 1
  const clamp = () => {
    const k = base() * zoom;
    x = Math.min(0, Math.max(S() - iw * k, x));
    y = Math.min(0, Math.max(S() - ih * k, y));
  };
  const draw = () => {
    clamp();
    const k = base() * zoom;
    pic.style.width = `${iw * k}px`;
    pic.style.height = `${ih * k}px`;
    pic.style.transform = `translate(${x}px, ${y}px)`;
  };
  // Zoom keeping the point (cx, cy) of the frame still.
  const zoomTo = (z, cx = S() / 2, cy = S() / 2) => {
    z = Math.min(4, Math.max(1, z));
    const r = z / zoom;
    x = cx - (cx - x) * r;
    y = cy - (cy - y) * r;
    zoom = z;
    slider.value = String(z);
    draw();
  };
  // Start centred.
  const k0 = base();
  x = (S() - iw * k0) / 2;
  y = (S() - ih * k0) / 2;
  draw();

  const pointers = new Map();
  let pinch = null;
  stage.addEventListener('pointerdown', (e) => {
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom };
    }
  });
  stage.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const now = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, now);
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const box = stage.getBoundingClientRect();
      zoomTo((pinch.z * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d, (a.x + b.x) / 2 - box.left, (a.y + b.y) / 2 - box.top);
    } else if (pointers.size === 1) {
      x += now.x - prev.x;
      y += now.y - prev.y;
      draw();
    }
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const box = stage.getBoundingClientRect();
      zoomTo(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08), e.clientX - box.left, e.clientY - box.top);
    },
    { passive: false },
  );
  slider.addEventListener('input', () => zoomTo(Number(slider.value)));

  el.querySelector('#crop-save').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const err = el.querySelector('.error');
    err.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      // Cut out exactly what's inside the frame, at 400 x 400.
      const k = base() * zoom;
      const c = document.createElement('canvas');
      c.width = c.height = 400;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 400, 400);
      ctx.drawImage(img, -x / k, -y / k, S() / k, S() / k, 0, 0, 400, 400);
      const jpeg = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not save that picture.'))), 'image/jpeg', 0.88));
      await onSaved(jpeg);
      close();
      URL.revokeObjectURL(src);
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
      btn.textContent = 'Save picture';
    }
  });
}

// The upload helper is only needed by the admin, so it loads on demand.
function loadBlobUpload() {
  if (window.PrimeBlob) return Promise.resolve(window.PrimeBlob);
  return (loadBlobUpload.p ??= new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = '/vendor/blob-upload.js';
    tag.onload = () => resolve(window.PrimeBlob);
    tag.onerror = () => reject(new Error('Could not load the uploader. Check your connection and try again.'));
    document.head.appendChild(tag);
  }));
}

function openReadingForm(book, onSaved) {
  const editing = Boolean(book?.id);
  const today = new Date().toISOString().slice(0, 10);
  const { el, close } = openModal(
    editing ? 'Edit book' : 'Add a book you read',
    `<form id="read-form">
      <label>Book title <input name="title" maxlength="150" required value="${esc(book?.title || '')}" placeholder="e.g. Atomic Habits"></label>
      <label>Author <input name="author" maxlength="100" value="${esc(book?.author || '')}" placeholder="e.g. James Clear"></label>
      <div class="row2">
        <label>Number of pages <input name="pages" type="number" min="1" step="1" inputmode="numeric" required value="${esc(book?.pages || '')}" placeholder="e.g. 320"></label>
        <label>Finished on <input name="finished" type="date" max="${today}" value="${esc(book?.finished || today)}" required></label>
      </div>
      <p class="muted lock-note">${ICONS.lock} Only you can see your library.</p>
      <div class="error"></div>
      <button class="btn block" type="submit">${editing ? 'Save changes' : 'Add to my library'}</button>
    </form>`,
  );
  onSubmit(el.querySelector('#read-form'), async (d) => {
    await api(editing ? `/api/me/reading/${book.id}` : '/api/me/reading', { method: editing ? 'PUT' : 'POST', body: d });
    close();
    toast(editing ? 'Book updated' : 'Added to your library 📚');
    onSaved();
  });
}

async function renderLibrary(tab = 'team') {
  setTitle('Library', tab === 'mine' ? 'Your private reading list' : 'Books for the team');
  const isAdmin = state.info.user.role === 'admin';
  const tabs = `<div class="lib-tabs seg"><a href="#/library" class="${tab === 'team' ? 'on' : ''}">${ICONS.book} Team library</a><a href="#/library/mine" class="${tab === 'mine' ? 'on' : ''}">${ICONS.lock} My library</a></div>`;

  if (tab === 'mine') {
    const data = await api('/api/me/reading');
    const t = data.totals;
    app.innerHTML = `
      ${tabs}
      <div class="lib-stats">
        <div><b>${t.books}</b><small>Books read</small></div>
        <div><b>${t.pages.toLocaleString()}</b><small>Pages read</small></div>
        <div><b>${t.thisYear}</b><small>Books in ${esc(t.year)}</small></div>
      </div>
      <section class="card">
        <div class="card-head"><h2>My books</h2><button type="button" class="btn small" id="add-read">${ICONS.plus} Add a book</button></div>
        <p class="muted lock-note" style="margin-top:-6px">${ICONS.lock} Private — only you can see this list.</p>
        ${
          data.books.length
            ? `<ul class="read-list">${data.books
                .map(
                  (b) => `<li>${bookCover(b.title)}
                  <div class="read-main"><b>${esc(b.title)}</b><span>${b.author ? esc(b.author) + ' · ' : ''}${b.pages.toLocaleString()} pages</span><small>Finished ${esc(prettyDay(b.finished, { day: 'numeric', month: 'short', year: 'numeric' }))}</small></div>
                  <div class="read-act"><button type="button" class="icon-btn flat" data-edit-read="${esc(b.id)}" aria-label="Edit">${ICONS.edit}</button><button type="button" class="icon-btn flat del" data-del-read="${esc(b.id)}" aria-label="Delete">${ICONS.trash}</button></div></li>`,
                )
                .join('')}</ul>`
            : `<div class="empty">${ICONS.book}No books yet. Add the first book you've read.</div>`
        }
      </section>`;
    const rerender = () => renderLibrary('mine');
    app.querySelector('#add-read').addEventListener('click', () => openReadingForm(null, rerender));
    app.querySelectorAll('[data-edit-read]').forEach((b) => b.addEventListener('click', () => openReadingForm(data.books.find((x) => x.id === b.dataset.editRead), rerender)));
    app.querySelectorAll('[data-del-read]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('Remove this book from your library?')) return;
        await api(`/api/me/reading/${b.dataset.delRead}`, { method: 'DELETE' });
        toast('Book removed');
        rerender();
      }),
    );
    return;
  }

  const { books, uploads } = await api('/api/library');
  const addForm = isAdmin
    ? `<section class="card">
        <div class="card-head"><h2>Add a book</h2><span class="sub">The team gets a notification</span></div>
        <form id="book-form">
          <div class="row2">
            <label>Title <input name="title" maxlength="150" required placeholder="e.g. Rich Dad Poor Dad"></label>
            <label>Author <input name="author" maxlength="100" placeholder="e.g. Robert Kiyosaki"></label>
          </div>
          <div class="row2">
            <label>Pages (optional) <input name="pages" type="number" min="1" step="1" inputmode="numeric"></label>
            <label>Short description (optional) <input name="description" maxlength="500" placeholder="Why the team should read it"></label>
          </div>
          ${
            uploads
              ? `<label class="file-drop">${ICONS.download}<span id="file-label"><b>Choose the PDF</b> or drop it here</span><input name="file" type="file" accept="application/pdf,.pdf"></label>
                 <details class="lib-link"><summary>Or add a link instead (e.g. Google Drive)</summary><input name="link" type="url" placeholder="https://..." style="margin-top:8px"></details>`
              : `<label>Link to the PDF <input name="link" type="url" placeholder="https://..." required></label>`
          }
          ${uploads ? `<label class="cover-pick"><span class="cover-preview" id="cover-preview">${ICONS.image}</span><span><b>Book picture (optional)</b><small id="cover-label">Add the cover so the team can recognise it</small></span><input name="coverFile" type="file" accept="image/*"></label>` : ''}
          <div class="upload-progress" hidden><div class="inc-track"><span></span></div><small></small></div>
          <div class="error"></div>
          <button class="btn navy" type="submit" id="book-submit">${ICONS.book} Add to the library</button>
        </form>
      </section>`
    : '';
  app.innerHTML = `
    ${tabs}
    ${addForm}
    <section class="card">
      <div class="card-head"><h2>Team library <span class="count-pill">${books.length}</span></h2>
        ${books.length > 4 ? '<input type="search" id="book-search" class="lib-search" placeholder="Search title or author">' : ''}</div>
      ${
        books.length
          ? `<div class="book-grid">${books
              .map(
                (b) => `<div class="book" data-search="${esc(`${b.title} ${b.author}`.toLowerCase())}">
                ${coverHtml(b)}
                <div class="book-info"><b>${esc(b.title)}</b>${b.author ? `<span>${esc(b.author)}</span>` : ''}
                  <small>${[b.pages ? `${b.pages} pages` : '', b.isFile ? `PDF${b.size ? ' · ' + fileSize(b.size) : ''}` : 'Link'].filter(Boolean).join(' · ')}</small>
                  ${b.description ? `<p>${esc(b.description)}</p>` : ''}</div>
                <div class="book-actions">
                  <a class="btn small" href="${esc(b.downloadUrl)}" target="_blank" rel="noopener" ${b.isFile ? 'download' : ''}>${ICONS.download} ${b.isFile ? 'Download' : 'Open'}</a>
                  <button type="button" class="btn soft small" data-read-it="${esc(b.id)}">I read it</button>
                  ${
                    isAdmin && uploads
                      ? `<label class="btn soft small cover-btn">${ICONS.image} ${b.cover ? 'Change picture' : 'Add picture'}<input type="file" accept="image/*" data-cover-book="${esc(b.id)}" hidden></label>${b.cover ? `<button type="button" class="link-btn" data-uncover="${esc(b.id)}">Remove picture</button>` : ''}`
                      : ''
                  }
                  ${isAdmin ? `<button type="button" class="icon-btn flat del" data-del-book="${esc(b.id)}" aria-label="Remove">${ICONS.trash}</button>` : ''}
                </div>
              </div>`,
              )
              .join('')}</div>`
          : `<div class="empty">${ICONS.book}No books yet.${isAdmin ? ' Add the first one above.' : ' Your team lead will add books here.'}</div>`
      }
    </section>`;

  app.querySelector('#book-search')?.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    app.querySelectorAll('.book').forEach((el) => (el.hidden = q && !el.dataset.search.includes(q)));
  });
  app.querySelectorAll('[data-read-it]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const b = books.find((x) => x.id === btn.dataset.readIt);
      openReadingForm({ title: b.title, author: b.author, pages: b.pages || '' }, () => (location.hash = '#/library/mine'));
    }),
  );
  app.querySelectorAll('[data-cover-book]').forEach((input) =>
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      const b = books.find((x) => x.id === input.dataset.coverBook);
      const label = input.closest('.cover-btn');
      label.classList.add('busy');
      label.firstChild.nextSibling.textContent = ' Uploading…';
      try {
        const cover = await uploadCover(file, b.title);
        await api(`/api/admin/library/${b.id}/cover`, { method: 'PUT', body: { cover } });
        toast('Book picture saved');
        renderLibrary('team');
      } catch (err) {
        toast(err.message);
        renderLibrary('team');
      }
    }),
  );
  app.querySelectorAll('[data-uncover]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      if (!confirm('Remove this book picture?')) return;
      await api(`/api/admin/library/${btn.dataset.uncover}/cover`, { method: 'PUT', body: { cover: null } });
      toast('Picture removed');
      renderLibrary('team');
    }),
  );
  app.querySelectorAll('[data-del-book]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      if (!confirm('Remove this book from the team library? The PDF is deleted too.')) return;
      await api(`/api/admin/library/${btn.dataset.delBook}`, { method: 'DELETE' });
      toast('Book removed');
      renderLibrary('team');
    }),
  );

  const form = app.querySelector('#book-form');
  if (!form) return;
  const fileInput = form.elements.file;
  fileInput?.addEventListener('change', () => {
    const f = fileInput.files[0];
    app.querySelector('#file-label').innerHTML = f ? `<b>${esc(f.name)}</b> · ${fileSize(f.size)}` : '<b>Choose the PDF</b> or drop it here';
    if (f && !form.elements.title.value) form.elements.title.value = f.name.replace(/\.pdf$/i, '').replace(/[-_]+/g, ' ');
  });
  const coverInput = form.elements.coverFile;
  coverInput?.addEventListener('change', () => {
    const f = coverInput.files[0];
    const box = app.querySelector('#cover-preview');
    if (box.dataset.url) URL.revokeObjectURL(box.dataset.url);
    if (f) {
      box.dataset.url = URL.createObjectURL(f);
      box.innerHTML = `<img src="${box.dataset.url}" alt="">`;
      app.querySelector('#cover-label').textContent = f.name;
    } else {
      box.innerHTML = ICONS.image;
      app.querySelector('#cover-label').textContent = 'Add the cover so the team can recognise it';
    }
  });
  onSubmit(form, async (d) => {
    const file = fileInput?.files[0];
    const coverFile = coverInput?.files[0];
    let fileInfo = { url: (d.link || '').trim() };
    if (file) {
      if (file.type && file.type !== 'application/pdf') throw new Error('Please choose a PDF file.');
      const { upload } = await loadBlobUpload();
      const bar = form.querySelector('.upload-progress');
      bar.hidden = false;
      const show = (pct) => {
        bar.querySelector('span').style.width = `${pct}%`;
        bar.querySelector('small').textContent = pct < 100 ? `Uploading… ${Math.round(pct)}%` : 'Saving…';
      };
      show(0);
      const safe = file.name.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '') || 'book.pdf';
      // Give up (with a clear message) if the upload makes no progress for 45 seconds.
      const stop = new AbortController();
      let lastProgress = Date.now();
      let lastPct = -1;
      let watchdog;
      const stalled = new Promise((_, reject) => {
        watchdog = setInterval(() => {
          if (Date.now() - lastProgress > 45000) {
            stop.abort();
            reject(new Error('stalled'));
          }
        }, 3000);
      });
      let result;
      try {
        result = await Promise.race([
          upload(`library/${safe.endsWith('.pdf') ? safe : safe + '.pdf'}`, file, {
            access: 'public',
            handleUploadUrl: '/api/admin/library/upload',
            headers: { 'X-Requested-With': 'prime-money' },
            contentType: 'application/pdf',
            multipart: file.size > 8 * 1024 * 1024,
            abortSignal: stop.signal,
            onUploadProgress: ({ percentage }) => {
              if (percentage > lastPct) {
                lastPct = percentage;
                lastProgress = Date.now();
              }
              show(percentage);
            },
          }),
          stalled,
        ]);
      } catch (err) {
        bar.hidden = true;
        throw new Error(stop.signal.aborted ? 'The upload stopped making progress. Check your connection and try again.' : `Upload failed: ${err.message}`);
      } finally {
        clearInterval(watchdog);
      }
      fileInfo = { url: result.url, downloadUrl: result.downloadUrl, size: file.size };
    } else if (!fileInfo.url) {
      throw new Error(uploads ? 'Choose the PDF, or add a link.' : 'Add the link to the PDF.');
    }
    let cover = null;
    if (coverFile) {
      const bar = form.querySelector('.upload-progress');
      bar.hidden = false;
      bar.querySelector('small').textContent = 'Uploading the picture…';
      cover = await uploadCover(coverFile, d.title);
    }
    await api('/api/admin/library', { method: 'POST', body: { title: d.title, author: d.author, pages: d.pages, description: d.description, ...fileInfo, cover } });
    toast('Book added — the team has been notified 📚');
    renderLibrary('team');
  });
}

// Any 401 mid-session (expired cookie) sends the user back to sign in.
window.addEventListener('unhandledrejection', (e) => {
  if (e.reason?.status === 401) {
    e.preventDefault();
    boot();
  } else if (e.reason?.message) {
    toast(e.reason.message);
  }
});

boot();
