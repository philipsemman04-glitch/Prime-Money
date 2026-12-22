const path = require('node:path');
const express = require('express');
const auth = require('./auth');
const { getNgnRate } = require('./rates');
const {
  createNotifier,
  fundRequestEmail,
  memberRequestEmail,
  scoutingReminderEmail,
  goalsSentEmail,
  goalCommentEmail,
  formatMoney,
  POT_LABELS,
} = require('./notify');
const { createPusher } = require('./push');
const { METRICS, progressOf, statusOf, cleanIncentive, weekStart } = require('./incentives');

// File storage for the library's PDFs (Vercel Blob). Uploads go from the
// browser straight to storage, so big books aren't limited by Vercel's
// request size; the server only hands out short-lived upload permission.
function defaultBlob() {
  const enabled = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
  return {
    enabled,
    handleUpload: (opts) => require('@vercel/blob/client').handleUpload(opts),
    del: (url) => require('@vercel/blob').del(url),
  };
}
const isBlobUrl = (u) => {
  try {
    const { protocol, hostname } = new URL(u);
    return protocol === 'https:' && hostname.endsWith('.blob.vercel-storage.com');
  } catch {
    return false;
  }
};
const isHttpsUrl = (u) => {
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
};

// Browsers' push services. Devices may only register endpoints on these hosts.
const PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
const isPushEndpoint = (value) => {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
};

// Dates for scouting and goals follow the team's time zone (Lagos by default).
const TEAM_TZ = process.env.TEAM_TIMEZONE || 'Africa/Lagos';
const dayIn = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TEAM_TZ }).format(d); // YYYY-MM-DD
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const monthName = (month) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// Scouting summary for one member from their recent entries.
// Daily scouting minimums (the admin can change them).
const DEFAULT_MINIMUM = { dms: 40, posts: 2, engagements: 40 };
const metMinimum = (e, min) => e.dms >= min.dms && e.posts >= min.posts && e.engagements >= min.engagements;

function scoutingSummary(entries, today, min = DEFAULT_MINIMUM) {
  const days = new Set(entries.map((e) => e.date));
  let streak = 0;
  let day = days.has(today) ? today : addDays(today, -1);
  while (days.has(day)) {
    streak++;
    day = addDays(day, -1);
  }
  const sum = (list) => ({
    dms: list.reduce((s, e) => s + e.dms, 0),
    posts: list.reduce((s, e) => s + e.posts, 0),
    engagements: list.reduce((s, e) => s + e.engagements, 0),
    responses: list.reduce((s, e) => s + (e.responses ?? 0), 0),
    optimisedDays: list.filter((e) => e.optimised).length,
    podcasts: list.reduce((s, e) => s + e.podcasts.length, 0),
    days: list.length,
    metDays: list.filter((e) => metMinimum(e, min)).length,
  });
  const weekStart = addDays(today, -6);
  return {
    streak,
    week: sum(entries.filter((e) => e.date >= weekStart && e.date <= today)),
    month: sum(entries.filter((e) => e.date.slice(0, 7) === today.slice(0, 7))),
  };
}

const publicScouting = (e) => ({
  date: e.date,
  dms: e.dms,
  posts: e.posts,
  engagements: e.engagements,
  responses: e.responses ?? 0,
  optimised: Boolean(e.optimised),
  orders: e.orders ?? '',
  podcasts: e.podcasts,
  screenshots: e.screenshots ?? [],
  upworkProposals: e.upworkProposals ?? 0,
  upworkNotes: e.upworkNotes ?? '',
  fiverrOffers: e.fiverrOffers ?? 0,
  fiverrNotes: e.fiverrNotes ?? '',
  watchedPodcast: e.watchedPodcast ?? null,
  podcastLesson: e.podcastLesson ?? '',
});
const publicGoal = (g) => ({ id: g.id, text: g.text, month: g.month, done: g.done, doneAt: g.doneAt, createdAt: g.createdAt });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const INCOME_CATEGORIES = ['Salary', 'Bonus', 'Business', 'Investment', 'Gift', 'Other income'];
const EXPENSE_CATEGORIES = [
  'Housing', 'Food', 'Transport', 'Utilities', 'Health', 'Education',
  'Entertainment', 'Shopping', 'Family', 'Savings', 'Debt', 'Other',
];
const CURRENCIES = ['USD', 'NGN'];
const FUND_REQUEST_CATEGORY = 'Fund request';

// Every income is split into these pots. Expenses and approved fund
// requests are taken out of one pot (expenses default to personal).
const POTS = ['business', 'personal', 'savings', 'investment'];
const DEFAULT_ALLOCATION = { business: 30, personal: 30, savings: 20, investment: 20 };

function parseAllocation(raw) {
  try {
    const a = JSON.parse(raw);
    if (POTS.every((p) => Number.isFinite(a?.[p])) && POTS.reduce((s, p) => s + a[p], 0) === 100) return a;
  } catch {}
  return { ...DEFAULT_ALLOCATION };
}

function computePots(txs, allocation, requests = []) {
  const income = txs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amountCents, 0);
  return POTS.map((pot) => {
    const allocated = Math.round((income * allocation[pot]) / 100);
    const spent = txs
      .filter((t) => t.type === 'expense' && (t.pot || 'personal') === pot)
      .reduce((s, t) => s + t.amountCents, 0);
    const pending = requests
      .filter((r) => r.status === 'pending' && r.pot === pot)
      .reduce((s, r) => s + r.amountCents, 0);
    return { pot, percent: allocation[pot], allocated, spent, available: allocated - spent, pending };
  });
}

function publicRequest(r, member) {
  return {
    id: r.id,
    title: r.title,
    pot: r.pot,
    amount: r.amountCents,
    originalCurrency: r.origCurrency,
    originalAmount: r.origAmountCents,
    items: r.items,
    reason: r.reason,
    bankName: r.bankName,
    accountNumber: r.accountNumber,
    accountName: r.accountName,
    status: r.status,
    adminNote: r.adminNote,
    decidedAt: r.decidedAt,
    receipt: r.receipt ? { name: r.receipt.name } : null,
    createdAt: r.createdAt,
    ...(member ? { member: { id: member.id, displayName: member.displayName, username: member.username } } : {}),
  };
}

const byNewest = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt));

const LOGIN_MAX_FAILURES = 8;
const LOGIN_LOCK_MS = 15 * 60 * 1000;

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

function parseMonth(value) {
  if (value === undefined) return currentMonth();
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null;
}

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

function publicUser(u) {
  return { id: u.id, displayName: u.displayName, username: u.username, role: u.role, email: u.email ?? null };
}

// Empty string clears; otherwise must look like an email address.
function cleanEmail(value) {
  if (value === null || value === undefined || value === '') return { email: null };
  if (typeof value !== 'string') return { error: 'Enter a valid email address.' };
  const email = value.trim().toLowerCase();
  if (!email) return { email: null };
  if (email.length > 200 || !EMAIL_RE.test(email)) return { error: 'Enter a valid email address.' };
  return { email };
}

const signed = (t) => (t.type === 'income' ? t.amountCents : -t.amountCents);

// All figures are computed from a member's full list of transactions (USD cents).
function summarize(txs, month) {
  const inMonth = txs.filter((t) => t.date?.startsWith(month));
  const income = inMonth.filter((t) => t.type === 'income').reduce((s, t) => s + t.amountCents, 0);
  const expense = inMonth.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amountCents, 0);

  const byCategory = new Map();
  for (const t of inMonth) {
    if (t.type === 'expense') byCategory.set(t.category, (byCategory.get(t.category) ?? 0) + t.amountCents);
  }

  const trend = [];
  for (let i = -5; i <= 0; i++) {
    const m = shiftMonth(month, i);
    const rows = txs.filter((t) => t.date?.startsWith(m));
    trend.push({
      month: m,
      income: rows.filter((t) => t.type === 'income').reduce((s, t) => s + t.amountCents, 0),
      expense: rows.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amountCents, 0),
    });
  }

  return {
    month,
    income,
    expense,
    net: income - expense,
    balance: txs.reduce((s, t) => s + signed(t), 0),
    categories: [...byCategory].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total),
    trend,
  };
}

function publicTransactions(txs, month) {
  return txs
    .filter((t) => t.date?.startsWith(month))
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)))
    .map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amountCents,
      originalCurrency: t.origCurrency,
      originalAmount: t.origAmountCents,
      category: t.category,
      note: t.note,
      date: t.date,
      pot: t.type === 'expense' ? t.pot || 'personal' : null,
    }));
}

async function dashboardFor(store, userId, month) {
  const [txs, requests, rawAllocation] = await Promise.all([
    store.listTransactions({ userId }),
    store.listRequests({ userId, status: 'pending' }),
    store.getSetting('allocation'),
  ]);
  return {
    summary: summarize(txs, month),
    pots: computePots(txs, parseAllocation(rawAllocation), requests),
    transactions: publicTransactions(txs, month),
  };
}

// YouTube video id from any usual link (watch, youtu.be, shorts, live, embed).
function youtubeId(link) {
  let u;
  try {
    u = new URL(String(link || '').trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/) || [])[1];
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
// Details of a video for its card: title and channel (YouTube oEmbed), plus
// length, views, upload date, channel picture and whether it can play inside
// the app (from the public watch page). Best effort: missing parts stay empty.
async function youtubeInfo(id) {
  const info = {};
  const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' };
  await Promise.all([
    (async () => {
      try {
        const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { signal: AbortSignal.timeout(5000) });
        if (!r.ok) return;
        const j = await r.json();
        info.title = String(j.title || '').slice(0, 200);
        info.channel = String(j.author_name || '').slice(0, 100);
      } catch {}
    })(),
    (async () => {
      try {
        const r = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, { headers, signal: AbortSignal.timeout(7000) });
        if (!r.ok) return;
        const html = await r.text();
        const pick = (re) => (html.match(re) || [])[1];
        const secs = Number(pick(/"lengthSeconds":"(\d+)"/));
        if (secs > 0) info.duration = secs;
        const viewText = pick(/"viewCount":"(\d+)"/) || pick(/"originalViewCount":"(\d+)"/) || pick(/"videoViewCountRenderer":\{"viewCount":\{"simpleText":"([\d,.]+) views?"/);
        if (viewText) info.views = Number(String(viewText).replace(/[^\d]/g, ''));
        const published = pick(/"(?:publishDate|uploadDate)":"([^"]+)"/) || pick(/"publishDate":\{"simpleText":"([^"]+)"/) || pick(/"dateText":\{"simpleText":"([^"]+)"/);
        if (published && !Number.isNaN(Date.parse(published))) info.publishedAt = new Date(published).toISOString();
        const avatar = pick(/"videoOwnerRenderer":\{"thumbnail":\{"thumbnails":\[\{"url":"(https:\/\/yt3\.ggpht\.com\/[^"]+)"/);
        if (avatar) info.channelAvatar = avatar.replace(/=s\d+-/, '=s88-');
        const embeddable = pick(/"playableInEmbed":(true|false)/);
        if (embeddable) info.embeddable = embeddable === 'true';
        if (!info.channel) info.channel = String(pick(/"ownerChannelName":"([^"]+)"/) || '').slice(0, 100);
      } catch {}
    })(),
  ]);
  return Object.keys(info).length ? info : null;
}

function createApp(store, { sessionSecret, secureCookies = false, fetchLiveRate, notifier = createNotifier(), pusher = createPusher(), cronSecret, blob = defaultBlob(), reminderGapMs = 20000, clock = () => new Date(), fetchVideoInfo = youtubeInfo, podcastPlan = require('./podcast-plan.json'), polls = require('./polls.json') } = {}) {
  if (!sessionSecret) throw new Error('sessionSecret is required');
  const app = express();

  const settings = { get: (k) => store.getSetting(k), set: (k, v) => store.setSetting(k, v) };
  const ngnRate = () => getNgnRate(settings, fetchLiveRate ? { fetchLive: fetchLiveRate } : {});
  const adminExists = async () => (await store.listUsers()).some((u) => u.role === 'admin');

  async function startSession(res, user) {
    const token = auth.signSession(sessionSecret, user.id, user.sessionVersion ?? 0);
    await store.updateUser(user.id, { lastLoginAt: new Date().toISOString() });
    res.setHeader('Set-Cookie', auth.sessionCookie(token, { secure: secureCookies, maxAgeMs: auth.SESSION_TTL_MS }));
  }

  // Phone notifications to some members. Never fails the caller; devices
  // that have unsubscribed are forgotten. Returns the ids of the users reached.
  async function pushTo(userIds, payload) {
    const reached = new Set();
    if (!pusher.enabled || !userIds.length) return reached;
    try {
      const ids = new Set(userIds);
      const devices = (await store.listDevices()).filter((d) => ids.has(d.userId));
      await Promise.all(
        devices.map(async (d) => {
          try {
            await pusher.send({ endpoint: d.endpoint, keys: d.keys }, payload);
            reached.add(d.userId);
          } catch (err) {
            if (err.statusCode === 404 || err.statusCode === 410) await store.deleteDevice(d.id).catch(() => {});
            else console.error('Push failed:', err.message);
          }
        }),
      );
    } catch (err) {
      console.error('Push failed:', err.message);
    }
    return reached;
  }
  const adminIds = async () => (await store.listUsers()).filter((u) => u.role === 'admin' && u.status === 'active').map((u) => u.id);

  // Tell a member about their request. Never fails the caller.
  const REQUEST_PUSH = {
    approved: (r, amount) => ({ title: 'Request approved ✅', body: `Your ${amount} request "${r.title}" was approved.` }),
    paid: (r, amount) => ({ title: 'Payment sent 💸', body: `Your ${amount} for "${r.title}" has been paid. Tap to see the receipt.` }),
    declined: (r, amount) => ({ title: 'Request declined', body: `Your ${amount} request "${r.title}" was declined.${r.adminNote ? ` ${r.adminNote}` : ''}` }),
  };
  async function emailMember(req, request, kind) {
    await pushTo([request.userId], { ...REQUEST_PUSH[kind](request, formatMoney(request.amountCents, 'USD')), url: '/#/requests', tag: `request-${request.id}` });
    try {
      const member = await store.getUser(request.userId);
      if (!member?.email || !notifier.enabled) return;
      const teamName = (await store.getSetting('team_name')) || 'Prime Team';
      const url = `${req.protocol}://${req.get('host')}/#/requests`;
      await notifier.send({ to: member.email, ...memberRequestEmail({ kind, request, member, teamName, url }) });
    } catch (err) {
      console.error(`Member ${kind} email failed:`, err.message);
    }
  }

  const appUrl = (req, hash) => `${req.protocol}://${req.get('host')}/${hash}`;
  async function sendQuietly(label, msg) {
    if (!notifier.enabled || !msg.to) return;
    try {
      await notifier.send(msg);
    } catch (err) {
      console.error(`${label} email failed:`, err.message);
    }
  }

  async function scoutingMinimum() {
    const [dms, posts, engagements] = await Promise.all([
      store.getSetting('scout_min_dms'),
      store.getSetting('scout_min_posts'),
      store.getSetting('scout_min_engagements'),
    ]);
    const pick = (v, d) => (v === null ? d : Number(v));
    return {
      dms: pick(dms, DEFAULT_MINIMUM.dms),
      posts: pick(posts, DEFAULT_MINIMUM.posts),
      engagements: pick(engagements, DEFAULT_MINIMUM.engagements),
    };
  }

  async function scoutingFor(userId) {
    const today = dayIn(clock());
    const entries = (await store.listScouting({ userId, from: addDays(today, -62) })).sort((a, b) => b.date.localeCompare(a.date));
    const min = await scoutingMinimum();
    // The podcast posted for today and yesterday (the days that can be logged),
    // so the checklist can ask whether they watched it.
    await applyPodcastPlan();
    const podcastOn = {};
    for (const d of [today, addDays(today, -1)]) {
      const list = await loadPodcasts(d);
      if (list.length) podcastOn[d] = list.map((x) => ({ title: x.title, channel: x.channel }));
    }
    return {
      today,
      minimum: min,
      podcastOn,
      entries: entries.map((e) => ({ ...publicScouting(e), metMinimum: metMinimum(e, min) })),
      ...scoutingSummary(entries, today, min),
    };
  }

  // The admin's comment on a member's goals for a month, with who wrote it and when.
  async function goalComment(userId, month) {
    const [text, rawMeta] = await Promise.all([store.getSetting(`goal_comment:${userId}:${month}`), store.getSetting(`goal_comment_meta:${userId}:${month}`)]);
    if (!text) return null;
    let meta = {};
    try {
      meta = JSON.parse(rawMeta || '{}');
    } catch {}
    return { month, text, at: meta.at || null, by: meta.by || '' };
  }

  async function goalsFor(userId, month) {
    const [goals, c] = await Promise.all([store.listGoals({ userId, month }), goalComment(userId, month)]);
    return {
      month,
      goals: goals.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).map(publicGoal),
      comment: c?.text || '',
      commentAt: c?.at || null,
      commentBy: c?.by || '',
    };
  }

  // --- middleware -------------------------------------------------------

  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Mutating API calls must carry a custom header. Browsers will not send it
  // cross-site without a CORS preflight, which we never approve (CSRF guard).
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && req.get('X-Requested-With') !== 'prime-money') {
      return res.status(403).json({ error: 'Missing request header.' });
    }
    next();
  });

  app.use('/api', async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = auth.readSession(sessionSecret, auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);
    if (session) {
      const user = await store.getUser(session.userId);
      if (user && user.status === 'active' && (user.sessionVersion ?? 0) === session.sessionVersion) req.user = user;
    }
    next();
  });

  const requireUser = (req, res, next) =>
    req.user ? next() : res.status(401).json({ error: 'Please log in.' });
  const requireAdmin = (req, res, next) =>
    req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Admins only.' });

  const monthParam = (req, res) => {
    const month = parseMonth(req.query.month);
    if (!month) res.status(400).json({ error: 'Month must look like YYYY-MM.' });
    return month;
  };

  // --- public / auth ----------------------------------------------------

  app.get('/api/state', async (req, res) => {
    const [hasAdmin, teamName, rate, rawAllocation, pending] = await Promise.all([
      adminExists(),
      store.getSetting('team_name'),
      ngnRate(),
      store.getSetting('allocation'),
      req.user?.role === 'admin' ? store.listRequests({ status: 'pending' }) : null,
    ]);
    res.json({
      allocation: parseAllocation(rawAllocation),
      pots: POTS,
      // Members see team-wide announcements plus the ones sent to them; the
      // admin sees everything (the dashboard only shows theirs).
      announcements: req.user
        ? (await store.listAnnouncements())
            .filter((a) => req.user.role === 'admin' || !a.to || a.to === req.user.id)
            .sort(byNewest)
            .slice(0, req.user.role === 'admin' ? 30 : 10)
        : [],
      scoutingMinimum: req.user ? await scoutingMinimum() : undefined,
      pushKey: req.user ? pusher.publicKey : undefined,
      goalComment:
        req.user && req.user.role !== 'admin'
          ? (await goalComment(req.user.id, dayIn().slice(0, 7))) || (await goalComment(req.user.id, shiftMonth(dayIn().slice(0, 7), -1)))
          : undefined,
      pendingRequests: pending ? pending.length : undefined,
      ...(req.user?.role === 'admin'
        ? {
            notifyEmail: (await store.getSetting('notify_email')) || '',
            emailEnabled: notifier.enabled,
            memberEmailsEnabled: notifier.enabled && Boolean(notifier.canEmailAnyone),
          }
        : {}),
      setupNeeded: !hasAdmin,
      teamName: teamName || 'Prime Team',
      baseCurrency: 'USD',
      rates: { NGN: rate },
      user: req.user ? publicUser(req.user) : null,
      // Everyone's profile pictures, by member id, so they show across the app.
      polls: req.user
        ? await Promise.all(
            polls.map(async (p) => ({
              id: p.id,
              title: p.title,
              decision: (await store.getSetting(`poll_decision:${p.id}`)) || null,
              voted: Boolean(await store.getSetting(`poll_vote:${p.id}:${req.user.id}`)),
              lastDay: p.days[p.days.length - 1],
            })),
          ).then((list) => list.filter((p) => p.lastDay >= dayIn()))
        : undefined,
      avatars: req.user ? Object.fromEntries((await store.listSettings('avatar:')).map((r) => [r.key.slice('avatar:'.length), r.value])) : undefined,
      categories: { income: INCOME_CATEGORIES, expense: EXPENSE_CATEGORIES },
    });
  });

  app.post('/api/setup', async (req, res) => {
    if (await adminExists()) return res.status(409).json({ error: 'Setup is already done.' });
    const { teamName, displayName, username, password } = req.body ?? {};
    const err = auth.validateUsername(username) || auth.validatePassword(password);
    if (err) return res.status(400).json({ error: err });
    if (typeof displayName !== 'string' || !displayName.trim()) {
      return res.status(400).json({ error: 'Your name is required.' });
    }

    await store.setSetting('team_name', (String(teamName ?? '').trim() || 'Prime Team').slice(0, 60));
    const admin = await store.createUser({
      displayName: displayName.trim().slice(0, 60),
      username: username.toLowerCase(),
      passwordHash: auth.hashPassword(password),
      role: 'admin',
      status: 'active',
      sessionVersion: 0,
      joinedAt: new Date().toISOString(),
    });
    await startSession(res, admin);
    res.status(201).json({ ok: true });
  });

  app.post('/api/login', async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    const user = auth.validateUsername(username) ? null : await store.findUserByUsername(username);
    if (user?.lockedUntil && Date.parse(user.lockedUntil) > Date.now()) {
      return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    }
    if (!user || !auth.verifyPassword(password, user.passwordHash)) {
      if (user) {
        const failed = (user.failedLogins ?? 0) + 1;
        await store.updateUser(user.id, failed >= LOGIN_MAX_FAILURES
          ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOGIN_LOCK_MS).toISOString() }
          : { failedLogins: failed });
      }
      return res.status(401).json({ error: 'Wrong username or password.' });
    }
    if (user.status !== 'active') return res.status(403).json({ error: 'This account has been deactivated.' });
    if (user.failedLogins || user.lockedUntil) await store.updateUser(user.id, { failedLogins: 0, lockedUntil: null });
    await startSession(res, user);
    res.json({ user: publicUser(user) });
  });

  app.post('/api/logout', (req, res) => {
    res.setHeader('Set-Cookie', auth.sessionCookie('', { secure: secureCookies, maxAgeMs: 0 }));
    res.json({ ok: true });
  });

  const INVALID_INVITE = { error: 'This invite link is invalid or was already used.' };
  const inviteUser = async (token) => {
    if (!/^[\w-]{20,}$/.test(token)) return null;
    const user = await store.findUserByInvite(token);
    return user && user.status === 'invited' ? user : null;
  };

  app.get('/api/invite/:token', async (req, res) => {
    const user = await inviteUser(req.params.token);
    if (!user) return res.status(404).json(INVALID_INVITE);
    res.json({ displayName: user.displayName, teamName: (await store.getSetting('team_name')) || 'Prime Team' });
  });

  app.post('/api/invite/:token', async (req, res) => {
    const user = await inviteUser(req.params.token);
    if (!user) return res.status(404).json(INVALID_INVITE);
    const { username, password } = req.body ?? {};
    const err = auth.validateUsername(username) || auth.validatePassword(password);
    if (err) return res.status(400).json({ error: err });
    const taken = await store.findUserByUsername(username);
    if (taken && taken.id !== user.id) return res.status(409).json({ error: 'That username is taken.' });
    const emailCheck = cleanEmail(req.body?.email);
    if (emailCheck.error) return res.status(400).json({ error: emailCheck.error });

    const patch = {
      ...(emailCheck.email ? { email: emailCheck.email } : {}),
      username: username.toLowerCase(),
      passwordHash: auth.hashPassword(password),
      inviteToken: null,
      status: 'active',
      joinedAt: user.joinedAt ?? new Date().toISOString(),
    };
    await store.updateUser(user.id, patch);
    await startSession(res, { ...user, ...patch });
    res.status(201).json({ ok: true });
  });

  // --- personal dashboard -----------------------------------------------

  app.get('/api/me/dashboard', requireUser, async (req, res) => {
    const month = monthParam(req, res);
    if (month) res.json(await dashboardFor(store, req.user.id, month));
  });

  // Income and spending are recorded by the admin (for themselves or for a
  // member). Members only see them; they ask for money with fund requests.
  async function recordTransaction(member, body, res) {
    const { type, amount, currency = 'USD', category, note = '', date, pot = 'personal' } = body ?? {};
    if (type !== 'income' && type !== 'expense') return void res.status(400).json({ error: 'Type must be income or expense.' });
    if (type === 'expense' && !POTS.includes(pot)) return void res.status(400).json({ error: 'Pick which pot this came from.' });
    if (!CURRENCIES.includes(currency)) return void res.status(400).json({ error: 'Currency must be USD or NGN.' });
    const origCents = Math.round(Number(amount) * 100);
    if (!Number.isFinite(origCents) || origCents <= 0 || origCents > 1e14) {
      return void res.status(400).json({ error: 'Enter an amount greater than zero.' });
    }
    const allowed = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    if (!allowed.includes(category)) return void res.status(400).json({ error: 'Pick a category.' });
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
      return void res.status(400).json({ error: 'Pick a valid date.' });
    }
    if (typeof note !== 'string' || note.length > 200) return void res.status(400).json({ error: 'Note is too long.' });

    let usdCents = origCents;
    if (currency === 'NGN') {
      const { rate } = await ngnRate();
      if (!rate) return void res.status(503).json({ error: 'No USD/NGN exchange rate is available yet. Set one on the Team page.' });
      usdCents = Math.max(1, Math.round(origCents / rate));
    }

    const tx = await store.createTransaction({
      userId: member.id,
      memberName: member.displayName,
      type,
      amountCents: usdCents,
      origCurrency: currency,
      origAmountCents: origCents,
      category,
      note: note.trim(),
      date,
      pot: type === 'expense' ? pot : null,
    });
    return tx;
  }

  async function removeTransaction(member, txId, res) {
    const tx = await store.getTransaction(txId);
    if (!tx || tx.userId !== member.id) return res.status(404).json({ error: 'Transaction not found.' });
    if (tx.category === FUND_REQUEST_CATEGORY) {
      return res.status(400).json({ error: 'Approved fund requests cannot be deleted.' });
    }
    await store.deleteTransaction(tx.id);
    return res.json({ ok: true });
  }

  const ADMIN_RECORDS_MONEY = 'Your team lead records income and spending. Use Request funds when you need money.';

  app.post('/api/me/transactions', requireUser, async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: ADMIN_RECORDS_MONEY });
    const tx = await recordTransaction(req.user, req.body, res);
    if (tx?.id) res.status(201).json({ id: tx.id });
  });

  app.delete('/api/me/transactions/:id', requireUser, async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: ADMIN_RECORDS_MONEY });
    await removeTransaction(req.user, req.params.id, res);
  });

  app.put('/api/me/email', requireUser, async (req, res) => {
    const { email, error } = cleanEmail(req.body?.email);
    if (error) return res.status(400).json({ error });
    await store.updateUser(req.user.id, { email });
    res.json({ email });
  });

  app.post('/api/me/password', requireUser, async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (!auth.verifyPassword(String(currentPassword ?? ''), req.user.passwordHash)) {
      return res.status(401).json({ error: 'Current password is wrong.' });
    }
    const err = auth.validatePassword(newPassword);
    if (err) return res.status(400).json({ error: err });
    // New session version logs out every other device.
    const patch = { passwordHash: auth.hashPassword(newPassword), sessionVersion: (req.user.sessionVersion ?? 0) + 1 };
    await store.updateUser(req.user.id, patch);
    await startSession(res, { ...req.user, ...patch });
    res.json({ ok: true });
  });

  // --- scouting (daily log) ---------------------------------------------

  app.get('/api/me/scouting', requireUser, async (req, res) => {
    res.json(await scoutingFor(req.user.id));
  });

  const count = (v) => {
    const n = Number(v === '' || v === undefined || v === null ? 0 : v);
    return Number.isInteger(n) && n >= 0 && n <= 100000 ? n : null;
  };

  // Gives the member's browser permission to upload one screenshot straight to storage.
  app.post('/api/me/scouting/upload', requireUser, async (req, res) => {
    if (!blob.enabled) return res.status(503).json({ error: 'File storage is not set up yet.' });
    try {
      const result = await blob.handleUpload({
        body: req.body,
        request: req,
        onBeforeGenerateToken: async (pathname) => {
          if (!String(pathname).startsWith('scouting/')) throw new Error('Only screenshots can be uploaded here.');
          return { allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp'], maximumSizeInBytes: 8 * 1024 * 1024, addRandomSuffix: true };
        },
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message || 'Upload could not start.' });
    }
  });

  app.put('/api/me/scouting/:date', requireUser, async (req, res) => {
    const date = req.params.date;
    const today = dayIn();
    if (date !== today && date !== addDays(today, -1)) {
      return res.status(400).json({ error: 'You can only log today or fix yesterday.' });
    }
    const dms = count(req.body?.dms);
    const posts = count(req.body?.posts);
    const engagements = count(req.body?.engagements);
    const responses = count(req.body?.responses);
    if (dms === null || posts === null || engagements === null || responses === null) {
      return res.status(400).json({ error: 'DMs, posts, engagements and responses must be whole numbers.' });
    }
    const optimised = req.body?.optimised === true;
    const orders = String(req.body?.orders ?? '').trim();
    if (orders.length > 300) return res.status(400).json({ error: 'Keep the orders note under 300 characters.' });
    const raw = Array.isArray(req.body?.podcasts) ? req.body.podcasts : [];
    if (raw.length > 10) return res.status(400).json({ error: 'Up to 10 podcasts per day.' });
    const podcasts = [];
    for (const p of raw) {
      const title = String(p?.title ?? '').trim();
      const speaker = String(p?.speaker ?? '').trim();
      const lesson = String(p?.lesson ?? '').trim();
      if (!title && !speaker && !lesson) continue; // empty row
      if (!title || title.length > 150) return res.status(400).json({ error: 'Each podcast needs a name (up to 150 characters).' });
      if (speaker.length > 100) return res.status(400).json({ error: 'Speaker name is too long.' });
      if (!lesson || lesson.length > 1500) return res.status(400).json({ error: `Write what you learnt from "${title}".` });
      podcasts.push({ title, speaker, lesson });
    }
    // Screenshots of the messages sent (uploaded pictures).
    const shots = Array.isArray(req.body?.screenshots) ? req.body.screenshots.map(String) : [];
    if (shots.length > 10) return res.status(400).json({ error: 'Up to 10 screenshots per day.' });
    if (shots.some((u) => !isBlobUrl(u) || !new URL(u).pathname.startsWith('/scouting/'))) return res.status(400).json({ error: 'Upload the screenshots again.' });
    // Only needed as proof when they say they sent scouting messages.
    if (blob.enabled && dms > 0 && !shots.length) return res.status(400).json({ error: `You sent ${dms} scouting message${dms === 1 ? '' : 's'} — attach at least one screenshot of them (or set messages to 0).` });
    // Upwork and Fiverr activity.
    const upworkProposals = count(req.body?.upworkProposals ?? 0);
    const fiverrOffers = count(req.body?.fiverrOffers ?? 0);
    if (upworkProposals === null || fiverrOffers === null) return res.status(400).json({ error: 'Upwork proposals and Fiverr offers must be whole numbers.' });
    const upworkNotes = String(req.body?.upworkNotes ?? '').trim();
    const fiverrNotes = String(req.body?.fiverrNotes ?? '').trim();
    if (upworkNotes.length > 300 || fiverrNotes.length > 300) return res.status(400).json({ error: 'Keep the Upwork and Fiverr notes under 300 characters.' });
    // Did they watch the day's podcast? Asked whenever one was posted for that day.
    const dayPodcasts = await loadPodcasts(date);
    const watchedPodcast = req.body?.watchedPodcast === 'yes' || req.body?.watchedPodcast === 'no' ? req.body.watchedPodcast : null;
    if (dayPodcasts.length && !watchedPodcast) return res.status(400).json({ error: "Say whether you watched the day's podcast." });
    const podcastLesson = watchedPodcast === 'yes' ? String(req.body?.podcastLesson ?? '').trim() : '';
    if (podcastLesson.length > 1000) return res.status(400).json({ error: 'Keep what you learned under 1000 characters.' });

    const [before] = await store.listScouting({ userId: req.user.id, from: date, to: date });
    await store.saveScouting({
      userId: req.user.id, memberName: req.user.displayName, date, dms, posts, engagements, responses, optimised, orders, podcasts,
      screenshots: shots, upworkProposals, upworkNotes, fiverrOffers, fiverrNotes, watchedPodcast, podcastLesson,
    });
    // Old screenshots that were taken off the day are deleted from storage.
    for (const old of before?.screenshots || []) {
      if (!shots.includes(old) && isBlobUrl(old) && blob.enabled) await blob.del(old).catch(() => {});
    }
    const result = await scoutingFor(req.user.id);
    if (req.user.role !== 'admin') await checkIncentives(req.user.id);

    // Tell the admin straight away. Sent before replying: on Vercel, work after
    // the response can be cut off.
    if (req.user.role !== 'admin') {
      const first = req.user.displayName.split(' ')[0];
      const met = metMinimum({ dms, posts, engagements }, result.minimum);
      const verb = date !== today ? "fixed yesterday's daily metrics" : before ? 'updated their daily metrics' : 'logged their daily metrics';
      const parts = [`${dms} messages`, `${engagements} comments`, `${posts} posts`, `${responses} responses`];
      if (podcasts.length) parts.push(`${podcasts.length} podcast${podcasts.length > 1 ? 's' : ''}`);
      if (upworkProposals) parts.push(`Upwork ${upworkProposals}`);
      if (fiverrOffers) parts.push(`Fiverr ${fiverrOffers}`);
      if (watchedPodcast) parts.push(watchedPodcast === 'yes' ? 'watched the podcast 🎧' : "didn't watch the podcast");
      if (shots.length) parts.push(`${shots.length} screenshot${shots.length > 1 ? 's' : ''}`);
      if (optimised) parts.push('optimised ✓');
      if (orders) parts.push(`orders: ${orders.slice(0, 40)}`);
      await pushTo(await adminIds(), {
        title: `${met ? '✅' : '📝'} ${first} ${verb}`,
        body: `${parts.join(' · ')}${met ? ' — minimum met' : ' — below the minimum'}`,
        url: `/#/scouting/${req.user.id}`,
        tag: `scouting-${req.user.id}-${date}`,
      });
    }
    res.json(result);
  });

  // --- phone notifications ----------------------------------------------

  app.post('/api/me/devices', requireUser, async (req, res) => {
    if (!pusher.enabled) return res.status(503).json({ error: 'Phone notifications are not set up yet.' });
    const sub = req.body?.subscription;
    const endpoint = sub?.endpoint;
    const keys = { p256dh: sub?.keys?.p256dh, auth: sub?.keys?.auth };
    if (typeof endpoint !== 'string' || endpoint.length > 1500 || !isPushEndpoint(endpoint)) {
      return res.status(400).json({ error: "This browser's notification address isn't supported." });
    }
    if (![keys.p256dh, keys.auth].every((k) => typeof k === 'string' && /^[A-Za-z0-9_-]{8,200}={0,2}$/.test(k))) {
      return res.status(400).json({ error: 'Invalid notification keys.' });
    }
    const label = `${req.user.displayName} · ${String(req.body?.label ?? 'Device').slice(0, 60)}`;
    await store.saveDevice({ userId: req.user.id, endpoint, keys, label });
    res.status(201).json({ ok: true });
  });

  app.delete('/api/me/devices', requireUser, async (req, res) => {
    const endpoint = String(req.body?.endpoint ?? '');
    const mine = await store.listDevices({ userId: req.user.id });
    for (const d of mine.filter((x) => x.endpoint === endpoint)) await store.deleteDevice(d.id);
    res.json({ ok: true });
  });

  app.post('/api/me/devices/test', requireUser, async (req, res) => {
    const reached = await pushTo([req.user.id], { title: 'Notifications are on ✅', body: 'This is how Prime Money updates will appear.', url: '/#/' });
    if (!reached.size) return res.status(400).json({ error: 'No device of yours could be reached. Turn notifications on again.' });
    res.json({ ok: true });
  });

  // --- goals (monthly) ---------------------------------------------------

  const goalMonths = () => {
    const now = dayIn().slice(0, 7);
    const next = addDays(`${now}-28`, 7).slice(0, 7);
    return [now, next];
  };

  app.get('/api/me/goals', requireUser, async (req, res) => {
    const month = parseMonth(req.query.month ?? dayIn().slice(0, 7));
    if (!month) return res.status(400).json({ error: 'Month must look like YYYY-MM.' });
    const data = await goalsFor(req.user.id, month);
    const prev = shiftMonth(month, -1);
    const prevGoals = await store.listGoals({ userId: req.user.id, month: prev });
    const have = new Set(data.goals.map((g) => g.text.toLowerCase()));
    const carryOver = prevGoals.filter((g) => !g.done && !have.has(g.text.toLowerCase())).length;
    res.json({ ...data, canAdd: goalMonths().includes(month), carryOver });
  });

  app.post('/api/me/goals', requireUser, async (req, res) => {
    const { month } = req.body ?? {};
    if (!goalMonths().includes(month)) return res.status(400).json({ error: 'Goals can be added for this month or next month.' });
    const texts = (Array.isArray(req.body?.goals) ? req.body.goals : []).map((g) => String(g ?? '').trim()).filter(Boolean);
    if (!texts.length) return res.status(400).json({ error: 'Write at least one goal.' });
    if (texts.length > 20) return res.status(400).json({ error: 'Up to 20 goals at a time.' });
    if (texts.some((t) => t.length > 200)) return res.status(400).json({ error: 'Keep each goal under 200 characters.' });
    const existing = await store.listGoals({ userId: req.user.id, month });
    if (existing.length + texts.length > 50) return res.status(400).json({ error: 'That is more than 50 goals for one month.' });

    const created = [];
    for (const t of texts) created.push(await store.createGoal({ userId: req.user.id, month, text: t }));

    if (req.user.role !== 'admin') {
      await pushTo(await adminIds(), {
        title: 'New goals 🎯',
        body: `${req.user.displayName} sent ${created.length} goal${created.length === 1 ? '' : 's'} for ${monthName(month)}.`,
        url: '/#/goals',
      });
      const to = await store.getSetting('notify_email');
      const teamName = (await store.getSetting('team_name')) || 'Prime Team';
      await sendQuietly('Goals sent', {
        to,
        ...goalsSentEmail({ member: req.user, goals: created, monthLabel: monthName(month), teamName, url: appUrl(req, '#/goals') }),
      });
    }
    res.status(201).json(await goalsFor(req.user.id, month));
  });

  // Copy last month's unfinished goals into this month.
  app.post('/api/me/goals/carry-over', requireUser, async (req, res) => {
    const { month } = req.body ?? {};
    if (!goalMonths().includes(month)) return res.status(400).json({ error: 'Goals can be added for this month or next month.' });
    const [prev, current] = await Promise.all([
      store.listGoals({ userId: req.user.id, month: shiftMonth(month, -1) }),
      store.listGoals({ userId: req.user.id, month }),
    ]);
    const have = new Set(current.map((g) => g.text.toLowerCase()));
    const toCopy = prev.filter((g) => !g.done && !have.has(g.text.toLowerCase()));
    for (const g of toCopy) await store.createGoal({ userId: req.user.id, month, text: g.text });
    res.json(await goalsFor(req.user.id, month));
  });

  // Members can tick goals off (or untick a mistake) but not edit or delete them.
  app.patch('/api/me/goals/:id', requireUser, async (req, res) => {
    if (typeof req.body?.done !== 'boolean') return res.status(400).json({ error: 'Nothing to update.' });
    const goal = await store.getGoal(req.params.id);
    if (!goal || goal.userId !== req.user.id) return res.status(404).json({ error: 'Goal not found.' });
    await store.setGoalDone(goal.id, req.body.done);
    if (req.body.done && req.user.role !== 'admin') await checkIncentives(req.user.id);
    res.json({ ok: true });
  });

  // --- fund requests (member side) -------------------------------------

  app.get('/api/me/requests', requireUser, async (req, res) => {
    const requests = await store.listRequests({ userId: req.user.id });
    res.json(requests.sort(byNewest).map((r) => publicRequest(r)));
  });

  app.post('/api/me/requests', requireUser, async (req, res) => {
    const { pot, items, currency = 'USD', reason = '', bankName, accountNumber, accountName } = req.body ?? {};
    if (!POTS.includes(pot)) return res.status(400).json({ error: 'Pick which pot the money should come from.' });
    if (!CURRENCIES.includes(currency)) return res.status(400).json({ error: 'Currency must be USD or NGN.' });
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Add at least one item.' });
    if (items.length > 20) return res.status(400).json({ error: 'A request can have at most 20 items.' });
    const cleanItems = [];
    for (const item of items) {
      const name = typeof item?.name === 'string' ? item.name.trim() : '';
      const price = Math.round(Number(item?.price) * 100);
      if (!name || name.length > 80) return res.status(400).json({ error: 'Each item needs a name (up to 80 characters).' });
      if (!Number.isFinite(price) || price <= 0 || price > 1e14) {
        return res.status(400).json({ error: `Enter a price for "${name}".` });
      }
      cleanItems.push({ name, price });
    }
    const clean = (v) => (typeof v === 'string' ? v.trim() : '');
    const bank = clean(bankName);
    const number = clean(accountNumber).replace(/\s+/g, '');
    const holder = clean(accountName);
    if (bank.length < 2 || bank.length > 60) return res.status(400).json({ error: 'Enter the bank name.' });
    if (!/^[A-Za-z0-9]{6,34}$/.test(number)) return res.status(400).json({ error: 'Enter a valid account number.' });
    if (holder.length < 2 || holder.length > 80) return res.status(400).json({ error: 'Enter the name on the account.' });
    if (typeof reason !== 'string' || reason.length > 300) return res.status(400).json({ error: 'Reason is too long.' });

    const origCents = cleanItems.reduce((s, i) => s + i.price, 0);
    let usdCents = origCents;
    if (currency === 'NGN') {
      const { rate } = await ngnRate();
      if (!rate) return res.status(503).json({ error: 'No USD/NGN exchange rate is available yet. Ask your admin to set one.' });
      usdCents = Math.max(1, Math.round(origCents / rate));
    }

    const title = cleanItems.length === 1 ? cleanItems[0].name : `${cleanItems[0].name} + ${cleanItems.length - 1} more`;
    const request = await store.createRequest({
      userId: req.user.id,
      title,
      pot,
      amountCents: usdCents,
      origCurrency: currency,
      origAmountCents: origCents,
      items: cleanItems,
      reason: reason.trim(),
      bankName: bank,
      accountNumber: number,
      accountName: holder,
    });

    if (req.user.role !== 'admin') {
      await pushTo(await adminIds(), {
        title: 'New fund request 💰',
        body: `${req.user.displayName} asked for ${formatMoney(usdCents, 'USD')} from ${POT_LABELS[pot]}${title ? `: ${title}` : ''}.`,
        url: '/#/requests',
        tag: `request-${request.id}`,
      });
    }
    // Email the admin. A failed email never fails the request itself.
    const notifyEmail = req.user.role === 'admin' ? null : await store.getSetting('notify_email');
    if (notifyEmail && notifier.enabled) {
      try {
        const teamName = (await store.getSetting('team_name')) || 'Prime Team';
        const reviewUrl = `${req.protocol}://${req.get('host')}/#/requests`;
        await notifier.send({ to: notifyEmail, ...fundRequestEmail({ request, member: req.user, teamName, reviewUrl }) });
      } catch (err) {
        console.error('Fund request email failed:', err.message);
      }
    }
    res.status(201).json(publicRequest(request));
  });

  // Receipt viewing: the member who made the request, or the admin.
  app.get('/api/requests/:id/receipt', requireUser, async (req, res) => {
    const request = await store.getRequest(req.params.id);
    if (!request || (request.userId !== req.user.id && req.user.role !== 'admin')) {
      return res.status(404).json({ error: 'Receipt not found.' });
    }
    const receipt = await store.getReceipt(request.id);
    if (!receipt) return res.status(404).json({ error: 'No receipt attached yet.' });
    res.setHeader('Cache-Control', 'private, no-store');
    if (receipt.url) return res.redirect(302, receipt.url);
    res.setHeader('Content-Type', receipt.contentType);
    res.setHeader('Content-Disposition', `inline; filename="${receipt.filename}"`);
    res.send(receipt.data);
  });

  // A member can withdraw a request while it is still pending.
  app.delete('/api/me/requests/:id', requireUser, async (req, res) => {
    const request = await store.getRequest(req.params.id);
    if (!request || request.userId !== req.user.id) return res.status(404).json({ error: 'Request not found.' });
    if (request.status !== 'pending') return res.status(400).json({ error: 'Only pending requests can be cancelled.' });
    await store.deleteRequest(request.id);
    res.json({ ok: true });
  });

  // --- admin: central view ----------------------------------------------

  app.get('/api/admin/overview', requireUser, requireAdmin, async (req, res) => {
    const month = monthParam(req, res);
    if (!month) return;
    const [users, txs, devices] = await Promise.all([store.listUsers(), store.listTransactions(), store.listDevices().catch(() => [])]);
    const withPhones = new Set(devices.map((d) => d.userId));
    const byUser = new Map(users.map((u) => [u.id, []]));
    for (const t of txs) byUser.get(t.userId)?.push(t);

    const team = { income: 0, expense: 0, balance: 0 };
    const members = users
      .sort((a, b) => (a.role === 'admin' ? -1 : 0) - (b.role === 'admin' ? -1 : 0) || a.displayName.localeCompare(b.displayName))
      .map((u) => {
        const s = summarize(byUser.get(u.id), month);
        team.income += s.income;
        team.expense += s.expense;
        team.balance += s.balance;
        const lastActivityAt = byUser.get(u.id).reduce((max, t) => (t.createdAt > max ? t.createdAt : max), null);
        return {
          id: u.id,
          displayName: u.displayName,
          username: u.username,
          role: u.role,
          status: u.status,
          inviteToken: u.status === 'invited' ? u.inviteToken : null,
          income: s.income,
          expense: s.expense,
          net: s.net,
          balance: s.balance,
          lastLoginAt: u.lastLoginAt,
          lastActivityAt,
          notifications: withPhones.has(u.id),
        };
      });
    res.json({ month, team: { ...team, net: team.income - team.expense }, members });
  });

  app.post('/api/admin/members', requireUser, requireAdmin, async (req, res) => {
    const displayName = req.body?.displayName;
    if (typeof displayName !== 'string' || !displayName.trim()) {
      return res.status(400).json({ error: "Enter the member's name." });
    }
    const token = auth.randomToken();
    const user = await store.createUser({
      displayName: displayName.trim().slice(0, 60),
      role: 'member',
      status: 'invited',
      inviteToken: token,
      sessionVersion: 0,
    });
    res.status(201).json({ id: user.id, inviteToken: token });
  });

  // --- admin: scouting & goals -------------------------------------------

  app.get('/api/admin/scouting', requireUser, requireAdmin, async (req, res) => {
    const today = dayIn();
    const [users, entries, min] = await Promise.all([
      store.listUsers(),
      store.listScouting({ from: addDays(today, -62) }),
      scoutingMinimum(),
    ]);
    const members = users
      .filter((u) => u.status === 'active' && (u.role !== 'admin' || entries.some((e) => e.userId === u.id)))
      .map((u) => {
        const mine = entries.filter((e) => e.userId === u.id);
        const todayEntry = mine.find((e) => e.date === today);
        return {
          id: u.id,
          displayName: u.displayName,
          username: u.username,
          role: u.role,
          today: todayEntry ? { ...publicScouting(todayEntry), metMinimum: metMinimum(todayEntry, min) } : null,
          ...scoutingSummary(mine, today, min),
        };
      })
      .sort((a, b) => b.week.dms - a.week.dms || a.displayName.localeCompare(b.displayName));
    res.json({ today, minimum: min, members });
  });

  app.put('/api/admin/scouting-minimum', requireUser, requireAdmin, async (req, res) => {
    const dms = count(req.body?.dms);
    const posts = count(req.body?.posts);
    const engagements = count(req.body?.engagements);
    if (dms === null || posts === null || engagements === null) {
      return res.status(400).json({ error: 'Minimums must be whole numbers.' });
    }
    await store.setSetting('scout_min_dms', String(dms));
    await store.setSetting('scout_min_posts', String(posts));
    await store.setSetting('scout_min_engagements', String(engagements));
    res.json({ dms, posts, engagements });
  });

  app.get('/api/admin/members/:id/scouting', requireUser, requireAdmin, async (req, res) => {
    const member = await store.getUser(req.params.id);
    if (!member) return res.status(404).json({ error: 'Member not found.' });
    res.json({ member: publicUser(member), ...(await scoutingFor(member.id)) });
  });

  app.get('/api/admin/goals', requireUser, requireAdmin, async (req, res) => {
    const month = parseMonth(req.query.month ?? dayIn().slice(0, 7));
    if (!month) return res.status(400).json({ error: 'Month must look like YYYY-MM.' });
    const [users, goals] = await Promise.all([store.listUsers(), store.listGoals({ month })]);
    const members = await Promise.all(
      users
        .filter((u) => (u.status === 'active' && u.role !== 'admin') || goals.some((g) => g.userId === u.id))
        .map(async (u) => ({
          id: u.id,
          displayName: u.displayName,
          username: u.username,
          role: u.role,
          goals: goals
            .filter((g) => g.userId === u.id)
            .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
            .map(publicGoal),
          comment: (await store.getSetting(`goal_comment:${u.id}:${month}`)) || '',
        })),
    );
    res.json({ month, members: members.sort((a, b) => b.goals.length - a.goals.length || a.displayName.localeCompare(b.displayName)) });
  });

  app.put('/api/admin/goals/comment', requireUser, requireAdmin, async (req, res) => {
    const { userId, month } = req.body ?? {};
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';
    if (!parseMonth(month)) return res.status(400).json({ error: 'Month must look like YYYY-MM.' });
    if (comment.length > 1000) return res.status(400).json({ error: 'Keep the comment under 1000 characters.' });
    const member = await store.getUser(String(userId ?? ''));
    if (!member) return res.status(404).json({ error: 'Member not found.' });
    const key = `goal_comment:${member.id}:${month}`;
    const metaKey = `goal_comment_meta:${member.id}:${month}`;
    const by = req.user.displayName.split(' ')[0];
    if (comment) {
      await store.setSetting(key, comment);
      await store.setSetting(metaKey, JSON.stringify({ at: new Date().toISOString(), by }));
    } else {
      await store.deleteSetting(key);
      await store.deleteSetting(metaKey);
    }
    if (comment) {
      await pushTo([member.id], { title: `💬 ${by} commented on your ${monthName(month)} goals`, body: comment.slice(0, 180), url: '/#/goals', tag: `goal-comment-${month}` });
    }
    if (comment && member.email) {
      const teamName = (await store.getSetting('team_name')) || 'Prime Team';
      await sendQuietly('Goal comment', {
        to: member.email,
        ...goalCommentEmail({ member, comment, monthLabel: monthName(month), teamName, url: appUrl(req, '#/goals') }),
      });
    }
    res.json({ comment });
  });

  // Daily reminder (run by Vercel Cron in the evening): email members who
  // have not logged today's scouting.
  app.get('/api/cron/scouting-reminder', async (req, res) => {
    if (!cronSecret) return res.status(503).json({ error: 'CRON_SECRET is not set.' });
    if (req.get('authorization') !== `Bearer ${cronSecret}`) return res.status(401).json({ error: 'Unauthorised.' });
    const today = dayIn();
    const [users, entries, teamName, min] = await Promise.all([
      store.listUsers(),
      store.listScouting({ from: today, to: today }),
      store.getSetting('team_name'),
      scoutingMinimum(),
    ]);
    const logged = new Set(entries.map((e) => e.userId));
    const due = users.filter((u) => u.role === 'member' && u.status === 'active' && !logged.has(u.id));
    const reached = await pushTo(
      due.map((u) => u.id),
      { title: "Log today's daily metrics 📝", body: `You haven't logged today yet. Minimum: ${min.dms} messages, ${min.posts} posts, ${min.engagements} comments.`, url: '/#/scouting', tag: 'scouting-reminder' },
    );
    let emailed = 0;
    for (const member of due.filter((u) => u.email && notifier.enabled)) {
      try {
        await notifier.send({ to: member.email, ...scoutingReminderEmail({ member, minimum: min, teamName: teamName || 'Prime Team', url: appUrl(req, '#/scouting') }) });
        reached.add(member.id);
        emailed++;
      } catch (err) {
        console.error('Scouting reminder failed:', err.message);
      }
    }
    res.json({ date: today, reminded: reached.size, emailed, alreadyLogged: logged.size });
  });

  // --- incentives ----------------------------------------------------------
  // Definitions live in the "incentives" setting (a JSON list); each member's
  // wins are a setting "incentive_win:<incentive id>:<member id>": { at, paid }
  // for one-off incentives, or { awards: [...], paidQty } for ones won again
  // and again (every time / every week).

  const isRepeat = (inc) => Boolean(inc.repeat) && inc.repeat !== 'once';
  // Summary of a member's wins on a repeating incentive.
  function repeatInfo(inc, w, today) {
    const awards = w?.awards || [];
    const count = awards.reduce((s, a) => s + (a.qty || 1), 0);
    const paidQty = Math.min(w?.paidQty || 0, count);
    return {
      count,
      paidQty,
      unpaid: count - paidQty,
      earned: inc.amount != null ? count * inc.amount : null,
      thisWeek: inc.repeat === 'weekly' ? awards.some((a) => a.week === weekStart(today)) : undefined,
      awards: awards.slice(-10).reverse(),
      lastAt: awards.length ? awards[awards.length - 1].at : null,
    };
  }

  const winKey = (incId, userId) => `incentive_win:${incId}:${userId}`;
  async function loadIncentives() {
    try {
      return JSON.parse((await store.getSetting('incentives')) || '[]');
    } catch {
      return [];
    }
  }
  const saveIncentives = (list) => store.setSetting('incentives', JSON.stringify(list));
  async function loadWins() {
    const wins = new Map(); // "<incId>:<userId>" -> { at, paid }
    for (const { key, value } of await store.listSettings('incentive_win:')) {
      try {
        wins.set(key.slice('incentive_win:'.length), JSON.parse(value));
      } catch {}
    }
    return wins;
  }
  const SCOUT_METRICS = new Set(['scout_days', 'scout_streak', 'messages', 'comments', 'posts', 'responses', 'podcasts']);

  async function announceWin(inc, member) {
    const first = member.displayName.split(' ')[0];
    await pushTo([member.id], { title: `🏆 You unlocked: ${inc.title}`, body: `Reward: ${inc.reward}`, url: '/#/incentives', tag: `incentive-${inc.id}` });
    await pushTo(await adminIds(), { title: `🏆 ${first} unlocked ${inc.title}`, body: `Reward: ${inc.reward}`, url: '/#/incentives', tag: `incentive-${inc.id}-${member.id}` });
  }

  // Everyone's progress on every incentive. New automatic wins are recorded and
  // announced here, so it runs after members log things and when the page opens.
  async function evaluateIncentives({ onlyUserId } = {}) {
    const today = dayIn();
    const [incentives, users, wins, min] = await Promise.all([loadIncentives(), store.listUsers(), loadWins(), scoutingMinimum()]);
    const members = users
      .filter((u) => u.role !== 'admin' && u.status === 'active' && (!onlyUserId || u.id === onlyUserId))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    const progress = new Map(); // "<incId>:<userId>" -> number
    // Only one-off incentives with a target are tracked automatically.
    const tracked = incentives.filter((i) => !isRepeat(i) && i.metric !== 'manual' && i.end);
    if (tracked.length && members.length) {
      const metrics = new Set(tracked.map((i) => i.metric));
      const from = tracked.reduce((m, i) => (i.start < m ? i.start : m), tracked[0].start);
      const to = tracked.reduce((m, i) => (i.end > m ? i.end : m), tracked[0].end);
      const [scouting, goals, txs] = await Promise.all([
        [...metrics].some((m) => SCOUT_METRICS.has(m)) ? store.listScouting({ userId: onlyUserId, from, to }) : [],
        metrics.has('goals_done') ? store.listGoals({ userId: onlyUserId }) : [],
        metrics.has('income') ? store.listTransactions({ userId: onlyUserId }) : [],
      ]);
      const met = (e) => metMinimum(e, min);
      for (const m of members) {
        const data = {
          scouting: scouting.filter((e) => e.userId === m.id),
          goals: goals.filter((g) => g.userId === m.id),
          transactions: txs.filter((t) => t.userId === m.id),
        };
        for (const inc of tracked) {
          const value = progressOf(inc, data, met);
          progress.set(`${inc.id}:${m.id}`, value);
          const k = `${inc.id}:${m.id}`;
          if (inc.metric !== 'manual' && !wins.has(k) && value >= inc.target && today >= inc.start) {
            const win = { at: new Date().toISOString(), paid: false };
            wins.set(k, win);
            await store.setSetting(winKey(inc.id, m.id), JSON.stringify(win));
            await announceWin(inc, m);
          }
        }
      }
    }
    return { today, incentives, members, users, wins, progress };
  }
  // Quietly check one member after they log something; never fails the caller.
  const checkIncentives = (userId) => evaluateIncentives({ onlyUserId: userId }).catch((err) => console.error('Incentive check failed:', err.message));

  const daysLeft = (inc, today) => (inc.end ? Math.round((Date.parse(inc.end) - Date.parse(today)) / 86400000) : null);

  app.get('/api/incentives', requireUser, async (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const { today, incentives, members, users, wins, progress } = await evaluateIncentives({});
    const nameOf = (id) => users.find((u) => u.id === id)?.displayName || 'Someone';
    const list = incentives.map((inc) => {
      if (isRepeat(inc)) {
        const base = { ...inc, goal: inc.goal || inc.description || '', metricLabel: METRICS.manual.label, unit: '', money: false, daysLeft: daysLeft(inc, today), weekOf: weekStart(today) };
        const info = (id) => repeatInfo(inc, wins.get(`${inc.id}:${id}`), today);
        const leaders = users
          .filter((u) => u.role !== 'admin')
          .map((u) => ({ name: u.displayName, count: info(u.id).count }))
          .filter((x) => x.count > 0)
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
        if (isAdmin) {
          return { ...base, winners: leaders, members: members.map((m) => ({ id: m.id, name: m.displayName, status: statusOf(inc, { today }), ...info(m.id) })) };
        }
        return { ...base, winners: leaders, status: statusOf(inc, { today }), ...info(req.user.id) };
      }
      const winners = [...wins.entries()]
        .filter(([k]) => k.startsWith(`${inc.id}:`))
        .map(([k, w]) => ({ id: k.slice(inc.id.length + 1), name: nameOf(k.slice(inc.id.length + 1)), at: w.at, paid: Boolean(w.paid) }))
        .sort((a, b) => String(a.at).localeCompare(String(b.at)));
      const base = { ...inc, goal: inc.goal || inc.description || '', metricLabel: METRICS[inc.metric].label, unit: METRICS[inc.metric].unit, money: Boolean(METRICS[inc.metric].money), daysLeft: daysLeft(inc, today), winners: winners.map(({ name, at }) => ({ name, at })) };
      if (isAdmin) {
        return {
          ...base,
          members: members.map((m) => {
            const w = wins.get(`${inc.id}:${m.id}`);
            const value = progress.get(`${inc.id}:${m.id}`) ?? 0;
            return { id: m.id, name: m.displayName, progress: value, status: statusOf(inc, { won: Boolean(w), progress: value, today }), wonAt: w?.at || null, paid: Boolean(w?.paid) };
          }),
        };
      }
      const w = wins.get(`${inc.id}:${req.user.id}`);
      const value = progress.get(`${inc.id}:${req.user.id}`) ?? 0;
      return { ...base, progress: value, status: statusOf(inc, { won: Boolean(w), progress: value, today }), wonAt: w?.at || null, paid: Boolean(w?.paid) };
    });
    res.json({ today, metrics: Object.fromEntries(Object.entries(METRICS).map(([k, v]) => [k, v.label])), incentives: list });
  });

  app.post('/api/admin/incentives', requireUser, requireAdmin, async (req, res) => {
    const { incentive, error } = cleanIncentive(req.body, dayIn());
    if (error) return res.status(400).json({ error });
    const list = await loadIncentives();
    if (list.length >= 50) return res.status(400).json({ error: 'That is a lot of incentives — remove some old ones first.' });
    const created = { id: auth.randomToken().slice(0, 12), ...incentive, createdAt: new Date().toISOString() };
    await saveIncentives([...list, created]);
    const everyone = (await store.listUsers()).filter((u) => u.role !== 'admin' && u.status === 'active').map((u) => u.id);
    await pushTo(everyone, { title: `🎁 New incentive: ${created.title}`, body: `Reward: ${created.reward}`, url: '/#/incentives', tag: `incentive-new-${created.id}` });
    res.status(201).json(created);
  });

  app.put('/api/admin/incentives/:id', requireUser, requireAdmin, async (req, res) => {
    const list = await loadIncentives();
    const i = list.findIndex((x) => x.id === req.params.id);
    if (i < 0) return res.status(404).json({ error: 'Incentive not found.' });
    const { incentive, error } = cleanIncentive(req.body, list[i].start);
    if (error) return res.status(400).json({ error });
    list[i] = { ...list[i], ...incentive };
    await saveIncentives(list);
    res.json(list[i]);
  });

  app.delete('/api/admin/incentives/:id', requireUser, requireAdmin, async (req, res) => {
    const list = await loadIncentives();
    if (!list.some((x) => x.id === req.params.id)) return res.status(404).json({ error: 'Incentive not found.' });
    await saveIncentives(list.filter((x) => x.id !== req.params.id));
    for (const { key } of await store.listSettings(`incentive_win:${req.params.id}:`)) await store.deleteSetting(key);
    res.json({ ok: true });
  });

  // Award (or take back) an incentive by hand, e.g. the "you decide" kind.
  app.post('/api/admin/incentives/:id/award', requireUser, requireAdmin, async (req, res) => {
    const inc = (await loadIncentives()).find((x) => x.id === req.params.id);
    if (!inc) return res.status(404).json({ error: 'Incentive not found.' });
    const member = await store.getUser(String(req.body?.userId ?? ''));
    if (!member || member.role === 'admin') return res.status(404).json({ error: 'Member not found.' });
    const key = winKey(inc.id, member.id);
    if (isRepeat(inc)) {
      let win = { awards: [], paidQty: 0 };
      try {
        win = { ...win, ...JSON.parse((await store.getSetting(key)) || '{}') };
      } catch {}
      if (req.body?.won === false) {
        // Take back one award.
        const before = win.awards.length;
        win.awards = win.awards.filter((a) => a.id !== req.body?.awardId);
        if (win.awards.length === before) return res.status(404).json({ error: 'Award not found.' });
        const count = win.awards.reduce((s, a) => s + (a.qty || 1), 0);
        win.paidQty = Math.min(win.paidQty || 0, count);
        await store.setSetting(key, JSON.stringify(win));
        return res.json({ ok: true });
      }
      const today = dayIn();
      if (today < inc.start) return res.status(400).json({ error: 'This incentive has not started yet.' });
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 120) : '';
      const award = { id: auth.randomToken().slice(0, 10), at: new Date().toISOString(), qty: 1, note };
      if (inc.repeat === 'weekly') {
        const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.week || '')) ? req.body.week : today;
        if (day > today) return res.status(400).json({ error: "You can't award a week that hasn't started." });
        award.week = weekStart(day);
        if (win.awards.some((a) => a.week === award.week)) return res.status(400).json({ error: 'They already won this week.' });
      } else {
        const qty = Number(req.body?.qty ?? 1);
        if (!Number.isInteger(qty) || qty < 1 || qty > 100) return res.status(400).json({ error: 'Award between 1 and 100 at a time.' });
        award.qty = qty;
      }
      win.awards.push(award);
      await store.setSetting(key, JSON.stringify(win));
      const naira = (n) => `₦${Math.round(n).toLocaleString('en-US')}`;
      const worth = inc.amount != null ? naira(award.qty * inc.amount) : inc.reward;
      await pushTo([member.id], {
        title: `🏆 You earned: ${inc.title}${award.qty > 1 ? ` ×${award.qty}` : ''}`,
        body: inc.repeat === 'weekly' ? `${worth} for the week of ${award.week}. Keep it up!` : `${worth}${note ? ` · ${note}` : ''}. Keep it up!`,
        url: '/#/incentives',
        tag: `incentive-${inc.id}-${award.id}`,
      });
      return res.json({ ok: true, award });
    }
    if (req.body?.won === false) {
      await store.deleteSetting(key);
    } else if (!(await store.getSetting(key))) {
      await store.setSetting(key, JSON.stringify({ at: new Date().toISOString(), paid: false, manual: true }));
      await pushTo([member.id], { title: `🏆 You unlocked: ${inc.title}`, body: `Reward: ${inc.reward}`, url: '/#/incentives', tag: `incentive-${inc.id}` });
    }
    res.json({ ok: true });
  });

  // Mark the reward as given (or not yet).
  app.post('/api/admin/incentives/:id/paid', requireUser, requireAdmin, async (req, res) => {
    const inc = (await loadIncentives()).find((x) => x.id === req.params.id);
    if (!inc) return res.status(404).json({ error: 'Incentive not found.' });
    const userId = String(req.body?.userId ?? '');
    const key = winKey(inc.id, userId);
    const raw = await store.getSetting(key);
    if (!raw) return res.status(400).json({ error: 'They have not unlocked this incentive yet.' });
    if (isRepeat(inc)) {
      // Everything awarded so far counts as given (or nothing does).
      const win = JSON.parse(raw);
      const count = (win.awards || []).reduce((s, a) => s + (a.qty || 1), 0);
      const newlyPaid = req.body?.paid === false ? 0 : count - Math.min(win.paidQty || 0, count);
      win.paidQty = req.body?.paid === false ? 0 : count;
      await store.setSetting(key, JSON.stringify(win));
      if (newlyPaid > 0) {
        const worth = inc.amount != null ? `₦${Math.round(newlyPaid * inc.amount).toLocaleString('en-US')}` : inc.reward;
        await pushTo([userId], { title: `🎁 Reward on its way: ${worth}`, body: `For ${inc.title}${newlyPaid > 1 ? ` ×${newlyPaid}` : ''}. Well done!`, url: '/#/incentives', tag: `incentive-${inc.id}-paid` });
      }
      return res.json({ ok: true });
    }
    const win = { ...JSON.parse(raw), paid: req.body?.paid !== false };
    await store.setSetting(key, JSON.stringify(win));
    if (win.paid) await pushTo([userId], { title: `🎁 Reward on its way: ${inc.reward}`, body: `For unlocking ${inc.title}. Well done!`, url: '/#/incentives', tag: `incentive-${inc.id}` });
    res.json({ ok: true });
  });

  // --- podcasts -------------------------------------------------------------
  // The admin posts the day's podcast (a YouTube link); everyone sees it with
  // its YouTube preview. Each day is a setting "podcast:<day>" = JSON list.

  const podcastKey = (day) => `podcast:${day}`;
  const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
  async function loadPodcasts(day) {
    try {
      const list = JSON.parse((await store.getSetting(podcastKey(day))) || '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }
  // Whose podcast each day is: the list repeats through the week and starts
  // again every Monday (Mon = 1st, Tue = 2nd, ...).
  const DEFAULT_ROTATION = ['Dan Lok', 'Myron Golden'];
  async function podcastRotation() {
    try {
      const list = JSON.parse((await store.getSetting('podcast_rotation')) || 'null');
      if (Array.isArray(list) && list.length) return list;
    } catch {}
    return DEFAULT_ROTATION;
  }
  const speakerFor = (day, rotation) => rotation[((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) % rotation.length];

  const publicPodcast = (p) => ({
    ...p,
    watchUrl: `https://www.youtube.com/watch?v=${p.videoId}`,
    thumbnail: `https://i.ytimg.com/vi/${p.videoId}/hqdefault.jpg`,
  });

  // Podcasts planned ahead in data/podcast-plan.json are added to their day once
  // (a "podcast_plan:<id>" setting remembers it), and then behave like ones the
  // admin posted: they can be removed, and members see each on its day only.
  // Opening the app adds only what's due by today (fast); the scheduler adds
  // the rest ahead of time so the admin sees them under "Scheduled".
  let planApplied = false;
  async function applyPodcastPlan({ all = false } = {}) {
    if (planApplied || !podcastPlan.length) return;
    const today = dayIn(clock());
    const done = new Set((await store.listSettings('podcast_plan:')).map((r) => r.key.slice('podcast_plan:'.length)));
    const due = podcastPlan.filter((p) => !done.has(p.id) && isDay(p.date) && /^[A-Za-z0-9_-]{11}$/.test(p.videoId || '') && (all || p.date <= today));
    if (!due.length) {
      if (all || podcastPlan.every((p) => done.has(p.id))) planApplied = true;
      return;
    }
    const infos = await Promise.all(due.map((p) => fetchVideoInfo(p.videoId).catch(() => null)));
    for (const [i, p] of due.entries()) {
      const list = await loadPodcasts(p.date);
      if (!list.some((x) => x.videoId === p.videoId)) {
        const info = infos[i] || {};
        list.push({
          id: auth.randomToken().slice(0, 10),
          videoId: p.videoId,
          title: p.title || info.title || 'YouTube video',
          channel: p.channel || info.channel || '',
          channelAvatar: info.channelAvatar || null,
          duration: p.duration || info.duration || null,
          views: info.views ?? null,
          publishedAt: info.publishedAt || null,
          embeddable: info.embeddable !== false,
          detailsTried: true,
          note: p.note || '',
          addedAt: new Date().toISOString(),
          planned: true,
        });
        await store.setSetting(podcastKey(p.date), JSON.stringify(list));
      }
      await store.setSetting(`podcast_plan:${p.id}`, p.date);
    }
    if (all) planApplied = true;
  }

  // Tell the team when a day's podcast (planned ahead) becomes today's. Run by
  // the same scheduler as the to-do reminders; posting today's sends it at once.
  async function announceTodaysPodcast() {
    const today = dayIn(clock());
    if (timeIn(clock()) < '07:00') return 0; // not in the middle of the night
    const list = await loadPodcasts(today);
    // Older posts have no "announced" mark: they were announced when posted.
    const fresh = list.filter((p) => (p.planned ? !p.announced : p.announced === false));
    if (!fresh.length) return 0;
    for (const p of fresh) p.announced = true;
    await store.setSetting(podcastKey(today), JSON.stringify(list));
    const everyone = (await store.listUsers()).filter((u) => u.role !== 'admin' && u.status === 'active').map((u) => u.id);
    const speaker = speakerFor(today, await podcastRotation());
    const first = fresh[0];
    await pushTo(everyone, { title: `🎧 Today's podcast is up · ${speaker}`, body: `${first.title}${first.channel ? ` · ${first.channel}` : ''}`, url: '/#/podcast', tag: `podcast-${today}` });
    return fresh.length;
  }

  app.get('/api/podcasts', requireUser, async (req, res) => {
    await applyPodcastPlan();
    const today = dayIn(clock());
    let rows = await store.listSettings('podcast:');
    // Podcasts posted before the card showed length, views etc.: look them up once.
    let filled = false;
    for (const r of rows) {
      const date = r.key.slice('podcast:'.length);
      if (!isDay(date) || date < addDays(today, -7)) continue;
      let list;
      try {
        list = JSON.parse(r.value || '[]');
      } catch {
        continue;
      }
      const missing = Array.isArray(list) ? list.filter((p) => !p.detailsTried) : [];
      if (!missing.length) continue;
      for (const p of missing) {
        const info = await fetchVideoInfo(p.videoId);
        Object.assign(p, {
          channel: p.channel || info?.channel || '',
          channelAvatar: info?.channelAvatar || null,
          duration: info?.duration || null,
          views: info?.views ?? null,
          publishedAt: info?.publishedAt || null,
          embeddable: info?.embeddable !== false,
          detailsTried: true,
        });
      }
      await store.setSetting(r.key, JSON.stringify(list));
      filled = true;
    }
    if (filled) rows = await store.listSettings('podcast:');
    const days = [];
    for (const r of rows) {
      const date = r.key.slice('podcast:'.length);
      // Members only ever get today's podcast; the admin also sees earlier days.
      if (!isDay(date) || date > today || (req.user.role !== 'admin' && date !== today)) continue;
      let items = [];
      try {
        items = JSON.parse(r.value || '[]');
      } catch {}
      if (Array.isArray(items) && items.length) days.push({ date, items: items.map(publicPodcast) });
    }
    days.sort((a, b) => b.date.localeCompare(a.date));
    const upcoming = req.user.role === 'admin'
      ? rows
          .map((r) => ({ date: r.key.slice('podcast:'.length), items: (() => { try { return JSON.parse(r.value || '[]').map(publicPodcast); } catch { return []; } })() }))
          .filter((d) => isDay(d.date) && d.date > today && d.items.length)
          .sort((a, b) => a.date.localeCompare(b.date))
      : undefined;
    const rotation = await podcastRotation();
    // For the admin: who has said they watched today's podcast.
    let watched;
    if (req.user.role === 'admin') {
      const [users, entries] = await Promise.all([store.listUsers(), store.listScouting({ from: today, to: today })]);
      const byUser = new Map(entries.map((e) => [e.userId, e]));
      watched = users
        .filter((u) => u.role !== 'admin' && u.status === 'active')
        .map((u) => ({ id: u.id, name: u.displayName, answer: byUser.get(u.id)?.watchedPodcast ?? null, lesson: byUser.get(u.id)?.podcastLesson ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
    res.json({ today, days: days.slice(0, 60), upcoming, rotation, speaker: speakerFor(today, rotation), watched });
  });

  app.post('/api/admin/podcasts', requireUser, requireAdmin, async (req, res) => {
    const videoId = youtubeId(req.body?.url);
    if (!videoId) return res.status(400).json({ error: 'Paste a YouTube link, e.g. https://youtu.be/...' });
    const today = dayIn(clock());
    const date = req.body?.date || today;
    if (!isDay(date)) return res.status(400).json({ error: 'Pick the day.' });
    const list = await loadPodcasts(date);
    if (list.some((p) => p.videoId === videoId)) return res.status(400).json({ error: "That video is already on that day's list." });
    if (list.length >= 5) return res.status(400).json({ error: 'Up to 5 podcasts per day.' });
    const typed = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 200) : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
    const info = { ...(await fetchVideoInfo(videoId)) };
    // Length and "can it play in the app" can also come from YouTube's player in
    // the admin's browser, for when the server can't read them.
    const sentLength = Number(req.body?.duration);
    if (!info.duration && Number.isInteger(sentLength) && sentLength > 0 && sentLength < 86400) info.duration = sentLength;
    if (info.embeddable === undefined && req.body?.embeddable === false) info.embeddable = false;
    const item = {
      id: auth.randomToken().slice(0, 10),
      videoId,
      title: typed || info?.title || 'YouTube video',
      channel: info?.channel || '',
      channelAvatar: info?.channelAvatar || null,
      duration: info?.duration || null,
      views: info?.views ?? null,
      publishedAt: info?.publishedAt || null,
      embeddable: info?.embeddable !== false,
      detailsTried: true,
      note,
      addedAt: new Date().toISOString(),
      announced: date === today,
    };
    list.push(item);
    await store.setSetting(podcastKey(date), JSON.stringify(list));
    if (date === today) {
      const everyone = (await store.listUsers()).filter((u) => u.role !== 'admin' && u.status === 'active').map((u) => u.id);
      const speaker = speakerFor(date, await podcastRotation());
      await pushTo(everyone, { title: `🎧 Today's podcast is up · ${speaker}`, body: `${item.title}${item.channel ? ` · ${item.channel}` : ''}`, url: '/#/podcast', tag: `podcast-${date}` });
    }
    res.status(201).json(publicPodcast({ ...item, date }));
  });

  // Change the speaker rotation, e.g. ["Dan Lok", "Myron Golden"].
  app.put('/api/admin/podcasts/rotation', requireUser, requireAdmin, async (req, res) => {
    const raw = Array.isArray(req.body?.speakers) ? req.body.speakers : [];
    const speakers = raw.map((x) => (typeof x === 'string' ? x.trim().slice(0, 60) : '')).filter(Boolean);
    if (!speakers.length || speakers.length > 7) return res.status(400).json({ error: 'Add between 1 and 7 names.' });
    await store.setSetting('podcast_rotation', JSON.stringify(speakers));
    res.json({ rotation: speakers });
  });

  app.delete('/api/admin/podcasts/:date/:id', requireUser, requireAdmin, async (req, res) => {
    if (!isDay(req.params.date)) return res.status(404).json({ error: 'Not found.' });
    const list = await loadPodcasts(req.params.date);
    const next = list.filter((p) => p.id !== req.params.id);
    if (next.length === list.length) return res.status(404).json({ error: 'Podcast not found.' });
    if (next.length) await store.setSetting(podcastKey(req.params.date), JSON.stringify(next));
    else await store.deleteSetting(podcastKey(req.params.date));
    res.json({ ok: true });
  });

  // --- yearly goals -----------------------------------------------------------
  // Each member's goals for a year, in eight categories. Setting
  // "ygoals:<member id>:<year>" = { goals: [{ id, cat, text, done, doneAt }] }.

  const YEAR_CATEGORIES = [
    ['business', 'Business goals'],
    ['personal', 'Personal development goals'],
    ['event', 'Event goals'],
    ['financial', 'Financial and material goals'],
    ['health', 'Health goals'],
    ['academic', 'Academic goals'],
    ['relationship', 'Relationship goals'],
    ['spiritual', 'Spiritual goals'],
  ];
  const yearKey = (userId, year) => `ygoals:${userId}:${year}`;
  const isYear = (y) => /^\d{4}$/.test(String(y)) && Number(y) >= 2020 && Number(y) <= 2100;
  async function loadYearGoals(userId, year) {
    try {
      const d = JSON.parse((await store.getSetting(yearKey(userId, year))) || 'null');
      if (d && Array.isArray(d.goals)) return d.goals;
    } catch {}
    return [];
  }
  const saveYearGoals = (userId, year, goals) => store.setSetting(yearKey(userId, year), JSON.stringify({ goals }));
  const yearView = (year, goals) => ({
    year: Number(year),
    total: goals.length,
    done: goals.filter((g) => g.done).length,
    categories: YEAR_CATEGORIES.map(([key, label]) => ({ key, label, goals: goals.filter((g) => g.cat === key) })),
  });
  // Members plan this year and next (and can still tick off last year's).
  const yearParam = (req, res) => {
    const now = Number(dayIn(clock()).slice(0, 4));
    const year = req.query.year || req.params.year || req.body?.year || now;
    if (!isYear(year) || Number(year) < now - 1 || Number(year) > now + 1) {
      res.status(400).json({ error: 'Pick last year, this year or next year.' });
      return null;
    }
    return String(year);
  };

  app.get('/api/me/yearly-goals', requireUser, async (req, res) => {
    const year = yearParam(req, res);
    if (!year) return;
    res.json(yearView(year, await loadYearGoals(req.user.id, year)));
  });

  app.post('/api/me/yearly-goals', requireUser, async (req, res) => {
    const year = yearParam(req, res);
    if (!year) return;
    const cat = req.body?.category;
    if (!YEAR_CATEGORIES.some(([k]) => k === cat)) return res.status(400).json({ error: 'Pick a category.' });
    const lines = String(req.body?.text ?? '').split('\n').map((t) => t.trim()).filter(Boolean);
    if (!lines.length) return res.status(400).json({ error: 'Write the goal first.' });
    if (lines.some((t) => t.length > 200)) return res.status(400).json({ error: 'Keep each goal under 200 characters.' });
    const goals = await loadYearGoals(req.user.id, year);
    if (goals.length + lines.length > 120) return res.status(400).json({ error: 'That is a lot of goals for one year — finish some first.' });
    for (const text of lines) goals.push({ id: auth.randomToken().slice(0, 10), cat, text, done: false, doneAt: null, createdAt: new Date().toISOString() });
    await saveYearGoals(req.user.id, year, goals);
    res.status(201).json(yearView(year, goals));
  });

  app.patch('/api/me/yearly-goals/:year/:id', requireUser, async (req, res) => {
    const year = yearParam(req, res);
    if (!year) return;
    const goals = await loadYearGoals(req.user.id, year);
    const g = goals.find((x) => x.id === req.params.id);
    if (!g) return res.status(404).json({ error: 'Goal not found.' });
    if (req.body?.text !== undefined) {
      const text = String(req.body.text).trim();
      if (!text || text.length > 200) return res.status(400).json({ error: 'Write the goal (up to 200 characters).' });
      g.text = text;
    }
    if (req.body?.done !== undefined) {
      g.done = req.body.done === true;
      g.doneAt = g.done ? dayIn(clock()) : null;
    }
    await saveYearGoals(req.user.id, year, goals);
    res.json(yearView(year, goals));
  });

  app.delete('/api/me/yearly-goals/:year/:id', requireUser, async (req, res) => {
    const year = yearParam(req, res);
    if (!year) return;
    const goals = await loadYearGoals(req.user.id, year);
    const next = goals.filter((x) => x.id !== req.params.id);
    if (next.length === goals.length) return res.status(404).json({ error: 'Goal not found.' });
    await saveYearGoals(req.user.id, year, next);
    res.json(yearView(year, next));
  });

  // The admin's view: every active member's yearly goals.
  app.get('/api/admin/yearly-goals', requireUser, requireAdmin, async (req, res) => {
    const year = yearParam(req, res);
    if (!year) return;
    const users = (await store.listUsers()).filter((u) => u.status === 'active' && u.id !== req.user.id);
    const members = await Promise.all(users.map(async (u) => ({ id: u.id, name: u.displayName, username: u.username, ...yearView(year, await loadYearGoals(u.id, year)) })));
    res.json({ year: Number(year), members: members.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)) });
  });

  // --- time polls ------------------------------------------------------------
  // The admin asks the team when to hold something (e.g. the holiday bootcamp).
  // Polls are defined in src/polls.json. Each vote is a setting
  // "poll_vote:<poll id>:<member id>"; the chosen time "poll_decision:<poll id>".

  const findPoll = (id) => polls.find((p) => p.id === id);
  const slotEnd = (start, hours) => `${String(Number(start.slice(0, 2)) + hours).padStart(2, '0')}${start.slice(2)}`;
  async function pollVotes(poll) {
    const rows = await store.listSettings(`poll_vote:${poll.id}:`);
    return rows
      .map((r) => {
        try {
          return { userId: r.key.slice(`poll_vote:${poll.id}:`.length), ...JSON.parse(r.value) };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }
  async function pollView(poll, user) {
    const [votes, decision, users] = await Promise.all([pollVotes(poll), store.getSetting(`poll_decision:${poll.id}`), store.listUsers()]);
    const members = users.filter((u) => u.status === 'active' && u.role !== 'admin');
    const names = new Map(users.map((u) => [u.id, u.displayName]));
    const isAdmin = user.role === 'admin';
    const tally = poll.starts.map((start) => {
      const who = votes.filter((v) => v.slots?.includes(start));
      const fav = votes.filter((v) => v.favourite === start);
      return { start, end: slotEnd(start, poll.hours), votes: who.length, favourites: fav.length, ...(isAdmin ? { names: who.map((v) => names.get(v.userId) || 'Someone') } : {}) };
    });
    const mine = votes.find((v) => v.userId === user.id) || null;
    return {
      ...poll,
      decision: decision || null,
      mine,
      voters: votes.length,
      members: members.length,
      tally,
      ...(isAdmin
        ? {
            responses: votes
              .map((v) => ({ name: names.get(v.userId) || 'Someone', slots: v.slots || [], favourite: v.favourite || null, cantMake: v.cantMake || [], note: v.note || '', at: v.at }))
              .sort((a, b) => a.name.localeCompare(b.name)),
            waiting: members.filter((m) => !votes.some((v) => v.userId === m.id)).map((m) => m.displayName),
          }
        : {}),
    };
  }

  app.get('/api/polls/:id', requireUser, async (req, res) => {
    const poll = findPoll(req.params.id);
    if (!poll) return res.status(404).json({ error: 'This poll does not exist.' });
    res.json(await pollView(poll, req.user));
  });

  app.put('/api/polls/:id/vote', requireUser, async (req, res) => {
    const poll = findPoll(req.params.id);
    if (!poll) return res.status(404).json({ error: 'This poll does not exist.' });
    if (await store.getSetting(`poll_decision:${poll.id}`)) return res.status(400).json({ error: 'The time has already been chosen.' });
    const slots = [...new Set(Array.isArray(req.body?.slots) ? req.body.slots : [])].filter((s) => poll.starts.includes(s));
    if (!slots.length) return res.status(400).json({ error: 'Pick at least one time that works for you.' });
    const favourite = slots.includes(req.body?.favourite) ? req.body.favourite : null;
    const cantMake = [...new Set(Array.isArray(req.body?.cantMake) ? req.body.cantMake : [])].filter((d) => poll.days.includes(d));
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
    const had = await store.getSetting(`poll_vote:${poll.id}:${req.user.id}`);
    await store.setSetting(`poll_vote:${poll.id}:${req.user.id}`, JSON.stringify({ slots, favourite, cantMake, note, at: new Date().toISOString() }));
    if (req.user.role !== 'admin') {
      const fav = favourite ? ` · favourite ${favourite}–${slotEnd(favourite, poll.hours)}` : '';
      await pushTo(await adminIds(), {
        title: `🗳️ ${req.user.displayName.split(' ')[0]} ${had ? 'changed their' : 'voted on the'} ${poll.title} time`,
        body: `${slots.length} time${slots.length > 1 ? 's' : ''} work${slots.length > 1 ? '' : 's'}${fav}${cantMake.length ? ` · can't make ${cantMake.length} day${cantMake.length > 1 ? 's' : ''}` : ''}`,
        url: `/#/poll/${poll.id}`,
        tag: `poll-${poll.id}-${req.user.id}`,
      });
    }
    res.json(await pollView(poll, req.user));
  });

  // The admin picks the time (or reopens the vote with start: null).
  app.put('/api/admin/polls/:id/decision', requireUser, requireAdmin, async (req, res) => {
    const poll = findPoll(req.params.id);
    if (!poll) return res.status(404).json({ error: 'This poll does not exist.' });
    const start = req.body?.start ?? null;
    if (start === null) {
      await store.deleteSetting(`poll_decision:${poll.id}`);
      return res.json(await pollView(poll, req.user));
    }
    if (!poll.starts.includes(start)) return res.status(400).json({ error: 'Pick one of the times.' });
    await store.setSetting(`poll_decision:${poll.id}`, start);
    const everyone = (await store.listUsers()).filter((u) => u.role !== 'admin' && u.status === 'active').map((u) => u.id);
    await pushTo(everyone, { title: `📅 ${poll.title}: time chosen`, body: `Every day ${start}–${slotEnd(start, poll.hours)} (Lagos time). See you there!`, url: `/#/poll/${poll.id}`, tag: `poll-${poll.id}-decision` });
    res.json(await pollView(poll, req.user));
  });

  // --- my whys --------------------------------------------------------------
  // Each member's reasons for doing the business: five numbered whys plus
  // anything more. Setting "whys:<member id>". The admin can read the team's.

  const EMPTY_WHYS = { whys: ['', '', '', '', ''], more: '', updatedAt: null };
  async function loadWhys(userId) {
    try {
      const w = JSON.parse((await store.getSetting(`whys:${userId}`)) || 'null');
      if (w && Array.isArray(w.whys)) return { ...EMPTY_WHYS, ...w, whys: [0, 1, 2, 3, 4].map((i) => String(w.whys[i] || '')) };
    } catch {}
    return { ...EMPTY_WHYS };
  }

  app.get('/api/me/whys', requireUser, async (req, res) => {
    res.json(await loadWhys(req.user.id));
  });

  app.put('/api/me/whys', requireUser, async (req, res) => {
    const raw = Array.isArray(req.body?.whys) ? req.body.whys : [];
    if (raw.length > 5) return res.status(400).json({ error: 'There are five whys.' });
    const whys = [0, 1, 2, 3, 4].map((i) => (typeof raw[i] === 'string' ? raw[i].trim() : ''));
    if (whys.some((w) => w.length > 500)) return res.status(400).json({ error: 'Keep each why under 500 characters.' });
    const more = typeof req.body?.more === 'string' ? req.body.more.trim() : '';
    if (more.length > 3000) return res.status(400).json({ error: 'Keep the extra notes under 3000 characters.' });
    const saved = { whys, more, updatedAt: new Date().toISOString() };
    await store.setSetting(`whys:${req.user.id}`, JSON.stringify(saved));
    res.json(saved);
  });

  // The admin's view: every active member's whys.
  app.get('/api/admin/whys', requireUser, requireAdmin, async (req, res) => {
    const users = (await store.listUsers()).filter((u) => u.status === 'active' && u.id !== req.user.id);
    const members = await Promise.all(users.map(async (u) => ({ id: u.id, name: u.displayName, ...(await loadWhys(u.id)) })));
    res.json({ members: members.sort((a, b) => a.name.localeCompare(b.name)) });
  });

  // --- profile pictures -----------------------------------------------------
  // Each member's photo is an uploaded image; the setting "avatar:<member id>".

  const isAvatarUrl = (u) => isBlobUrl(u) && new URL(u).pathname.startsWith('/avatars/');

  // Gives the member's browser permission to upload one picture straight to storage.
  app.post('/api/me/avatar/upload', requireUser, async (req, res) => {
    if (!blob.enabled) return res.status(503).json({ error: 'File storage is not set up yet.' });
    try {
      const result = await blob.handleUpload({
        body: req.body,
        request: req,
        onBeforeGenerateToken: async (pathname) => {
          if (!String(pathname).startsWith('avatars/')) throw new Error('Only profile pictures can be uploaded here.');
          return { allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp'], maximumSizeInBytes: 5 * 1024 * 1024, addRandomSuffix: true };
        },
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message || 'Upload could not start.' });
    }
  });

  app.put('/api/me/avatar', requireUser, async (req, res) => {
    const avatar = req.body?.avatar ? String(req.body.avatar) : null;
    if (avatar && !isAvatarUrl(avatar)) return res.status(400).json({ error: 'Upload the picture again.' });
    const key = `avatar:${req.user.id}`;
    const old = await store.getSetting(key);
    if (avatar) await store.setSetting(key, avatar);
    else await store.deleteSetting(key);
    if (old && old !== avatar && isBlobUrl(old) && blob.enabled) await blob.del(old).catch((err) => console.error('Could not delete picture:', err.message));
    res.json({ avatar });
  });

  // --- to-do list ----------------------------------------------------------
  // Each member's private list for today, one setting "todo:<member id>:<day>".
  // A new day (team time zone) starts with an empty list; older days are removed.

  const todoKey = (userId, day) => `todo:${userId}:${day}`;
  async function loadTodos(userId, day) {
    try {
      const list = JSON.parse((await store.getSetting(todoKey(userId, day))) || '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }
  const saveTodos = (userId, day, list) => store.setSetting(todoKey(userId, day), JSON.stringify(list));
  const cleanTodoText = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 200) : '');
  // Clock time now in the team time zone, "HH:MM".
  const timeIn = (d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: TEAM_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  const isTime = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  // Start and end times go together; both empty means "any time today".
  function cleanTodoTimes(body, current = {}) {
    const has = (k) => body && Object.prototype.hasOwnProperty.call(body, k);
    const start = has('start') ? body.start || null : current.start ?? null;
    const end = has('end') ? body.end || null : current.end ?? null;
    if (!start && !end) return { start: null, end: null };
    if (!start || !end) return { error: 'Set both a start time and an end time (or neither).' };
    if (!isTime(start) || !isTime(end)) return { error: 'Pick the times again.' };
    if (end <= start) return { error: 'The end time must be after the start time.' };
    return { start, end };
  }
  const byStart = (a, b) => (a.start || '99') .localeCompare(b.start || '99');

  app.get('/api/me/todos', requireUser, async (req, res) => {
    const today = dayIn(clock());
    // Clear out yesterday's (and any older) lists.
    const old = (await store.listSettings(`todo:${req.user.id}:`)).filter((r) => r.key !== todoKey(req.user.id, today));
    for (const r of old) await store.deleteSetting(r.key).catch(() => {});
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ today, now: timeIn(clock()), todos: (await loadTodos(req.user.id, today)).map((t) => ({ start: null, end: null, ...t })).sort(byStart) });
  });

  app.post('/api/me/todos', requireUser, async (req, res) => {
    const text = cleanTodoText(req.body?.text);
    if (!text) return res.status(400).json({ error: 'Write the task first.' });
    const today = dayIn(clock());
    const list = await loadTodos(req.user.id, today);
    if (list.length >= 50) return res.status(400).json({ error: 'That is 50 tasks already — finish some first!' });
    const times = cleanTodoTimes(req.body);
    if (times.error) return res.status(400).json({ error: times.error });
    const todo = { id: auth.randomToken().slice(0, 10), text, done: false, start: times.start, end: times.end };
    list.push(todo);
    await saveTodos(req.user.id, today, list);
    res.status(201).json(todo);
  });

  app.patch('/api/me/todos/:id', requireUser, async (req, res) => {
    const today = dayIn(clock());
    const list = await loadTodos(req.user.id, today);
    const todo = list.find((t) => t.id === req.params.id);
    if (!todo) return res.status(404).json({ error: 'Task not found — the list may have cleared for a new day.' });
    if (req.body?.text !== undefined) {
      const text = cleanTodoText(req.body.text);
      if (!text) return res.status(400).json({ error: 'Write the task first.' });
      todo.text = text;
    }
    if (req.body?.done !== undefined) todo.done = req.body.done === true;
    if (req.body && ('start' in req.body || 'end' in req.body)) {
      const times = cleanTodoTimes(req.body, todo);
      if (times.error) return res.status(400).json({ error: times.error });
      // A new end time means a new reminder.
      if (times.end !== todo.end) delete todo.notified;
      Object.assign(todo, times);
    }
    await saveTodos(req.user.id, today, list);
    res.json(todo);
  });

  // Phone reminder once a task's end time has passed and it isn't ticked off.
  // Called every few minutes by a scheduler (see .github/workflows). It only
  // ever sends reminders that are due, each one once, so it needs no secret.
  let lastTodoRun = 0;
  app.all('/api/cron/todo-reminders', async (req, res) => {
    if (clock().getTime() - lastTodoRun < reminderGapMs) return res.json({ skipped: 'ran moments ago' });
    lastTodoRun = clock().getTime();
    await applyPodcastPlan({ all: true });
    const podcastAnnounced = await announceTodaysPodcast().catch((err) => (console.error('Podcast announcement failed:', err.message), 0));
    const today = dayIn(clock());
    const now = timeIn(clock());
    const nowMin = Number(now.slice(0, 2)) * 60 + Number(now.slice(3));
    let sent = 0;
    for (const row of await store.listSettings('todo:')) {
      const [, userId, day] = row.key.split(':');
      if (day !== today) continue;
      let list;
      try {
        list = JSON.parse(row.value || '[]');
      } catch {
        continue;
      }
      const due = list.filter((t) => {
        if (t.done || t.notified || !t.end || t.end > now) return false;
        const endMin = Number(t.end.slice(0, 2)) * 60 + Number(t.end.slice(3));
        return nowMin - endMin <= 180; // don't send stale reminders after an outage
      });
      if (!due.length) continue;
      // Re-read just before saving so a tick made meanwhile isn't lost.
      const fresh = await loadTodos(userId, today);
      const ids = new Set(due.map((t) => t.id));
      const toSend = fresh.filter((t) => ids.has(t.id) && !t.done && !t.notified);
      if (!toSend.length) continue;
      for (const t of toSend) t.notified = true;
      await saveTodos(userId, today, fresh);
      for (const t of toSend) {
        await pushTo([userId], {
          title: `⏰ Time's up: ${t.text}`.slice(0, 120),
          body: `This task was due to finish at ${t.end}. You should be done with it now — tick it off in your to-do list.`,
          url: '/#/todo',
          tag: `todo-${t.id}`,
        });
        sent++;
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ date: today, time: now, sent, podcastAnnounced });
  });

  app.delete('/api/me/todos/:id', requireUser, async (req, res) => {
    const today = dayIn(clock());
    const list = await loadTodos(req.user.id, today);
    const next = list.filter((t) => t.id !== req.params.id);
    if (next.length === list.length) return res.status(404).json({ error: 'Task not found.' });
    await saveTodos(req.user.id, today, next);
    res.json({ ok: true });
  });

  // --- library ------------------------------------------------------------
  // Team library: PDFs everyone can download (the admin adds them).
  // My library: each member's private list of books they've read.

  const publicBook = (b, cover = null) => ({ id: b.id, title: b.title, author: b.author, pages: b.pages, description: b.description, url: b.url, downloadUrl: b.downloadUrl || b.url, size: b.size, addedAt: b.addedAt, isFile: isBlobUrl(b.url), cover });
  // Book cover pictures are uploaded files; each is a setting "book_cover:<book id>".
  const coverKey = (bookId) => `book_cover:${bookId}`;
  async function coverMap() {
    return new Map((await store.listSettings('book_cover:')).map((r) => [r.key.slice('book_cover:'.length), r.value]));
  }

  app.get('/api/library', requireUser, async (req, res) => {
    const [books, covers] = await Promise.all([store.listLibrary(), coverMap()]);
    res.json({ books: books.sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt)) || a.title.localeCompare(b.title)).map((b) => publicBook(b, covers.get(b.id) || null)), uploads: blob.enabled && req.user.role === 'admin' });
  });

  // Gives the admin's browser permission to upload one PDF straight to storage.
  app.post('/api/admin/library/upload', requireUser, requireAdmin, async (req, res) => {
    if (!blob.enabled) return res.status(503).json({ error: 'File storage is not set up yet.' });
    try {
      const result = await blob.handleUpload({
        body: req.body,
        request: req,
        // Book files are PDFs; "covers/..." uploads are cover pictures.
        onBeforeGenerateToken: async (pathname) =>
          String(pathname).startsWith('covers/')
            ? { allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp'], maximumSizeInBytes: 10 * 1024 * 1024, addRandomSuffix: true }
            : { allowedContentTypes: ['application/pdf'], maximumSizeInBytes: 200 * 1024 * 1024, addRandomSuffix: true },
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message || 'Upload could not start.' });
    }
  });

  app.post('/api/admin/library', requireUser, requireAdmin, async (req, res) => {
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    const title = str(req.body?.title);
    const author = str(req.body?.author);
    const description = str(req.body?.description);
    const url = str(req.body?.url);
    if (!title || title.length > 150) return res.status(400).json({ error: 'Give the book a title (up to 150 characters).' });
    if (author.length > 100) return res.status(400).json({ error: 'Author name is too long.' });
    if (description.length > 500) return res.status(400).json({ error: 'Keep the description under 500 characters.' });
    if (!isHttpsUrl(url) || url.length > 1000) return res.status(400).json({ error: 'Upload the PDF or paste a link starting with https://' });
    const pages = req.body?.pages === '' || req.body?.pages == null ? null : Number(req.body.pages);
    if (pages !== null && (!Number.isInteger(pages) || pages <= 0 || pages > 20000)) return res.status(400).json({ error: 'Pages must be a whole number.' });
    const downloadUrl = isBlobUrl(url) && isBlobUrl(req.body?.downloadUrl) ? req.body.downloadUrl : null;
    const size = Number.isFinite(Number(req.body?.size)) && Number(req.body?.size) > 0 ? Math.round(Number(req.body.size)) : null;
    const cover = req.body?.cover ? String(req.body.cover) : null;
    if (cover && !isBlobUrl(cover)) return res.status(400).json({ error: 'Upload the cover picture again.' });
    const book = await store.createLibraryBook({ title, author, description, pages, url, downloadUrl, size });
    if (cover) await store.setSetting(coverKey(book.id), cover);
    const everyone = (await store.listUsers()).filter((u) => u.role !== 'admin' && u.status === 'active').map((u) => u.id);
    await pushTo(everyone, { title: '📚 New book in the library', body: `${title}${author ? ` by ${author}` : ''}`, url: '/#/library', tag: `book-${book.id}` });
    res.status(201).json(publicBook(book, cover));
  });

  // Add, change or remove a book's cover picture.
  app.put('/api/admin/library/:id/cover', requireUser, requireAdmin, async (req, res) => {
    const book = await store.getLibraryBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found.' });
    const cover = req.body?.cover ? String(req.body.cover) : null;
    if (cover && !isBlobUrl(cover)) return res.status(400).json({ error: 'Upload the cover picture again.' });
    const old = await store.getSetting(coverKey(book.id));
    if (cover) await store.setSetting(coverKey(book.id), cover);
    else await store.deleteSetting(coverKey(book.id));
    if (old && old !== cover && isBlobUrl(old) && blob.enabled) await blob.del(old).catch((err) => console.error('Could not delete cover:', err.message));
    res.json(publicBook(book, cover));
  });

  app.delete('/api/admin/library/:id', requireUser, requireAdmin, async (req, res) => {
    const book = await store.getLibraryBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found.' });
    if (isBlobUrl(book.url) && blob.enabled) await blob.del(book.url).catch((err) => console.error('Could not delete file:', err.message));
    const cover = await store.getSetting(coverKey(book.id));
    if (cover) {
      if (isBlobUrl(cover) && blob.enabled) await blob.del(cover).catch((err) => console.error('Could not delete cover:', err.message));
      await store.deleteSetting(coverKey(book.id));
    }
    await store.deleteLibraryBook(book.id);
    res.json({ ok: true });
  });

  // My library (private: only ever the signed-in member's own books).
  function cleanReading(body) {
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    const title = str(body?.title);
    const author = str(body?.author);
    const pages = Number(body?.pages);
    const finished = body?.finished || dayIn();
    if (!title || title.length > 150) return { error: 'Write the name of the book.' };
    if (author.length > 100) return { error: 'Author name is too long.' };
    if (!Number.isInteger(pages) || pages <= 0 || pages > 20000) return { error: 'Enter the number of pages.' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(finished) || Number.isNaN(Date.parse(finished))) return { error: 'Pick the date you finished it.' };
    if (finished > dayIn()) return { error: "The finish date can't be in the future." };
    return { book: { title, author, pages, finished } };
  }
  async function readingFor(userId) {
    const books = (await store.listReading({ userId })).sort((a, b) => String(b.finished).localeCompare(String(a.finished)) || String(b.createdAt).localeCompare(String(a.createdAt)));
    const year = dayIn().slice(0, 4);
    const thisYear = books.filter((b) => String(b.finished).startsWith(year));
    return {
      books: books.map(({ id, title, author, pages, finished }) => ({ id, title, author, pages, finished })),
      totals: {
        books: books.length,
        pages: books.reduce((s, b) => s + (b.pages || 0), 0),
        thisYear: thisYear.length,
        thisYearPages: thisYear.reduce((s, b) => s + (b.pages || 0), 0),
        year,
      },
    };
  }

  app.get('/api/me/reading', requireUser, async (req, res) => {
    res.json(await readingFor(req.user.id));
  });

  app.post('/api/me/reading', requireUser, async (req, res) => {
    const { book, error } = cleanReading(req.body);
    if (error) return res.status(400).json({ error });
    await store.createReading({ ...book, userId: req.user.id });
    res.status(201).json(await readingFor(req.user.id));
  });

  app.put('/api/me/reading/:id', requireUser, async (req, res) => {
    const row = await store.getReading(req.params.id);
    if (!row || row.userId !== req.user.id) return res.status(404).json({ error: 'Book not found.' });
    const { book, error } = cleanReading(req.body);
    if (error) return res.status(400).json({ error });
    await store.updateReading(row.id, { ...book, userId: req.user.id });
    res.json(await readingFor(req.user.id));
  });

  app.delete('/api/me/reading/:id', requireUser, async (req, res) => {
    const row = await store.getReading(req.params.id);
    if (!row || row.userId !== req.user.id) return res.status(404).json({ error: 'Book not found.' });
    await store.deleteReading(row.id);
    res.json(await readingFor(req.user.id));
  });

  // --- admin: fund requests -------------------------------------------

  app.get('/api/admin/requests', requireUser, requireAdmin, async (req, res) => {
    const [users, requests, txs, rawAllocation] = await Promise.all([
      store.listUsers(),
      store.listRequests(),
      store.listTransactions(),
      store.getSetting('allocation'),
    ]);
    const allocation = parseAllocation(rawAllocation);
    const usersById = new Map(users.map((u) => [u.id, u]));
    const potsByUser = new Map();
    const potsFor = (userId) => {
      if (!potsByUser.has(userId)) {
        potsByUser.set(userId, computePots(txs.filter((t) => t.userId === userId), allocation, requests.filter((r) => r.userId === userId)));
      }
      return potsByUser.get(userId);
    };
    res.json(
      requests.sort(byNewest).map((r) => ({
        ...publicRequest(r, usersById.get(r.userId)),
        potAvailable: r.status === 'pending' ? potsFor(r.userId).find((p) => p.pot === r.pot)?.available ?? 0 : undefined,
      })),
    );
  });

  app.post('/api/admin/requests/:id/decision', requireUser, requireAdmin, async (req, res) => {
    const { decision, note = '', receiptFollows = false } = req.body ?? {};
    if (decision !== 'approve' && decision !== 'decline') return res.status(400).json({ error: 'Choose approve or decline.' });
    if (typeof note !== 'string' || note.length > 300) return res.status(400).json({ error: 'Note is too long.' });
    const request = await store.getRequest(req.params.id);
    if (!request) return res.status(404).json({ error: 'Request not found.' });
    if (request.status !== 'pending') return res.status(409).json({ error: `This request was already ${request.status}.` });

    const decidedAt = new Date().toISOString();
    if (decision === 'decline') {
      await store.updateRequest(request.id, { status: 'declined', adminNote: note.trim(), decidedAt });
      await emailMember(req, { ...request, adminNote: note.trim() }, 'declined');
      return res.json({ ok: true, status: 'declined' });
    }

    // Approval takes the money out of the member's pot by recording an expense.
    const member = await store.getUser(request.userId);
    const tx = await store.createTransaction({
      userId: request.userId,
      memberName: member?.displayName ?? 'Member',
      type: 'expense',
      amountCents: request.amountCents,
      origCurrency: request.origCurrency,
      origAmountCents: request.origAmountCents,
      category: FUND_REQUEST_CATEGORY,
      note: request.title,
      date: decidedAt.slice(0, 10),
      pot: request.pot,
    });
    await store.updateRequest(request.id, {
      status: 'approved',
      adminNote: note.trim(),
      decidedAt,
      transactionId: tx.id,
    });
    // When a receipt is about to be uploaded, the "paid" email goes out with it instead.
    if (!receiptFollows) await emailMember(req, { ...request, adminNote: note.trim() }, 'approved');
    res.json({ ok: true, status: 'approved' });
  });

  // Proof of payment: the admin attaches a screenshot or PDF of the transfer.
  const RECEIPT_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
  app.post(
    '/api/admin/requests/:id/receipt',
    requireUser,
    requireAdmin,
    express.raw({ type: Object.keys(RECEIPT_TYPES), limit: '4mb' }),
    async (req, res) => {
      const contentType = (req.get('Content-Type') || '').split(';')[0].trim();
      if (!RECEIPT_TYPES[contentType]) return res.status(400).json({ error: 'Upload a photo (JPG, PNG, WebP) or a PDF.' });
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'The file is empty.' });
      const request = await store.getRequest(req.params.id);
      if (!request) return res.status(404).json({ error: 'Request not found.' });
      if (request.status !== 'approved') return res.status(400).json({ error: 'Approve the request before attaching a receipt.' });
      let name = 'receipt';
      try {
        name = decodeURIComponent(req.get('X-Filename') || 'receipt').replace(/[^\w .()-]/g, '').slice(0, 80) || 'receipt';
      } catch {}
      const filename = name.replace(/\.[a-z0-9]+$/i, '') + '.' + RECEIPT_TYPES[contentType];
      await store.attachReceipt(request.id, { filename, contentType, data: req.body });
      await emailMember(req, request, 'paid');
      res.json({ ok: true, receipt: { name: filename } });
    },
  );

  // Announcements shown at the top of everyone's dashboard.
  const LEVELS = ['info', 'important', 'good news'];
  app.post('/api/admin/announcements', requireUser, requireAdmin, async (req, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const level = req.body?.level ?? 'info';
    if (!message) return res.status(400).json({ error: 'Write a message first.' });
    if (message.length > 500) return res.status(400).json({ error: 'Keep it under 500 characters.' });
    if (!LEVELS.includes(level)) return res.status(400).json({ error: 'Pick a type for the announcement.' });
    // Optional: send it to one member only.
    const users = await store.listUsers();
    let to = null;
    if (req.body?.to) {
      const member = users.find((u) => u.id === String(req.body.to) && u.status !== 'deactivated');
      if (!member || member.id === req.user.id) return res.status(400).json({ error: 'Pick who should get this message.' });
      to = member.id;
    }
    const created = await store.createAnnouncement({ level, message, to });
    const recipients = to ? [to] : users.filter((u) => u.status === 'active' && u.id !== req.user.id).map((u) => u.id);
    const heading = to
      ? `💬 Message from ${req.user.displayName.split(' ')[0]}`
      : { info: '📢 Announcement', important: '⚠️ Important', 'good news': '🎉 Good news' }[level];
    await pushTo(recipients, { title: heading, body: message.slice(0, 180), url: '/#/', tag: `announcement-${created.id}` });
    res.status(201).json(created);
  });

  app.delete('/api/admin/announcements/:id', requireUser, requireAdmin, async (req, res) => {
    if (!(await store.deleteAnnouncement(req.params.id))) return res.status(404).json({ error: 'Announcement not found.' });
    res.json({ ok: true });
  });

  app.put('/api/admin/notify-email', requireUser, requireAdmin, async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (email && (!EMAIL_RE.test(email) || email.length > 200)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (email) await store.setSetting('notify_email', email);
    else await store.deleteSetting('notify_email');
    res.json({ email });
  });

  app.post('/api/admin/notify-email/test', requireUser, requireAdmin, async (req, res) => {
    const to = await store.getSetting('notify_email');
    if (!to) return res.status(400).json({ error: 'Save an email address first.' });
    if (!notifier.enabled) {
      return res.status(503).json({ error: 'Email sending is not switched on yet: RESEND_API_KEY is missing in Vercel.' });
    }
    try {
      await notifier.send({
        to,
        subject: 'Prime Team: test notification',
        text: 'Email notifications are working. You will get an email like this whenever a team member requests funds.',
        html: '<p>Email notifications are working. You will get an email like this whenever a team member requests funds.</p>',
      });
    } catch (err) {
      console.error('Test email failed:', err.message);
      return res.status(502).json({ error: `The email service refused the message. ${err.message}` });
    }
    res.json({ ok: true });
  });

  app.put('/api/admin/allocation', requireUser, requireAdmin, async (req, res) => {
    const allocation = {};
    for (const pot of POTS) {
      const value = Number(req.body?.[pot]);
      if (!Number.isInteger(value) || value < 0 || value > 100) {
        return res.status(400).json({ error: 'Each percentage must be a whole number from 0 to 100.' });
      }
      allocation[pot] = value;
    }
    if (POTS.reduce((s, p) => s + allocation[p], 0) !== 100) {
      return res.status(400).json({ error: 'The percentages must add up to 100.' });
    }
    await store.setSetting('allocation', JSON.stringify(allocation));
    res.json(allocation);
  });

  // Pin a fixed USD->NGN rate, or pass null to go back to the live rate.
  app.put('/api/admin/rate', requireUser, requireAdmin, async (req, res) => {
    const { rate } = req.body ?? {};
    if (rate === null || rate === '') {
      await store.deleteSetting('ngn_rate_manual');
    } else {
      const value = Number(rate);
      if (!Number.isFinite(value) || value <= 0 || value > 1e7) {
        return res.status(400).json({ error: 'Enter a rate greater than zero.' });
      }
      await store.setSetting('ngn_rate_manual', String(value));
      await store.setSetting('ngn_rate_manual_at', new Date().toISOString());
    }
    res.json(await ngnRate());
  });

  const loadMember = async (req, res, next) => {
    const member = await store.getUser(req.params.id);
    if (!member) return res.status(404).json({ error: 'Member not found.' });
    req.member = member;
    next();
  };

  // Forgotten password: wipe credentials and issue a fresh invite link.
  app.post('/api/admin/members/:id/reset', requireUser, requireAdmin, loadMember, async (req, res) => {
    if (req.member.id === req.user.id) return res.status(400).json({ error: 'You cannot reset your own account here.' });
    const token = auth.randomToken();
    await store.updateUser(req.member.id, {
      username: null,
      passwordHash: null,
      inviteToken: token,
      status: 'invited',
      sessionVersion: (req.member.sessionVersion ?? 0) + 1,
    });
    res.json({ inviteToken: token });
  });

  app.patch('/api/admin/members/:id', requireUser, requireAdmin, loadMember, async (req, res) => {
    if (typeof req.body?.active !== 'boolean') return res.status(400).json({ error: 'Nothing to update.' });
    if (req.member.id === req.user.id) return res.status(400).json({ error: 'You cannot deactivate yourself.' });
    const status = req.body.active ? (req.member.passwordHash ? 'active' : 'invited') : 'deactivated';
    await store.updateUser(req.member.id, { status, sessionVersion: (req.member.sessionVersion ?? 0) + 1 });
    res.json({ ok: true });
  });

  app.put('/api/admin/members/:id/email', requireUser, requireAdmin, loadMember, async (req, res) => {
    const { email, error } = cleanEmail(req.body?.email);
    if (error) return res.status(400).json({ error });
    await store.updateUser(req.member.id, { email });
    res.json({ email });
  });

  // The admin records income (or spending) on a member's account.
  app.post('/api/admin/members/:id/transactions', requireUser, requireAdmin, loadMember, async (req, res) => {
    const tx = await recordTransaction(req.member, req.body, res);
    if (!tx?.id) return;
    if (tx.type === 'income' && req.member.role !== 'admin') await checkIncentives(req.member.id);
    // Tell the admin whether the member's phone got the notification.
    let notified = null;
    if (req.member.id !== req.user.id) {
      const amount = formatMoney(tx.amountCents, 'USD');
      const reached = await pushTo([req.member.id], {
        title: tx.type === 'income' ? 'Income recorded 💰' : 'Spending recorded',
        body: tx.type === 'income'
          ? `${amount} (${tx.category}) was added to your account and split into your pots.`
          : `${amount} (${tx.category}) was recorded from your ${POT_LABELS[tx.pot] ?? 'Personal'} pot.`,
        url: '/#/',
      });
      notified = reached.has(req.member.id);
    }
    res.status(201).json({ id: tx.id, notified, pushEnabled: pusher.enabled });
  });

  app.delete('/api/admin/members/:id/transactions/:txId', requireUser, requireAdmin, loadMember, async (req, res) => {
    await removeTransaction(req.member, req.params.txId, res);
  });

  app.get('/api/admin/members/:id/dashboard', requireUser, requireAdmin, loadMember, async (req, res) => {
    const month = monthParam(req, res);
    if (!month) return;
    const m = req.member;
    res.json({
      member: {
        ...publicUser(m),
        status: m.status,
        lastLoginAt: m.lastLoginAt,
      },
      ...(await dashboardFor(store, m.id, month)),
    });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use('/api', (err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ error: err.expose ? err.message : 'Something went wrong. Please try again.' });
  });

  // --- frontend -----------------------------------------------------------
  // On Vercel the public/ folder is served by the CDN; this covers local runs.

  const publicDir = path.join(__dirname, '..', 'public');
  app.use(express.static(publicDir));
  app.get('/{*splat}', (req, res) => res.sendFile(path.join(publicDir, 'index.html')));

  return app;
}

module.exports = { createApp };
