const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/routes');
const { MemoryStore } = require('../src/store/memory');
const { NotionStore } = require('../src/store/notion');
const { createFakeNotionClient } = require('./fake-notion');

const IDS = { membersId: 'ds-members', transactionsId: 'ds-transactions', settingsId: 'ds-settings', requestsId: 'ds-requests', scoutingId: 'ds-scouting', goalsId: 'ds-goals', devicesId: 'ds-devices', libraryId: 'ds-library', readingId: 'ds-reading' };
const STORES = {
  memory: () => new MemoryStore(),
  notion: () => new NotionStore({ ...IDS, client: createFakeNotionClient(IDS) }),
  // A Notion connection that may not add columns: the checklist extras still work.
  'notion-no-columns': () => new NotionStore({ ...IDS, client: createFakeNotionClient(IDS, { denySchemaChanges: true }) }),
};

// Every scenario runs against both storage backends.
function scenario(name, fn) {
  for (const [kind, makeStore] of Object.entries(STORES)) {
    test(`[${kind}] ${name}`, (t) => fn(t, makeStore));
  }
}

async function startServer(makeStore, { fetchLiveRate = async () => 1500, notifier, pusher, cronSecret, blob, clock, fetchVideoInfo = async () => null, podcastPlan = [] } = {}) {
  const app = createApp(makeStore(), { sessionSecret: 'test-secret', fetchLiveRate, cronSecret, ...(notifier ? { notifier } : {}), ...(pusher ? { pusher } : {}), blob: blob || { enabled: false }, reminderGapMs: 0, fetchVideoInfo, podcastPlan, ...(clock ? { clock } : {}) });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => server.close() };
}

// Minimal cookie-keeping client, one per simulated browser.
function client(base) {
  let cookie = '';
  const call = async (path, { method = 'GET', body, csrf = true } = {}) => {
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };
    if (csrf) headers['X-Requested-With'] = 'prime-money';
    const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  call.cookie = async () => cookie;
  return call;
}

// Raw request with the same cookie jar trick, for file uploads/downloads.
async function rawFetch(base, cookieClient, path, init = {}) {
  const cookie = await cookieClient.cookie();
  return fetch(base + path, { redirect: 'manual', ...init, headers: { Cookie: cookie, 'X-Requested-With': 'prime-money', ...(init.headers || {}) } });
}

scenario('admin setup, member invite, personal data and central view', async (t, makeStore) => {
  const { base, close } = await startServer(makeStore);
  t.after(close);

  const admin = client(base);
  assert.equal((await admin('/api/state')).body.setupNeeded, true);

  let r = await admin('/api/setup', {
    method: 'POST',
    body: { teamName: 'Prime', currency: 'NGN', displayName: 'Boss', username: 'boss', password: 'supersecret' },
  });
  assert.equal(r.status, 201);
  assert.equal((await admin('/api/state')).body.user.role, 'admin');

  // Setup cannot be repeated.
  r = await client(base)('/api/setup', {
    method: 'POST',
    body: { displayName: 'X', username: 'hacker', password: 'supersecret' },
  });
  assert.equal(r.status, 409);

  // Invite a member; they claim it with their own username/password.
  r = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ada' } });
  assert.equal(r.status, 201);
  const token = r.body.inviteToken;

  const ada = client(base);
  assert.equal((await ada(`/api/invite/${token}`)).body.displayName, 'Ada');
  r = await ada(`/api/invite/${token}`, { method: 'POST', body: { username: 'ada', password: 'short' } });
  assert.equal(r.status, 400);
  r = await ada(`/api/invite/${token}`, { method: 'POST', body: { username: 'ada', password: 'adapassword' } });
  assert.equal(r.status, 201);
  // Invite link is single-use.
  assert.equal((await client(base)(`/api/invite/${token}`)).status, 404);

  // Member cannot reach admin endpoints.
  assert.equal((await ada('/api/admin/overview')).status, 403);

  // Members can't record money themselves; the admin records it on their account.
  const month = new Date().toISOString().slice(0, 7);
  r = await ada('/api/me/transactions', { method: 'POST', body: { type: 'income', amount: 5, category: 'Salary', date: `${month}-01` } });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /Request funds/);
  const adaId = await memberId(admin, 'ada');
  assert.equal((await ada(`/api/admin/members/${adaId}/transactions`, { method: 'POST', body: { type: 'income', amount: 5, category: 'Salary', date: `${month}-01` } })).status, 403);
  r = await admin(`/api/admin/members/${adaId}/transactions`, { method: 'POST', body: { type: 'income', amount: '1500.50', category: 'Salary', date: `${month}-01` } });
  assert.equal(r.status, 201);
  await admin(`/api/admin/members/${adaId}/transactions`, { method: 'POST', body: { type: 'expense', amount: 200, category: 'Food', date: `${month}-02` } });
  r = await ada(`/api/me/dashboard?month=${month}`);
  assert.deepEqual([r.body.summary.income, r.body.summary.expense, r.body.summary.balance], [150050, 20000, 130050]);

  // Admin sees it centrally; admin's own dashboard stays separate.
  r = await admin(`/api/admin/overview?month=${month}`);
  const row = r.body.members.find((m) => m.username === 'ada');
  assert.equal(row.balance, 130050);
  assert.equal(r.body.team.balance, 130050);
  assert.equal((await admin(`/api/me/dashboard?month=${month}`)).body.summary.balance, 0);

  // Fresh login works with the chosen credentials.
  const ada2 = client(base);
  assert.equal((await ada2('/api/login', { method: 'POST', body: { username: 'ada', password: 'wrongpass' } })).status, 401);
  assert.equal((await ada2('/api/login', { method: 'POST', body: { username: 'ADA', password: 'adapassword' } })).status, 200);
  assert.equal((await ada2(`/api/me/dashboard?month=${month}`)).body.transactions.length, 2);
});

scenario('members cannot touch each other\'s data; reset and deactivate work', async (t, makeStore) => {
  const { base, close } = await startServer(makeStore);
  t.after(close);
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { displayName: 'Boss', username: 'boss', password: 'supersecret' } });

  const join = async (name) => {
    const { body } = await admin('/api/admin/members', { method: 'POST', body: { displayName: name } });
    const c = client(base);
    await c(`/api/invite/${body.inviteToken}`, { method: 'POST', body: { username: name.toLowerCase(), password: 'password123' } });
    return c;
  };
  const ada = await join('Ada');
  const ben = await join('Ben');

  const adaId = await memberId(admin, 'ada');
  const benId = await memberId(admin, 'ben');
  const { body } = await admin(`/api/admin/members/${adaId}/transactions`, { method: 'POST', body: { type: 'expense', amount: 5, category: 'Food', date: '2026-01-05' } });
  assert.equal((await ben(`/api/me/transactions/${body.id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await ada(`/api/me/transactions/${body.id}`, { method: 'DELETE' })).status, 403); // members can't delete either
  assert.equal((await admin(`/api/admin/members/${benId}/transactions/${body.id}`, { method: 'DELETE' })).status, 404); // wrong member
  assert.equal((await ben('/api/me/dashboard?month=2026-01')).body.transactions.length, 0);
  assert.equal((await ada('/api/me/dashboard?month=2026-01')).body.transactions.length, 1);
  const { body: extra } = await admin(`/api/admin/members/${adaId}/transactions`, { method: 'POST', body: { type: 'income', amount: 9, category: 'Gift', date: '2026-01-06' } });
  assert.equal((await admin(`/api/admin/members/${adaId}/transactions/${extra.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await ada('/api/me/dashboard?month=2026-01')).body.transactions.length, 1);

  // Mutations without the CSRF header are rejected.
  assert.equal((await ada('/api/me/transactions', { method: 'POST', csrf: false, body: {} })).status, 403);

  // Username must be unique.
  const { body: inv } = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ada 2' } });
  assert.equal((await client(base)(`/api/invite/${inv.inviteToken}`, { method: 'POST', body: { username: 'Ada', password: 'password123' } })).status, 409);

  // Reset logs Ada out and lets her pick new credentials, keeping her data.
  const { body: reset } = await admin(`/api/admin/members/${adaId}/reset`, { method: 'POST' });
  assert.equal((await ada('/api/me/dashboard')).status, 401);
  const ada2 = client(base);
  await ada2(`/api/invite/${reset.inviteToken}`, { method: 'POST', body: { username: 'ada.o', password: 'newpassword' } });
  assert.equal((await ada2('/api/me/dashboard?month=2026-01')).body.transactions.length, 1);

  // Deactivated members cannot log in.
  await admin(`/api/admin/members/${adaId}`, { method: 'PATCH', body: { active: false } });
  assert.equal((await ada2('/api/me/dashboard')).status, 401);
  assert.equal((await client(base)('/api/login', { method: 'POST', body: { username: 'ada.o', password: 'newpassword' } })).status, 403);
});

scenario('amounts are stored in USD; naira entries convert at the current rate', async (t, makeStore) => {
  let liveRate = 1500;
  const { base, close } = await startServer(makeStore, { fetchLiveRate: async () => liveRate });
  t.after(close);
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { displayName: 'Boss', username: 'boss', password: 'supersecret' } });

  let state = (await admin('/api/state')).body;
  assert.equal(state.baseCurrency, 'USD');
  assert.equal(state.rates.NGN.rate, 1500);
  assert.equal(state.rates.NGN.source, 'live');

  await admin('/api/me/transactions', { method: 'POST', body: { type: 'income', amount: 100, currency: 'USD', category: 'Salary', date: '2026-03-01' } });
  await admin('/api/me/transactions', { method: 'POST', body: { type: 'expense', amount: 30000, currency: 'NGN', category: 'Food', date: '2026-03-02' } });
  const txs = (await admin('/api/me/dashboard?month=2026-03')).body.transactions;
  const food = txs.find((x) => x.category === 'Food');
  assert.deepEqual([food.amount, food.originalCurrency, food.originalAmount], [2000, 'NGN', 3000000]);
  assert.equal((await admin('/api/me/dashboard?month=2026-03')).body.summary.balance, 8000);

  // Admin can pin a rate, and clear it to go back to live.
  let r = await admin('/api/admin/rate', { method: 'PUT', body: { rate: 1600 } });
  assert.deepEqual([r.body.rate, r.body.source], [1600, 'manual']);
  r = await admin('/api/admin/rate', { method: 'PUT', body: { rate: null } });
  assert.deepEqual([r.body.rate, r.body.source], [1500, 'live']);

  // Members cannot change the rate.
  const { body: inv } = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ada' } });
  const ada = client(base);
  await ada(`/api/invite/${inv.inviteToken}`, { method: 'POST', body: { username: 'ada', password: 'password123' } });
  assert.equal((await ada('/api/admin/rate', { method: 'PUT', body: { rate: 1 } })).status, 403);
  assert.equal((await admin('/api/me/transactions', { method: 'POST', body: { type: 'income', amount: 5, currency: 'EUR', category: 'Gift', date: '2026-03-01' } })).status, 400);
});

scenario('login is throttled after repeated failures', async (t, makeStore) => {
  const { base, close } = await startServer(makeStore);
  t.after(close);
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { displayName: 'Boss', username: 'boss', password: 'supersecret' } });
  const c = client(base);
  for (let i = 0; i < 8; i++) {
    assert.equal((await c('/api/login', { method: 'POST', body: { username: 'boss', password: 'nope' } })).status, 401);
  }
  assert.equal((await c('/api/login', { method: 'POST', body: { username: 'boss', password: 'supersecret' } })).status, 429);
});

scenario('income is split into pots; fund requests are approved or declined by the admin', async (t, makeStore) => {
  const { base, close } = await startServer(makeStore);
  t.after(close);
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { displayName: 'Boss', username: 'boss', password: 'supersecret' } });
  const { body: inv } = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ada' } });
  const ada = client(base);
  await ada(`/api/invite/${inv.inviteToken}`, { method: 'POST', body: { username: 'ada', password: 'password123' } });

  // $1,000 income -> 30/30/20/20 split; a $50 expense comes out of personal by default.
  const adaTx = `/api/admin/members/${await memberId(admin, 'ada')}/transactions`;
  await admin(adaTx, { method: 'POST', body: { type: 'income', amount: 1000, category: 'Salary', date: '2026-04-01' } });
  await admin(adaTx, { method: 'POST', body: { type: 'expense', amount: 50, category: 'Food', date: '2026-04-02' } });
  await admin(adaTx, { method: 'POST', body: { type: 'expense', amount: 20, category: 'Transport', date: '2026-04-02', pot: 'business' } });
  let pots = (await ada('/api/me/dashboard?month=2026-04')).body.pots;
  const avail = (list) => Object.fromEntries(list.map((p) => [p.pot, p.available]));
  assert.deepEqual(avail(pots), { business: 28000, personal: 25000, savings: 20000, investment: 20000 });

  // Invalid requests are rejected.
  const bank = { bankName: 'GTBank', accountNumber: '0123456789', accountName: 'Ada Obi' };
  let r = await ada('/api/me/requests', { method: 'POST', body: { pot: 'business', items: [], ...bank } });
  assert.equal(r.status, 400);
  r = await ada('/api/me/requests', { method: 'POST', body: { pot: 'business', items: [{ name: 'Laptop', price: 100 }], ...bank, accountNumber: '12' } });
  assert.equal(r.status, 400);

  // A valid request with an itemised breakdown.
  r = await ada('/api/me/requests', {
    method: 'POST',
    body: { pot: 'business', items: [{ name: 'Laptop', price: '150' }, { name: 'Mouse', price: 25.5 }], reason: 'Work kit', ...bank },
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.amount, 17550);
  assert.equal(r.body.title, 'Laptop + 1 more');
  const laptopId = r.body.id;

  // Admin is notified (pending count) and sees details plus the pot balance.
  assert.equal((await admin('/api/state')).body.pendingRequests, 1);
  assert.equal((await ada('/api/state')).body.pendingRequests, undefined);
  let list = (await admin('/api/admin/requests')).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].member.username, 'ada');
  assert.equal(list[0].accountNumber, '0123456789');
  assert.equal(list[0].potAvailable, 28000);
  assert.equal(list[0].items.length, 2);

  // Members cannot decide requests.
  assert.equal((await ada(`/api/admin/requests/${laptopId}/decision`, { method: 'POST', body: { decision: 'approve' } })).status, 403);

  // Approve: money leaves the business pot and shows as an expense.
  r = await admin(`/api/admin/requests/${laptopId}/decision`, { method: 'POST', body: { decision: 'approve', note: 'Sent today' } });
  assert.equal(r.status, 200);
  assert.equal((await admin(`/api/admin/requests/${laptopId}/decision`, { method: 'POST', body: { decision: 'decline' } })).status, 409);
  pots = (await ada('/api/me/dashboard?month=2026-04')).body.pots;
  assert.equal(avail(pots).business, 28000 - 17550);
  const mine = (await ada('/api/me/requests')).body;
  assert.deepEqual([mine[0].status, mine[0].adminNote], ['approved', 'Sent today']);
  const month = new Date().toISOString().slice(0, 7);
  const txs = (await ada(`/api/me/dashboard?month=${month}`)).body.transactions;
  const payout = txs.find((x) => x.category === 'Fund request');
  assert.deepEqual([payout.amount, payout.pot], [17550, 'business']);
  // The payout entry cannot be deleted, not even by the admin.
  assert.equal((await admin(`${adaTx}/${payout.id}`, { method: 'DELETE' })).status, 400);

  // Decline another; cancel a third while pending.
  r = await ada('/api/me/requests', { method: 'POST', body: { pot: 'savings', items: [{ name: 'Phone', price: 300 }], ...bank } });
  await admin(`/api/admin/requests/${r.body.id}/decision`, { method: 'POST', body: { decision: 'decline', note: 'Not now' } });
  assert.equal(avail((await ada('/api/me/dashboard?month=2026-04')).body.pots).savings, 20000);
  r = await ada('/api/me/requests', { method: 'POST', body: { pot: 'personal', items: [{ name: 'Shoes', price: 40 }], ...bank } });
  assert.equal((await ada(`/api/me/requests/${r.body.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await admin('/api/state')).body.pendingRequests, 0);

  // Admin can change the split; it must add up to 100.
  assert.equal((await admin('/api/admin/allocation', { method: 'PUT', body: { business: 50, personal: 30, savings: 20, investment: 20 } })).status, 400);
  assert.equal((await admin('/api/admin/allocation', { method: 'PUT', body: { business: 40, personal: 30, savings: 20, investment: 10 } })).status, 200);
  assert.equal((await ada('/api/state')).body.allocation.business, 40);
});

scenario('the admin gets an email when a member requests funds', async (t, makeStore) => {
  const sent = [];
  let failNext = false;
  const notifier = {
    enabled: true,
    async send(msg) {
      if (failNext) throw new Error('mail server down');
      sent.push(msg);
      return { sent: true };
    },
  };
  const { base, close } = await startServer(makeStore, { notifier });
  t.after(close);
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { teamName: 'Prime Team', displayName: 'Boss', username: 'boss', password: 'supersecret' } });
  const { body: inv } = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ada Obi' } });
  const ada = client(base);
  await ada(`/api/invite/${inv.inviteToken}`, { method: 'POST', body: { username: 'ada', password: 'password123' } });
  const request = { pot: 'business', items: [{ name: 'Laptop <Pro>', price: 500 }], reason: 'Work', bankName: 'GTBank', accountNumber: '0123456789', accountName: 'Ada Obi' };

  // No address saved yet: nothing is sent, the request still goes through.
  assert.equal((await ada('/api/me/requests', { method: 'POST', body: request })).status, 201);
  assert.equal(sent.length, 0);

  assert.equal((await admin('/api/admin/notify-email', { method: 'PUT', body: { email: 'not-an-email' } })).status, 400);
  assert.equal((await ada('/api/admin/notify-email', { method: 'PUT', body: { email: 'x@y.com' } })).status, 403);
  await admin('/api/admin/notify-email', { method: 'PUT', body: { email: 'boss@example.com' } });
  const state = (await admin('/api/state')).body;
  assert.deepEqual([state.notifyEmail, state.emailEnabled], ['boss@example.com', true]);
  assert.equal((await ada('/api/state')).body.notifyEmail, undefined);

  assert.equal((await ada('/api/me/requests', { method: 'POST', body: request })).status, 201);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'boss@example.com');
  assert.equal(sent[0].subject, 'New fund request: $500.00 from Ada Obi');
  assert.match(sent[0].html, /Laptop &lt;Pro&gt;/); // user text is escaped
  assert.match(sent[0].html, /0123456789/);
  assert.match(sent[0].text, /\/#\/requests/);

  // A failing email service does not block the request.
  failNext = true;
  assert.equal((await ada('/api/me/requests', { method: 'POST', body: request })).status, 201);
  failNext = false;

  // Test email button.
  assert.equal((await admin('/api/admin/notify-email/test', { method: 'POST' })).status, 200);
  assert.equal(sent.at(-1).subject, 'Prime Team: test notification');
});

scenario('the admin can request funds too', async (t, makeStore) => {
  const { base, close } = await startServer(makeStore);
  t.after(close);
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { displayName: 'Boss', username: 'boss', password: 'supersecret' } });
  const r = await admin('/api/me/requests', {
    method: 'POST',
    body: { pot: 'personal', items: [{ name: 'Rent', price: 200 }], bankName: 'Access', accountNumber: '1234567890', accountName: 'Boss' },
  });
  assert.equal(r.status, 201);
  const list = (await admin('/api/admin/requests')).body;
  assert.equal(list[0].member.username, 'boss');
});

scenario('the admin attaches a payment receipt that the member can view', async (t, makeStore) => {
  const { base, close } = await startServer(makeStore);
  t.after(close);
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { displayName: 'Boss', username: 'boss', password: 'supersecret' } });
  const join = async (name) => {
    const { body } = await admin('/api/admin/members', { method: 'POST', body: { displayName: name } });
    const c = client(base);
    await c(`/api/invite/${body.inviteToken}`, { method: 'POST', body: { username: name.toLowerCase(), password: 'password123' } });
    return c;
  };
  const ada = await join('Ada');
  const ben = await join('Ben');
  const { body: req } = await ada('/api/me/requests', {
    method: 'POST',
    body: { pot: 'business', items: [{ name: 'Laptop', price: 100 }], bankName: 'GTBank', accountNumber: '0123456789', accountName: 'Ada' },
  });
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const upload = (who, type = 'image/png', body = png) =>
    rawFetch(base, who, `/api/admin/requests/${req.id}/receipt`, { method: 'POST', body, headers: { 'Content-Type': type, 'X-Filename': encodeURIComponent('GTB transfer.png') } });

  // Not before approval, not by members, not other file types.
  assert.equal((await upload(admin)).status, 400);
  await admin(`/api/admin/requests/${req.id}/decision`, { method: 'POST', body: { decision: 'approve' } });
  assert.equal((await upload(ada)).status, 403);
  assert.equal((await upload(admin, 'text/html', Buffer.from('<script>'))).status, 400);

  const res = await upload(admin);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).receipt.name, 'GTB transfer.png');

  // The member sees it attached and can open it; other members cannot.
  const mine = (await ada('/api/me/requests')).body;
  assert.equal(mine[0].receipt.name, 'GTB transfer.png');
  const view = await rawFetch(base, ada, `/api/requests/${req.id}/receipt`);
  if (view.status === 302) {
    assert.match(view.headers.get('location'), /^https:\/\/files\.example\//);
  } else {
    assert.equal(view.status, 200);
    assert.equal(view.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await view.arrayBuffer()), png);
  }
  assert.equal((await rawFetch(base, ben, `/api/requests/${req.id}/receipt`)).status, 404);
  assert.ok([200, 302].includes((await rawFetch(base, admin, `/api/requests/${req.id}/receipt`)).status));
});

scenario('the admin posts announcements that every member sees', async (t, makeStore) => {
  const { base, close } = await startServer(makeStore);
  t.after(close);
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { displayName: 'Boss', username: 'boss', password: 'supersecret' } });
  const { body: inv } = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ada' } });
  const ada = client(base);
  await ada(`/api/invite/${inv.inviteToken}`, { method: 'POST', body: { username: 'ada', password: 'password123' } });

  assert.deepEqual((await ada('/api/state')).body.announcements, []);
  assert.equal((await admin('/api/admin/announcements', { method: 'POST', body: { message: '' } })).status, 400);
  assert.equal((await admin('/api/admin/announcements', { method: 'POST', body: { message: 'x', level: 'party' } })).status, 400);
  assert.equal((await ada('/api/admin/announcements', { method: 'POST', body: { message: 'hi' } })).status, 403);

  const { body: a1 } = await admin('/api/admin/announcements', { method: 'POST', body: { message: 'Salaries go out Friday', level: 'good news' } });
  await admin('/api/admin/announcements', { method: 'POST', body: { message: 'Submit receipts by the 5th', level: 'important' } });
  // Team settings are unaffected by announcement rows.
  await admin('/api/admin/allocation', { method: 'PUT', body: { business: 40, personal: 30, savings: 20, investment: 10 } });

  const seen = (await ada('/api/state')).body;
  assert.equal(seen.announcements.length, 2);
  assert.deepEqual(seen.announcements.map((a) => a.level).sort(), ['good news', 'important']);
  assert.equal(seen.allocation.business, 40);
  assert.equal((await client(base)('/api/state')).body.announcements.length, 0); // not shown when signed out

  assert.equal((await ada(`/api/admin/announcements/${a1.id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await admin(`/api/admin/announcements/${a1.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await admin(`/api/admin/announcements/${a1.id}`, { method: 'DELETE' })).status, 404);
  assert.deepEqual((await ada('/api/state')).body.announcements.map((a) => a.message), ['Submit receipts by the 5th']);

  // A message for one person only: Ada sees it, Ben doesn't.
  const { body: inv2 } = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ben' } });
  const ben = client(base);
  await ben(`/api/invite/${inv2.inviteToken}`, { method: 'POST', body: { username: 'ben', password: 'password123' } });
  const adaId = (await ada('/api/state')).body.user.id;
  const bossId = (await admin('/api/state')).body.user.id;
  assert.equal((await admin('/api/admin/announcements', { method: 'POST', body: { message: 'x', to: 'nobody' } })).status, 400);
  assert.equal((await admin('/api/admin/announcements', { method: 'POST', body: { message: 'x', to: bossId } })).status, 400);
  const { body: dm } = await admin('/api/admin/announcements', { method: 'POST', body: { message: 'Ada, see me after the call', level: 'important', to: adaId } });
  assert.equal(dm.to, adaId);
  const adaSees = (await ada('/api/state')).body.announcements;
  assert.deepEqual(adaSees.map((a) => [a.message, a.to]), [['Ada, see me after the call', adaId], ['Submit receipts by the 5th', null]]);
  assert.deepEqual((await ben('/api/state')).body.announcements.map((a) => a.message), ['Submit receipts by the 5th']);
  assert.equal((await admin('/api/state')).body.announcements.length, 2); // the admin sees everything they sent
  assert.equal((await admin(`/api/admin/announcements/${dm.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await ada('/api/state')).body.announcements.length, 1);
});

scenario('members get emails when their request is approved, paid or declined', async (t, makeStore) => {
  const sent = [];
  const notifier = { enabled: true, canEmailAnyone: true, async send(msg) { sent.push(msg); return { sent: true }; } };
  const { base, close } = await startServer(makeStore, { notifier });
  t.after(close);
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { teamName: 'Prime Team', displayName: 'Boss', username: 'boss', password: 'supersecret' } });
  const { body: inv } = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ada Obi' } });
  const ada = client(base);

  // Email can be given when signing up; bad addresses are refused.
  assert.equal((await ada(`/api/invite/${inv.inviteToken}`, { method: 'POST', body: { username: 'ada', password: 'password123', email: 'nope' } })).status, 400);
  assert.equal((await ada(`/api/invite/${inv.inviteToken}`, { method: 'POST', body: { username: 'ada', password: 'password123', email: 'Ada@Example.com' } })).status, 201);
  assert.equal((await ada('/api/state')).body.user.email, 'ada@example.com');
  assert.equal((await admin('/api/state')).body.memberEmailsEnabled, true);

  const ask = (name) =>
    ada('/api/me/requests', { method: 'POST', body: { pot: 'business', items: [{ name, price: 100 }], bankName: 'GTBank', accountNumber: '0123456789', accountName: 'Ada Obi' } });

  // Approve without a receipt -> "approved" email with the admin's note.
  let { body: r } = await ask('Laptop');
  sent.length = 0;
  await admin(`/api/admin/requests/${r.id}/decision`, { method: 'POST', body: { decision: 'approve', note: 'Sending today' } });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'ada@example.com');
  assert.match(sent[0].subject, /^Approved: your request for \$100\.00/);
  assert.match(sent[0].html, /Sending today/);

  // Attaching the receipt later -> "paid" email.
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  await rawFetch(base, admin, `/api/admin/requests/${r.id}/receipt`, { method: 'POST', body: png, headers: { 'Content-Type': 'image/png' } });
  assert.equal(sent.length, 2);
  assert.match(sent[1].subject, /^Paid:/);

  // Approve with a receipt in one go -> only the "paid" email.
  ({ body: r } = await ask('Chair'));
  sent.length = 0;
  await admin(`/api/admin/requests/${r.id}/decision`, { method: 'POST', body: { decision: 'approve', receiptFollows: true } });
  assert.equal(sent.length, 0);
  await rawFetch(base, admin, `/api/admin/requests/${r.id}/receipt`, { method: 'POST', body: png, headers: { 'Content-Type': 'image/png' } });
  assert.deepEqual(sent.map((m) => m.subject.split(':')[0]), ['Paid']);

  // Decline -> "declined" email with the reason.
  ({ body: r } = await ask('Phone'));
  sent.length = 0;
  await admin(`/api/admin/requests/${r.id}/decision`, { method: 'POST', body: { decision: 'decline', note: 'Not this month' } });
  assert.match(sent[0].subject, /^Declined:/);
  assert.match(sent[0].text, /Not this month/);

  // Members can change or clear their email; the admin can set it too.
  assert.equal((await ada('/api/me/email', { method: 'PUT', body: { email: 'bad' } })).status, 400);
  await ada('/api/me/email', { method: 'PUT', body: { email: '' } });
  ({ body: r } = await ask('Desk'));
  sent.length = 0;
  await admin(`/api/admin/requests/${r.id}/decision`, { method: 'POST', body: { decision: 'decline' } });
  assert.equal(sent.length, 0); // no address, no email
  const adaId = (await ada('/api/state')).body.user.id;
  assert.equal((await ada(`/api/admin/members/${adaId}/email`, { method: 'PUT', body: { email: 'x@y.co' } })).status, 403);
  await admin(`/api/admin/members/${adaId}/email`, { method: 'PUT', body: { email: 'ada.obi@example.com' } });
  assert.equal((await admin(`/api/admin/members/${adaId}/dashboard`)).body.member.email, 'ada.obi@example.com');
});

const teamDay = (offset = 0) => {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
  return new Date(Date.parse(`${d}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
};

// A member's id, looked up by the admin.
const memberId = async (admin, username) =>
  (await admin(`/api/admin/overview?month=${new Date().toISOString().slice(0, 7)}`)).body.members.find((m) => m.username === username).id;

async function teamWithMember(base) {
  const admin = client(base);
  await admin('/api/setup', { method: 'POST', body: { teamName: 'Prime Team', displayName: 'Boss', username: 'boss', password: 'supersecret' } });
  const { body: inv } = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ada Obi' } });
  const ada = client(base);
  await ada(`/api/invite/${inv.inviteToken}`, { method: 'POST', body: { username: 'ada', password: 'password123', email: 'ada@example.com' } });
  return { admin, ada };
}

scenario('members log daily scouting; the admin sees the board; reminders go to those who have not logged', async (t, makeStore) => {
  const sent = [];
  const notifier = { enabled: true, canEmailAnyone: true, async send(m) { sent.push(m); return { sent: true }; } };
  const { base, close } = await startServer(makeStore, { notifier, cronSecret: 'cron-test' });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const today = teamDay();
  const yesterday = teamDay(-1);

  // Validation
  assert.equal((await ada(`/api/me/scouting/${teamDay(-5)}`, { method: 'PUT', body: { dms: 1 } })).status, 400);
  assert.equal((await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { dms: -1 } })).status, 400);
  assert.equal((await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { dms: 3, podcasts: [{ title: 'Diary of a CEO' }] } })).status, 400);

  // Reminder before logging: Ada gets one, the admin does not.
  assert.equal((await client(base)('/api/cron/scouting-reminder')).status, 401);
  let r = await rawFetch(base, client(base), '/api/cron/scouting-reminder', { headers: { Authorization: 'Bearer cron-test' } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).reminded, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'ada@example.com');

  // Log yesterday and today; saving the same day again updates it.
  await ada(`/api/me/scouting/${yesterday}`, { method: 'PUT', body: { dms: 10, posts: 1, engagements: 20 } });
  await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { dms: 5, posts: 0, engagements: 5 } });
  const long = 'x'.repeat(1400);
  let res = await ada(`/api/me/scouting/${today}`, {
    method: 'PUT',
    body: { dms: '25', posts: 2, engagements: 40, responses: '4', optimised: true, orders: 'incoming', podcasts: [{ title: 'Diary of a CEO', speaker: 'Steven Bartlett', lesson: 'Consistency beats talent' }, { title: 'My First Million', speaker: '', lesson: long }] },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.entries.length, 2);
  assert.equal(res.body.streak, 2);
  assert.deepEqual([res.body.week.dms, res.body.week.posts, res.body.week.engagements, res.body.week.podcasts], [35, 3, 60, 2]);
  const todayEntry = res.body.entries.find((e) => e.date === today);
  assert.equal(todayEntry.podcasts[1].lesson.length, 1400); // long notes survive storage
  assert.deepEqual([todayEntry.responses, todayEntry.optimised, todayEntry.orders], [4, true, 'incoming']);
  assert.equal(res.body.entries.find((e) => e.date === yesterday).optimised, false);
  assert.equal(res.body.week.responses, 4);
  assert.equal((await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { dms: 1, responses: 'many' } })).status, 400);

  // No reminder once logged.
  sent.length = 0;
  r = await rawFetch(base, client(base), '/api/cron/scouting-reminder', { headers: { Authorization: 'Bearer cron-test' } });
  assert.equal((await r.json()).reminded, 0);
  assert.equal(sent.length, 0);

  // Admin board
  assert.equal((await ada('/api/admin/scouting')).status, 403);
  const board = (await admin('/api/admin/scouting')).body;
  const row = board.members.find((m) => m.username === 'ada');
  assert.equal(row.today.dms, 25);
  assert.deepEqual([row.today.responses, row.today.optimised, row.today.orders], [4, true, 'incoming']);
  assert.equal(row.streak, 2);
  assert.equal(board.members.find((m) => m.username === 'boss'), undefined); // the admin isn't a scout
  const hist = (await admin(`/api/admin/members/${row.id}/scouting`)).body;
  assert.equal(hist.entries[0].podcasts[0].speaker, 'Steven Bartlett');
});

scenario('monthly goals: add (not edit/delete), tick off, carry over, admin sees and comments', async (t, makeStore) => {
  const sent = [];
  const notifier = { enabled: true, canEmailAnyone: true, async send(m) { sent.push(m); return { sent: true }; } };
  const { base, close } = await startServer(makeStore, { notifier });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  await admin('/api/admin/notify-email', { method: 'PUT', body: { email: 'boss@example.com' } });
  const month = teamDay().slice(0, 7);

  assert.equal((await ada('/api/me/goals', { method: 'POST', body: { month, goals: [] } })).status, 400);
  assert.equal((await ada('/api/me/goals', { method: 'POST', body: { month: '2020-01', goals: ['x'] } })).status, 400);

  sent.length = 0;
  let res = await ada('/api/me/goals', { method: 'POST', body: { month, goals: ['Close 3 clients', '  ', 'Post daily'] } });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.goals.map((g) => g.text), ['Close 3 clients', 'Post daily']);
  assert.equal(sent.length, 1); // admin told
  assert.equal(sent[0].to, 'boss@example.com');
  assert.match(sent[0].subject, /Ada Obi sent 2 goals/);

  // Tick one off; nobody else can.
  const [g1] = res.body.goals;
  assert.equal((await admin(`/api/me/goals/${g1.id}`, { method: 'PATCH', body: { done: true } })).status, 404);
  assert.equal((await ada(`/api/me/goals/${g1.id}`, { method: 'PATCH', body: { done: true } })).status, 200);
  res = await ada(`/api/me/goals?month=${month}`);
  assert.equal(res.body.goals.find((g) => g.id === g1.id).done, true);
  assert.ok(res.body.goals.find((g) => g.id === g1.id).doneAt);

  // No edit or delete endpoints.
  assert.equal((await ada(`/api/me/goals/${g1.id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await ada(`/api/me/goals/${g1.id}`, { method: 'PATCH', body: { text: 'changed' } })).status, 400);

  // Next month: carry over the unfinished goal only, once.
  const next = (() => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); })();
  res = await ada(`/api/me/goals?month=${next}`);
  assert.equal(res.body.carryOver, 1);
  res = await ada('/api/me/goals/carry-over', { method: 'POST', body: { month: next } });
  assert.deepEqual(res.body.goals.map((g) => g.text), ['Post daily']);
  res = await ada('/api/me/goals/carry-over', { method: 'POST', body: { month: next } });
  assert.equal(res.body.goals.length, 1);

  // Admin view + comment (emailed to the member).
  const board = (await admin(`/api/admin/goals?month=${month}`)).body;
  const mine = board.members.find((m) => m.username === 'ada');
  assert.equal(mine.goals.length, 2);
  assert.equal(mine.goals.filter((g) => g.done).length, 1);
  sent.length = 0;
  assert.equal((await ada('/api/admin/goals/comment', { method: 'PUT', body: { userId: mine.id, month, comment: 'x' } })).status, 403);
  await admin('/api/admin/goals/comment', { method: 'PUT', body: { userId: mine.id, month, comment: 'Great start — push on the clients.' } });
  const withComment = (await ada(`/api/me/goals?month=${month}`)).body;
  assert.equal(withComment.comment, 'Great start — push on the clients.');
  assert.equal(withComment.commentBy, 'Boss');
  assert.ok(withComment.commentAt);
  assert.equal(sent[0].to, 'ada@example.com');
  // The latest comment comes with the app state so the dashboard can highlight it.
  const latest = (await ada('/api/state')).body.goalComment;
  assert.deepEqual([latest.month, latest.text, latest.by], [month, 'Great start — push on the clients.', 'Boss']);
  assert.equal((await admin('/api/state')).body.goalComment, undefined);
  // Clearing the comment removes it everywhere.
  await admin('/api/admin/goals/comment', { method: 'PUT', body: { userId: mine.id, month, comment: '' } });
  assert.equal((await ada('/api/state')).body.goalComment, null);
  assert.equal((await ada(`/api/me/goals?month=${month}`)).body.commentBy, '');
  // Goal comments don't leak into team settings.
  assert.equal((await ada('/api/state')).body.teamName, 'Prime Team');
});

scenario('daily scouting minimum (40 DMs, 2 posts by default) is tracked and adjustable', async (t, makeStore) => {
  const sent = [];
  const notifier = { enabled: true, canEmailAnyone: true, async send(m) { sent.push(m); return { sent: true }; } };
  const { base, close } = await startServer(makeStore, { notifier, cronSecret: 'c' });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const today = teamDay();

  assert.deepEqual((await ada('/api/state')).body.scoutingMinimum, { dms: 40, posts: 2, engagements: 40 });

  // Reminder mentions the minimum.
  await rawFetch(base, client(base), '/api/cron/scouting-reminder', { headers: { Authorization: 'Bearer c' } });
  assert.match(sent[0].html, /40 scouting DMs.*2 posts.*40 engagements/s);

  // Below minimum: saved, but flagged.
  await ada(`/api/me/scouting/${teamDay(-1)}`, { method: 'PUT', body: { dms: 45, posts: 5, engagements: 39 } }); // engagements short
  let res = await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { dms: 45, posts: 2, engagements: 40 } });
  assert.deepEqual(res.body.entries.map((e) => [e.date, e.metMinimum]), [[today, true], [teamDay(-1), false]]);
  assert.equal(res.body.week.metDays, 1);

  const board = (await admin('/api/admin/scouting')).body;
  assert.deepEqual(board.minimum, { dms: 40, posts: 2, engagements: 40 });
  assert.equal(board.members.find((m) => m.username === 'ada').today.metMinimum, true);

  // Admin changes it; members can't.
  assert.equal((await ada('/api/admin/scouting-minimum', { method: 'PUT', body: { dms: 1, posts: 0 } })).status, 403);
  assert.equal((await admin('/api/admin/scouting-minimum', { method: 'PUT', body: { dms: 50, posts: 'x' } })).status, 400);
  await admin('/api/admin/scouting-minimum', { method: 'PUT', body: { dms: 50, posts: 3, engagements: 20 } });
  res = await ada('/api/me/scouting');
  assert.deepEqual(res.body.minimum, { dms: 50, posts: 3, engagements: 20 });
  assert.equal(res.body.entries[0].metMinimum, false);
});

scenario('phone notifications: devices register, events reach the right people, dead devices are dropped', async (t, makeStore) => {
  const pushes = [];
  const dead = new Set();
  const pusher = {
    enabled: true,
    publicKey: 'test-public-key',
    async send(sub, payload) {
      if (dead.has(sub.endpoint)) throw Object.assign(new Error('Gone'), { statusCode: 410 });
      pushes.push({ endpoint: sub.endpoint, ...payload });
      return { sent: true };
    },
  };
  const { base, close } = await startServer(makeStore, { pusher, cronSecret: 'c' });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  const adaPhone = 'https://fcm.googleapis.com/fcm/send/ada-phone';
  const bossPhone = 'https://web.push.apple.com/boss-iphone';

  assert.equal((await ada('/api/state')).body.pushKey, 'test-public-key');
  // Only real push services are accepted.
  assert.equal((await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://evil.example/x', keys } } })).status, 400);
  assert.equal((await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: adaPhone, keys: { p256dh: 'x' } } } })).status, 400);
  assert.equal((await ada('/api/me/devices/test', { method: 'POST' })).status, 400); // nothing registered yet
  assert.equal((await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: adaPhone, keys }, label: 'Android' } })).status, 201);
  assert.equal((await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: adaPhone, keys }, label: 'Android' } })).status, 201); // re-register is fine
  assert.equal((await admin('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: bossPhone, keys } } })).status, 201);

  assert.equal((await ada('/api/me/devices/test', { method: 'POST' })).status, 200);
  assert.deepEqual(pushes.map((p) => p.endpoint), [adaPhone]); // one device, one push
  pushes.length = 0;

  // A fund request reaches the admin's phone; the decision reaches Ada's.
  const bank = { bankName: 'GTBank', accountNumber: '0123456789', accountName: 'Ada Obi' };
  // Income recorded by the admin reaches Ada's phone.
  await admin(`/api/admin/members/${await memberId(admin, 'ada')}/transactions`, { method: 'POST', body: { type: 'income', amount: 1000, category: 'Salary', date: teamDay() } });
  assert.deepEqual(pushes.map((p) => [p.endpoint, p.title]), [[adaPhone, 'Income recorded 💰']]);
  assert.match(pushes[0].body, /\$1,000\.00 \(Salary\) was added/);
  pushes.length = 0;
  const { body: request } = await ada('/api/me/requests', { method: 'POST', body: { pot: 'business', title: 'Laptop', items: [{ name: 'Laptop', price: 100 }], ...bank } });
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].endpoint, bossPhone);
  assert.match(pushes[0].body, /Ada Obi asked for \$100\.00 from Business/);
  assert.equal(pushes[0].url, '/#/requests');
  pushes.length = 0;
  await admin(`/api/admin/requests/${request.id}/decision`, { method: 'POST', body: { decision: 'decline', note: 'Not this month' } });
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].endpoint, adaPhone);
  assert.match(pushes[0].title, /declined/);
  pushes.length = 0;

  // Announcements reach everyone except the author.
  await admin('/api/admin/announcements', { method: 'POST', body: { level: 'important', message: 'Team call at 6pm' } });
  assert.deepEqual(pushes.map((p) => [p.endpoint, p.body]), [[adaPhone, 'Team call at 6pm']]);
  pushes.length = 0;
  // A private message goes to that person's phone only, with who it's from.
  await admin('/api/admin/announcements', { method: 'POST', body: { message: 'Well done this week', to: await memberId(admin, 'ada') } });
  assert.deepEqual(pushes.map((p) => [p.endpoint, p.title, p.body]), [[adaPhone, '💬 Message from Boss', 'Well done this week']]);
  pushes.length = 0;

  // Evening reminder: Ada hasn't logged, so her phone buzzes. Then her phone unsubscribes and is forgotten.
  let r = await rawFetch(base, client(base), '/api/cron/scouting-reminder', { headers: { Authorization: 'Bearer c' } });
  assert.equal((await r.json()).reminded, 1);
  assert.equal(pushes[0].endpoint, adaPhone);
  dead.add(adaPhone);
  r = await rawFetch(base, client(base), '/api/cron/scouting-reminder', { headers: { Authorization: 'Bearer c' } });
  assert.equal((await r.json()).reminded, 0);
  assert.equal((await ada('/api/me/devices/test', { method: 'POST' })).status, 400); // device was removed

  // When Ada logs scouting, the admin's phone hears about it straight away.
  pushes.length = 0;
  await ada(`/api/me/scouting/${teamDay()}`, { method: 'PUT', body: { dms: 20, posts: 1, engagements: 10, responses: 2 } });
  assert.deepEqual(pushes.map((p) => [p.endpoint, p.title]), [[bossPhone, '📝 Ada logged their daily metrics']]);
  assert.equal(pushes[0].body, '20 messages · 10 comments · 1 posts · 2 responses — below the minimum');
  assert.match(pushes[0].url, /^\/#\/scouting\//);
  const tag = pushes[0].tag;
  pushes.length = 0;
  await ada(`/api/me/scouting/${teamDay()}`, { method: 'PUT', body: { dms: 42, posts: 3, engagements: 40, responses: 4, optimised: true, orders: 'incoming', podcasts: [{ title: 'Beat procrastination', speaker: 'Myron Golden', lesson: 'Change how you see the pain.' }] } });
  assert.equal(pushes[0].title, '✅ Ada updated their daily metrics');
  assert.equal(pushes[0].body, '42 messages · 40 comments · 3 posts · 4 responses · 1 podcast · optimised ✓ · orders: incoming — minimum met');
  assert.equal(pushes[0].tag, tag); // replaces the earlier notification instead of stacking
  pushes.length = 0;
  await ada(`/api/me/scouting/${teamDay(-1)}`, { method: 'PUT', body: { dms: 5 } });
  assert.equal(pushes[0].title, "📝 Ada fixed yesterday's daily metrics");
  pushes.length = 0;
  await admin(`/api/me/scouting/${teamDay()}`, { method: 'PUT', body: { dms: 5 } });
  assert.equal(pushes.length, 0); // the admin's own scouting doesn't notify anyone

  // A comment on Ada's goals pops up on her phone, with who wrote it.
  dead.delete(adaPhone);
  await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: adaPhone, keys } } });
  pushes.length = 0;
  await admin('/api/admin/goals/comment', { method: 'PUT', body: { userId: await memberId(admin, 'ada'), month: teamDay().slice(0, 7), comment: 'Push harder on outreach' } });
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].endpoint, adaPhone);
  assert.match(pushes[0].title, /^💬 Boss commented on your .+ goals$/);
  assert.equal(pushes[0].body, 'Push harder on outreach');
  assert.equal(pushes[0].url, '/#/goals');

  // Turning notifications off removes the device.
  await admin('/api/me/devices', { method: 'DELETE', body: { endpoint: bossPhone } });
  pushes.length = 0;
  await ada('/api/me/goals', { method: 'POST', body: { goals: ['Close 3 clients'] } });
  assert.equal(pushes.length, 0);
});

scenario('incentives: progress is tracked automatically, wins are recorded and announced', async (t, makeStore) => {
  const pushes = [];
  const pusher = { enabled: true, publicKey: 'k', async send(sub, payload) { pushes.push({ endpoint: sub.endpoint, ...payload }); return { sent: true }; } };
  const { base, close } = await startServer(makeStore, { pusher });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/ada', keys } } });
  await admin('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/boss', keys } } });
  const adaId = await memberId(admin, 'ada');
  const today = teamDay();
  const start = teamDay(-3);
  const end = teamDay(10);

  // Validation and permissions.
  assert.equal((await ada('/api/admin/incentives', { method: 'POST', body: {} })).status, 403);
  assert.equal((await admin('/api/admin/incentives', { method: 'POST', body: { title: 'x', reward: 'y', start, end } })).status, 400); // no goal written
  assert.equal((await admin('/api/admin/incentives', { method: 'POST', body: { title: 'x', reward: 'y', goal: 'z', metric: 'nope', target: 1, start, end } })).status, 400);
  assert.equal((await admin('/api/admin/incentives', { method: 'POST', body: { title: 'x', reward: 'y', metric: 'messages', target: 0, start, end } })).status, 400);
  assert.equal((await admin('/api/admin/incentives', { method: 'POST', body: { title: 'x', reward: 'y', metric: 'messages', target: 5, start: end, end: start } })).status, 400);

  pushes.length = 0;
  const { body: streak } = await admin('/api/admin/incentives', { method: 'POST', body: { title: '3-day streak', reward: '₦10,000', goal: 'Hit the minimum 3 days in a row', metric: 'scout_streak', target: 3, start, end } });
  assert.deepEqual(pushes.map((p) => [p.endpoint, p.title]), [['https://fcm.googleapis.com/fcm/send/ada', '🎁 New incentive: 3-day streak']]);
  const { body: cash } = await admin('/api/admin/incentives', { method: 'POST', body: { title: 'Big earner', reward: 'Dinner', goal: 'Bring in $500', metric: 'income', target: 500, start, end } });
  const { body: spirit } = await admin('/api/admin/incentives', { method: 'POST', body: { title: 'Team spirit', reward: 'Shout-out', goal: 'Help a teammate close a deal', start, end } });
  await admin('/api/admin/incentives', { method: 'POST', body: { title: 'Next month push', reward: 'Bonus', goal: 'Send 100 messages', metric: 'messages', target: 100, start: teamDay(20), end: teamDay(40) } });

  let mine = (await ada('/api/incentives')).body.incentives;
  assert.deepEqual(mine.map((i) => [i.title, i.status]), [['3-day streak', 'available'], ['Big earner', 'available'], ['Team spirit', 'available'], ['Next month push', 'upcoming']]);
  assert.equal(mine[1].target, 50000); // dollars are stored in cents
  assert.deepEqual([mine[2].goal, mine[2].metric], ['Help a teammate close a deal', 'manual']); // typed goal, awarded by hand

  // Two days hitting the minimum: in progress.
  const full = { dms: 40, posts: 2, engagements: 40 };
  await ada(`/api/me/scouting/${teamDay(-1)}`, { method: 'PUT', body: full });
  pushes.length = 0;
  await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: full });
  mine = (await ada('/api/incentives')).body.incentives;
  assert.deepEqual([mine[0].progress, mine[0].status], [2, 'in_progress']);
  assert.equal(pushes.filter((p) => p.title.includes('unlocked')).length, 0);

  // The admin records income that crosses the target: Ada unlocks it, both phones hear.
  pushes.length = 0;
  await admin(`/api/admin/members/${adaId}/transactions`, { method: 'POST', body: { type: 'income', amount: 600, category: 'Business', date: today } });
  const wins = pushes.filter((p) => p.title.includes('unlocked'));
  assert.deepEqual(wins.map((p) => [p.endpoint, p.title]).sort(), [
    ['https://fcm.googleapis.com/fcm/send/ada', '🏆 You unlocked: Big earner'],
    ['https://fcm.googleapis.com/fcm/send/boss', '🏆 Ada unlocked Big earner'],
  ]);
  mine = (await ada('/api/incentives')).body.incentives;
  const big = mine.find((i) => i.id === cash.id);
  assert.equal(big.status, 'won');
  assert.ok(big.wonAt);
  assert.deepEqual(big.winners.map((w) => w.name), ['Ada Obi']);
  // Only announced once.
  pushes.length = 0;
  await ada('/api/incentives');
  assert.equal(pushes.length, 0);

  // Manual award and marking the reward as given.
  assert.equal((await admin(`/api/admin/incentives/${spirit.id}/paid`, { method: 'POST', body: { userId: adaId } })).status, 400);
  await admin(`/api/admin/incentives/${spirit.id}/award`, { method: 'POST', body: { userId: adaId } });
  await admin(`/api/admin/incentives/${cash.id}/paid`, { method: 'POST', body: { userId: adaId } });
  mine = (await ada('/api/incentives')).body.incentives;
  assert.equal(mine.find((i) => i.id === spirit.id).status, 'won');
  assert.equal(mine.find((i) => i.id === cash.id).paid, true);

  // The admin's view has everyone's progress.
  const adminView = (await admin('/api/incentives')).body.incentives.find((i) => i.id === streak.id);
  assert.deepEqual(adminView.members.map((m) => [m.name, m.progress, m.status]), [['Ada Obi', 2, 'in_progress']]);

  // Edit and delete.
  assert.equal((await admin(`/api/admin/incentives/${streak.id}`, { method: 'PUT', body: { title: '2-day streak', reward: '₦10,000', goal: 'Hit the minimum 2 days in a row', metric: 'scout_streak', target: 2, start, end } })).status, 200);
  assert.equal((await ada('/api/incentives')).body.incentives.find((i) => i.id === streak.id).status, 'won');
  assert.equal((await admin(`/api/admin/incentives/${cash.id}`, { method: 'DELETE' })).status, 200);
  mine = (await ada('/api/incentives')).body.incentives;
  assert.equal(mine.some((i) => i.id === cash.id), false);
});

scenario('incentives that repeat: awarded every time or every week, with cash totals; income tells the admin if the phone was notified', async (t, makeStore) => {
  const pushes = [];
  const pusher = { enabled: true, publicKey: 'k', async send(sub, payload) { pushes.push({ endpoint: sub.endpoint, ...payload }); return { sent: true }; } };
  const { base, close } = await startServer(makeStore, { pusher });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const adaId = await memberId(admin, 'ada');
  const today = teamDay();

  // Income: no phone yet, then a phone.
  let r = await admin(`/api/admin/members/${adaId}/transactions`, { method: 'POST', body: { type: 'income', amount: 10, category: 'Salary', date: today } });
  assert.equal(r.status, 201);
  assert.equal(r.body.notified, false);
  let team = (await admin(`/api/admin/overview?month=${today.slice(0, 7)}`)).body.members;
  assert.equal(team.find((m) => m.id === adaId).notifications, false);
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/ada', keys } } });
  r = await admin(`/api/admin/members/${adaId}/transactions`, { method: 'POST', body: { type: 'income', amount: 10, category: 'Salary', date: today } });
  assert.equal(r.body.notified, true);
  assert.ok(pushes.some((p) => p.title === 'Income recorded 💰'));
  team = (await admin(`/api/admin/overview?month=${today.slice(0, 7)}`)).body.members;
  assert.equal(team.find((m) => m.id === adaId).notifications, true);

  // Prospecting: ₦2,000 every time, no end date.
  r = await admin('/api/admin/incentives', { method: 'POST', body: { title: 'Prospecting', reward: '₦2,000 cash', goal: 'Bring in a prospect', repeat: 'each', amount: 2000, noEnd: true, start: teamDay(-1), metric: 'messages', target: 5 } });
  assert.equal(r.status, 201);
  const prospect = r.body;
  assert.equal(prospect.end, null);
  assert.equal(prospect.metric, 'manual'); // repeating ones are awarded by hand
  // Punctuality: every week.
  const { body: punctual } = await admin('/api/admin/incentives', { method: 'POST', body: { title: 'Punctuality', reward: '₦5,000', goal: 'On time all week', repeat: 'weekly', amount: 5000, noEnd: 'on', start: teamDay(-30) } });

  assert.equal((await admin(`/api/admin/incentives/${prospect.id}/award`, { method: 'POST', body: { userId: adaId, qty: 0 } })).status, 400);
  assert.equal((await admin(`/api/admin/incentives/${prospect.id}/award`, { method: 'POST', body: { userId: adaId, qty: 101 } })).status, 400);
  r = await admin(`/api/admin/incentives/${prospect.id}/award`, { method: 'POST', body: { userId: adaId, qty: 1 } });
  assert.equal(r.status, 200);
  const firstAward = r.body.award.id;
  await admin(`/api/admin/incentives/${prospect.id}/award`, { method: 'POST', body: { userId: adaId, qty: 5, note: 'Five from IG' } });
  assert.ok(pushes.some((p) => p.title === '🏆 You earned: Prospecting ×5' && p.body.includes('₦10,000')));

  let mine = (await ada('/api/incentives')).body.incentives.find((i) => i.id === prospect.id);
  assert.equal(mine.status, 'available'); // still up for grabs
  assert.equal(mine.count, 6);
  assert.equal(mine.earned, 12000);
  assert.equal(mine.unpaid, 6);
  assert.equal(mine.daysLeft, null);
  assert.equal(mine.awards[0].note, 'Five from IG');

  // Mark given, then more prospects come in.
  await admin(`/api/admin/incentives/${prospect.id}/paid`, { method: 'POST', body: { userId: adaId } });
  assert.ok(pushes.some((p) => p.title === '🎁 Reward on its way: ₦12,000'));
  await admin(`/api/admin/incentives/${prospect.id}/award`, { method: 'POST', body: { userId: adaId, qty: 2 } });
  mine = (await ada('/api/incentives')).body.incentives.find((i) => i.id === prospect.id);
  assert.equal(mine.count, 8);
  assert.equal(mine.unpaid, 2);
  // Taking back an award.
  assert.equal((await admin(`/api/admin/incentives/${prospect.id}/award`, { method: 'POST', body: { userId: adaId, won: false, awardId: 'nope' } })).status, 404);
  await admin(`/api/admin/incentives/${prospect.id}/award`, { method: 'POST', body: { userId: adaId, won: false, awardId: firstAward } });
  mine = (await ada('/api/incentives')).body.incentives.find((i) => i.id === prospect.id);
  assert.equal(mine.count, 7);

  // Weekly: once per week.
  r = await admin(`/api/admin/incentives/${punctual.id}/award`, { method: 'POST', body: { userId: adaId } });
  assert.equal(r.status, 200);
  assert.equal((await admin(`/api/admin/incentives/${punctual.id}/award`, { method: 'POST', body: { userId: adaId, week: today } })).status, 400); // same week
  assert.equal((await admin(`/api/admin/incentives/${punctual.id}/award`, { method: 'POST', body: { userId: adaId, week: teamDay(7) } })).status, 400); // future
  assert.equal((await admin(`/api/admin/incentives/${punctual.id}/award`, { method: 'POST', body: { userId: adaId, week: teamDay(-7) } })).status, 200);
  mine = (await ada('/api/incentives')).body.incentives.find((i) => i.id === punctual.id);
  assert.equal(mine.count, 2);
  assert.equal(mine.thisWeek, true);
  assert.equal(mine.earned, 10000);

  const adminView = (await admin('/api/incentives')).body.incentives.find((i) => i.id === prospect.id);
  assert.equal(adminView.members.find((m) => m.id === adaId).count, 7);
  assert.deepEqual(adminView.winners, [{ name: 'Ada', count: 7 }].map((w) => ({ ...w, name: adminView.winners[0].name })));
});

scenario("to-do list: each member's private list for today, cleared when the day changes", async (t, makeStore) => {
  let store;
  const { base, close } = await startServer(() => (store = makeStore()));
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const adaId = await memberId(admin, 'ada');

  assert.equal((await ada('/api/me/todos', { method: 'POST', body: { text: '   ' } })).status, 400);
  const { body: a } = await ada('/api/me/todos', { method: 'POST', body: { text: 'Send 20 DMs' } });
  const { body: b } = await ada('/api/me/todos', { method: 'POST', body: { text: 'Post on Instagram' } });
  await admin('/api/me/todos', { method: 'POST', body: { text: 'Pay salaries' } });
  assert.equal((await ada(`/api/me/todos/${a.id}`, { method: 'PATCH', body: { done: true } })).status, 200);
  await ada(`/api/me/todos/${b.id}`, { method: 'PATCH', body: { text: 'Post twice on Instagram' } });

  let r = await ada('/api/me/todos');
  assert.equal(r.body.today, teamDay());
  assert.deepEqual(r.body.todos.map((x) => [x.text, x.done]), [['Send 20 DMs', true], ['Post twice on Instagram', false]]);
  // Private: the admin only sees their own list and can't touch Ada's tasks.
  assert.deepEqual((await admin('/api/me/todos')).body.todos.map((x) => x.text), ['Pay salaries']);
  assert.equal((await admin(`/api/me/todos/${a.id}`, { method: 'DELETE' })).status, 404);

  assert.equal((await ada(`/api/me/todos/${b.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await ada('/api/me/todos')).body.todos.length, 1);

  // A list from an earlier day is not shown and gets removed.
  await store.setSetting(`todo:${adaId}:2020-01-01`, JSON.stringify([{ id: 'old', text: 'Old task', done: false }]));
  r = await ada('/api/me/todos');
  assert.equal(r.body.todos.some((x) => x.text === 'Old task'), false);
  assert.equal(await store.getSetting(`todo:${adaId}:2020-01-01`), null);
});

scenario('to-do list: tasks can have a start and end time, and the phone is reminded once the end time passes', async (t, makeStore) => {
  const pushes = [];
  const pusher = { enabled: true, publicKey: 'k', async send(sub, payload) { pushes.push({ endpoint: sub.endpoint, ...payload }); return { sent: true }; } };
  let now = new Date('2026-12-02T08:00:00Z'); // 09:00 in Lagos
  const { base, close } = await startServer(makeStore, { pusher, clock: () => now });
  t.after(close);
  const { ada } = await teamWithMember(base);
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/ada', keys } } });

  assert.equal((await ada('/api/me/todos', { method: 'POST', body: { text: 'x', start: '10:00' } })).status, 400); // needs both
  assert.equal((await ada('/api/me/todos', { method: 'POST', body: { text: 'x', start: '10:00', end: '09:30' } })).status, 400);
  assert.equal((await ada('/api/me/todos', { method: 'POST', body: { text: 'x', start: '25:00', end: '26:00' } })).status, 400);
  await ada('/api/me/todos', { method: 'POST', body: { text: 'Afternoon calls', start: '14:00', end: '15:00' } });
  const { body: dms } = await ada('/api/me/todos', { method: 'POST', body: { text: 'Send 20 DMs', start: '09:00', end: '10:30' } });
  const { body: done } = await ada('/api/me/todos', { method: 'POST', body: { text: 'Post on Instagram', start: '09:00', end: '09:45' } });
  await ada('/api/me/todos', { method: 'POST', body: { text: 'Read 10 pages' } }); // any time
  await ada(`/api/me/todos/${done.id}`, { method: 'PATCH', body: { done: true } });

  let r = await ada('/api/me/todos');
  assert.equal(r.body.now, '09:00');
  assert.deepEqual(r.body.todos.map((x) => x.text), ['Send 20 DMs', 'Post on Instagram', 'Afternoon calls', 'Read 10 pages']); // by start time
  assert.deepEqual([r.body.todos[0].start, r.body.todos[0].end], ['09:00', '10:30']);
  assert.deepEqual([r.body.todos[3].start, r.body.todos[3].end], [null, null]);

  // Nothing due yet.
  assert.equal((await fetch(`${base}/api/cron/todo-reminders`).then((x) => x.json())).sent, 0);
  // 10:31: the DMs task is over and not ticked; the finished task gets nothing.
  now = new Date('2026-12-02T09:31:00Z');
  assert.equal((await fetch(`${base}/api/cron/todo-reminders`).then((x) => x.json())).sent, 1);
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].title, "⏰ Time's up: Send 20 DMs");
  assert.match(pushes[0].body, /10:30/);
  // Only once.
  assert.equal((await fetch(`${base}/api/cron/todo-reminders`).then((x) => x.json())).sent, 0);
  // Moving the end time later means a new reminder when that passes.
  await ada(`/api/me/todos/${dms.id}`, { method: 'PATCH', body: { start: '09:00', end: '11:00' } });
  now = new Date('2026-12-02T10:05:00Z');
  assert.equal((await fetch(`${base}/api/cron/todo-reminders`).then((x) => x.json())).sent, 1);
  // Ticked off before the end: no reminder.
  const afternoon = (await ada('/api/me/todos')).body.todos.find((x) => x.text === 'Afternoon calls');
  await ada(`/api/me/todos/${afternoon.id}`, { method: 'PATCH', body: { done: true } });
  now = new Date('2026-12-02T14:10:00Z');
  assert.equal((await fetch(`${base}/api/cron/todo-reminders`).then((x) => x.json())).sent, 0);
  assert.equal(pushes.length, 2);
});

scenario('profile pictures: each person uploads their own, and everyone sees it', async (t, makeStore) => {
  const deleted = [];
  const blob = {
    enabled: true,
    async handleUpload({ body, onBeforeGenerateToken }) {
      const opts = await onBeforeGenerateToken(body.payload.pathname, null, false);
      assert.deepEqual(opts.allowedContentTypes, ['image/jpeg', 'image/png', 'image/webp']);
      return { type: 'blob.generate-client-token', clientToken: 'client-token' };
    },
    async del(url) { deleted.push(url); },
  };
  const { base, close } = await startServer(makeStore, { blob });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const adaId = await memberId(admin, 'ada');
  const token = (pathname) => ({ type: 'blob.generate-client-token', payload: { pathname, clientPayload: null, multipart: false } });

  assert.equal((await ada('/api/me/avatar/upload', { method: 'POST', body: token('avatars/ada.jpg') })).body.clientToken, 'client-token');
  assert.equal((await ada('/api/me/avatar/upload', { method: 'POST', body: token('library/book.pdf') })).status, 400); // pictures only
  assert.equal((await client(base)('/api/me/avatar/upload', { method: 'POST', body: token('avatars/x.jpg') })).status, 401);

  const pic1 = 'https://abc123.public.blob.vercel-storage.com/avatars/ada-a1.jpg';
  const pic2 = 'https://abc123.public.blob.vercel-storage.com/avatars/ada-b2.jpg';
  assert.equal((await ada('/api/me/avatar', { method: 'PUT', body: { avatar: 'https://evil.example/a.jpg' } })).status, 400);
  assert.equal((await ada('/api/me/avatar', { method: 'PUT', body: { avatar: 'https://abc123.public.blob.vercel-storage.com/covers/book.jpg' } })).status, 400);
  assert.equal((await ada('/api/me/avatar', { method: 'PUT', body: { avatar: pic1 } })).status, 200);
  assert.equal((await admin('/api/state')).body.avatars[adaId], pic1); // the team sees it
  assert.equal((await ada('/api/state')).body.avatars[adaId], pic1);
  await ada('/api/me/avatar', { method: 'PUT', body: { avatar: pic2 } });
  assert.deepEqual(deleted, [pic1]); // the old picture is deleted
  await ada('/api/me/avatar', { method: 'PUT', body: { avatar: null } });
  assert.equal((await admin('/api/state')).body.avatars[adaId], undefined);
  assert.deepEqual(deleted, [pic1, pic2]);
});

scenario('podcast: the admin posts the day\'s YouTube video; everyone sees it with its preview', async (t, makeStore) => {
  const pushes = [];
  const pusher = { enabled: true, publicKey: 'k', async send(sub, payload) { pushes.push(payload); return { sent: true }; } };
  const fetchVideoInfo = async (id) =>
    id === 'dQw4w9WgXcQ'
      ? { title: 'How to close any deal', channel: 'Sales Talk', duration: 2182, views: 63000, publishedAt: '2026-11-25T10:00:00.000Z', channelAvatar: 'https://yt3.ggpht.com/abc=s88-c-k', embeddable: true }
      : id === 'abcdefghijk'
        ? { embeddable: false }
        : null;
  const { base, close } = await startServer(makeStore, { pusher, fetchVideoInfo });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/ada', keys } } });
  const today = teamDay();

  assert.equal((await ada('/api/admin/podcasts', { method: 'POST', body: { url: 'https://youtu.be/dQw4w9WgXcQ' } })).status, 403);
  assert.equal((await admin('/api/admin/podcasts', { method: 'POST', body: { url: 'https://vimeo.com/123' } })).status, 400);
  assert.equal((await admin('/api/admin/podcasts', { method: 'POST', body: { url: 'not a link' } })).status, 400);

  let r = await admin('/api/admin/podcasts', { method: 'POST', body: { url: 'https://youtu.be/dQw4w9WgXcQ?si=abc', note: 'Watch from 12:00' } });
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.title, r.body.channel, r.body.videoId], ['How to close any deal', 'Sales Talk', 'dQw4w9WgXcQ']);
  assert.equal(r.body.watchUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(r.body.thumbnail, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.deepEqual([r.body.duration, r.body.views, r.body.publishedAt, r.body.channelAvatar, r.body.embeddable], [2182, 63000, '2026-11-25T10:00:00.000Z', 'https://yt3.ggpht.com/abc=s88-c-k', true]);
  assert.ok(pushes.some((p) => p.title.startsWith("🎧 Today's podcast is up") && p.body.includes('How to close any deal')));
  assert.equal((await admin('/api/admin/podcasts', { method: 'POST', body: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } })).status, 400); // already there
  // Other link shapes work; a title can be typed when YouTube's isn't available.
  for (const [url, id] of [['https://www.youtube.com/shorts/abcdefghijk', 'abcdefghijk'], ['https://m.youtube.com/watch?v=ABCDEFGHIJK&t=60', 'ABCDEFGHIJK']]) {
    const { body } = await admin('/api/admin/podcasts', { method: 'POST', body: { url, date: teamDay(-1), title: 'Typed title' } });
    assert.deepEqual([body.videoId, body.title, body.embeddable], [id, 'Typed title', id !== 'abcdefghijk']);
  }
  // A future day is scheduled: hidden from members until then, no notification yet.
  const before = pushes.length;
  await admin('/api/admin/podcasts', { method: 'POST', body: { url: 'https://youtu.be/zzzzzzzzzzz', date: teamDay(2) } });
  assert.equal(pushes.length, before);

  const mine = (await ada('/api/podcasts')).body;
  assert.equal(mine.today, today);
  assert.deepEqual(mine.days.map((d) => [d.date, d.items.length]), [[today, 1]]); // only today's, never other days
  assert.deepEqual((await admin('/api/podcasts')).body.days.map((d) => [d.date, d.items.length]), [[today, 1], [teamDay(-1), 2]]);
  assert.equal(mine.days[0].items[0].note, 'Watch from 12:00');
  assert.equal(mine.upcoming, undefined);
  const adminView = (await admin('/api/podcasts')).body;
  assert.deepEqual(adminView.upcoming.map((d) => d.date), [teamDay(2)]);

  // Speaker rotation: Dan Lok on Mondays, then alternating, starting again each Monday.
  assert.deepEqual(mine.rotation, ['Dan Lok', 'Myron Golden']);
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  assert.equal(mine.speaker, weekday % 2 === 0 ? 'Dan Lok' : 'Myron Golden');
  assert.ok(pushes.some((p) => p.title === `🎧 Today's podcast is up · ${mine.speaker}`));
  assert.equal((await ada('/api/admin/podcasts/rotation', { method: 'PUT', body: { speakers: ['X'] } })).status, 403);
  assert.equal((await admin('/api/admin/podcasts/rotation', { method: 'PUT', body: { speakers: [] } })).status, 400);
  await admin('/api/admin/podcasts/rotation', { method: 'PUT', body: { speakers: ['A', ' B ', 'C'] } });
  const rot = (await ada('/api/podcasts')).body;
  assert.deepEqual(rot.rotation, ['A', 'B', 'C']);
  assert.equal(rot.speaker, ['A', 'B', 'C'][weekday % 3]);

  const id = mine.days[0].items[0].id;
  assert.equal((await ada(`/api/admin/podcasts/${today}/${id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await admin(`/api/admin/podcasts/${today}/${id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual((await ada('/api/podcasts')).body.days, []);
  assert.deepEqual((await admin('/api/podcasts')).body.days.map((d) => d.date), [teamDay(-1)]);
});

scenario('scouting checklist: screenshots, Upwork and Fiverr, and whether they watched the day\'s podcast', async (t, makeStore) => {
  const deleted = [];
  const blob = {
    enabled: true,
    async handleUpload({ body, onBeforeGenerateToken }) {
      const opts = await onBeforeGenerateToken(body.payload.pathname, null, false);
      assert.deepEqual(opts.allowedContentTypes, ['image/jpeg', 'image/png', 'image/webp']);
      return { type: 'blob.generate-client-token', clientToken: 'client-token' };
    },
    async del(url) { deleted.push(url); },
  };
  const pushes = [];
  const pusher = { enabled: true, publicKey: 'k', async send(sub, payload) { pushes.push(payload); return { sent: true }; } };
  const { base, close } = await startServer(makeStore, { blob, pusher, fetchVideoInfo: async () => ({ title: 'Closing secrets', channel: 'Dan Lok' }) });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  await admin('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/boss', keys } } });
  const today = teamDay();
  const token = (pathname) => ({ type: 'blob.generate-client-token', payload: { pathname, clientPayload: null, multipart: false } });
  assert.equal((await ada('/api/me/scouting/upload', { method: 'POST', body: token(`scouting/${today}-1.jpg`) })).body.clientToken, 'client-token');
  assert.equal((await ada('/api/me/scouting/upload', { method: 'POST', body: token('avatars/x.jpg') })).status, 400);

  const shot1 = 'https://abc123.public.blob.vercel-storage.com/scouting/day-1-a.jpg';
  const shot2 = 'https://abc123.public.blob.vercel-storage.com/scouting/day-2-b.jpg';
  const base_ = { dms: 30, posts: 2, engagements: 20, responses: 3 };
  // No messages sent: no screenshot needed (e.g. only the podcast to report).
  assert.equal((await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { dms: 0, posts: 0, engagements: 0, responses: 0 } })).status, 200);
  assert.equal((await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: base_ })).status, 400); // messages sent: a screenshot is needed
  assert.equal((await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { ...base_, screenshots: ['https://evil.example/x.jpg'] } })).status, 400);
  assert.equal((await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { ...base_, screenshots: [shot1], upworkProposals: -1 } })).status, 400);

  let r = await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { ...base_, screenshots: [shot1, shot2], upworkProposals: 4, upworkNotes: '1 interview', fiverrOffers: 2, fiverrNotes: 'new gig' } });
  assert.equal(r.status, 200);
  let e = r.body.entries.find((x) => x.date === today);
  assert.deepEqual([e.screenshots, e.upworkProposals, e.upworkNotes, e.fiverrOffers, e.fiverrNotes, e.watchedPodcast], [[shot1, shot2], 4, '1 interview', 2, 'new gig', null]);
  assert.ok(pushes.some((p) => p.body.includes('Upwork 4') && p.body.includes('Fiverr 2') && p.body.includes('2 screenshots')));

  // Once today's podcast is up, the checklist asks whether they watched it.
  await admin('/api/admin/podcasts', { method: 'POST', body: { url: 'https://youtu.be/dQw4w9WgXcQ' } });
  assert.deepEqual((await ada('/api/me/scouting')).body.podcastOn[today], [{ title: 'Closing secrets', channel: 'Dan Lok' }]);
  assert.equal((await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { ...base_, screenshots: [shot2] } })).status, 400);
  r = await ada(`/api/me/scouting/${today}`, { method: 'PUT', body: { ...base_, screenshots: [shot2], watchedPodcast: 'yes', podcastLesson: 'Ask, then be quiet.' } });
  e = r.body.entries.find((x) => x.date === today);
  assert.deepEqual([e.watchedPodcast, e.podcastLesson, e.upworkProposals], ['yes', 'Ask, then be quiet.', 0]);
  assert.deepEqual(deleted, [shot1]); // the screenshot taken off is deleted

  // The admin sees who watched, and the details on the member's scouting.
  const pods = (await admin('/api/podcasts')).body;
  assert.deepEqual(pods.watched.map((w) => [w.name, w.answer, w.lesson]), [['Ada Obi', 'yes', 'Ask, then be quiet.']]);
  const adaId = await memberId(admin, 'ada');
  const board = (await admin(`/api/admin/members/${adaId}/scouting`)).body;
  assert.deepEqual(board.entries.find((x) => x.date === today).screenshots, [shot2]);
});

scenario('my whys: each member writes five whys plus more; the admin can read the team\'s', async (t, makeStore) => {
  const { base, close } = await startServer(makeStore);
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  assert.deepEqual((await ada('/api/me/whys')).body, { whys: ['', '', '', '', ''], more: '', updatedAt: null });
  assert.equal((await ada('/api/me/whys', { method: 'PUT', body: { whys: ['a', 'b', 'c', 'd', 'e', 'f'] } })).status, 400);
  assert.equal((await ada('/api/me/whys', { method: 'PUT', body: { whys: ['x'.repeat(501)] } })).status, 400);
  const r = await ada('/api/me/whys', { method: 'PUT', body: { whys: [' Family ', 'Freedom', '', 'Prove myself', ''], more: 'My story.' } });
  assert.equal(r.status, 200);
  assert.deepEqual((await ada('/api/me/whys')).body.whys, ['Family', 'Freedom', '', 'Prove myself', '']);
  assert.equal((await ada('/api/admin/whys')).status, 403);
  const team = (await admin('/api/admin/whys')).body.members;
  assert.deepEqual(team.map((m) => [m.name, m.whys[0], m.more]), [['Ada Obi', 'Family', 'My story.']]);
  // The admin's own whys are separate from Ada's.
  assert.deepEqual((await admin('/api/me/whys')).body.whys, ['', '', '', '', '']);
});

scenario('yearly goals: eight categories per year; ticked off over the year; the admin sees the team\'s', async (t, makeStore) => {
  const { base, close } = await startServer(makeStore);
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const year = Number(teamDay().slice(0, 4));
  let r = await ada(`/api/me/yearly-goals?year=${year}`);
  assert.deepEqual(r.body.categories.map((c) => c.label), ['Business goals', 'Personal development goals', 'Event goals', 'Financial and material goals', 'Health goals', 'Academic goals', 'Relationship goals', 'Spiritual goals']);
  assert.equal(r.body.total, 0);
  assert.equal((await ada(`/api/me/yearly-goals?year=${year + 5}`)).status, 400);
  assert.equal((await ada('/api/me/yearly-goals', { method: 'POST', body: { year, category: 'nope', text: 'x' } })).status, 400);
  assert.equal((await ada('/api/me/yearly-goals', { method: 'POST', body: { year, category: 'health', text: '  ' } })).status, 400);
  r = await ada('/api/me/yearly-goals', { method: 'POST', body: { year, category: 'business', text: 'Earn ₦5m\nGet 20 clients' } });
  assert.equal(r.status, 201);
  await ada('/api/me/yearly-goals', { method: 'POST', body: { year, category: 'health', text: 'Run a 10k' } });
  await ada('/api/me/yearly-goals', { method: 'POST', body: { year: year + 1, category: 'spiritual', text: 'Read the Bible in a year' } });
  r = await ada(`/api/me/yearly-goals?year=${year}`);
  const business = r.body.categories.find((c) => c.key === 'business');
  assert.deepEqual(business.goals.map((g) => g.text), ['Earn ₦5m', 'Get 20 clients']);
  r = await ada(`/api/me/yearly-goals/${year}/${business.goals[0].id}`, { method: 'PATCH', body: { done: true } });
  assert.deepEqual([r.body.total, r.body.done], [3, 1]);
  assert.equal(r.body.categories.find((c) => c.key === 'business').goals[0].doneAt, teamDay());
  const run = r.body.categories.find((c) => c.key === 'health').goals[0];
  assert.equal((await ada(`/api/me/yearly-goals/${year}/${run.id}`, { method: 'DELETE' })).body.total, 2);
  // Each year is separate; other people can't touch Ada's goals.
  assert.equal((await ada(`/api/me/yearly-goals?year=${year + 1}`)).body.total, 1);
  assert.equal((await admin(`/api/me/yearly-goals/${year}/${business.goals[1].id}`, { method: 'PATCH', body: { done: true } })).status, 404);
  assert.equal((await ada(`/api/admin/yearly-goals?year=${year}`)).status, 403);
  const team = (await admin(`/api/admin/yearly-goals?year=${year}`)).body.members;
  assert.deepEqual(team.map((m) => [m.name, m.total, m.done]), [['Ada Obi', 2, 1]]);
});

scenario('podcast plan: podcasts planned ahead appear on their day, are announced once, and can be removed', async (t, makeStore) => {
  const pushes = [];
  const pusher = { enabled: true, publicKey: 'k', async send(sub, payload) { pushes.push(payload); return { sent: true }; } };
  let now = new Date('2026-12-17T08:00:00Z'); // Thursday 09:00 in Lagos
  const podcastPlan = [
    { id: 'a', date: '2026-12-17', videoId: 'oZKGihL-Wr0', title: 'How To Become The Greatest Sales Person In The World', channel: 'Myron Golden', duration: 714 },
    { id: 'b', date: '2026-12-19', videoId: 'NTCl4_BbTR4', title: 'Selling Without Selling', channel: 'Myron Golden', duration: 764 },
  ];
  const { base, close } = await startServer(makeStore, { pusher, podcastPlan, clock: () => now, fetchVideoInfo: async () => ({ views: 431725 }) });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/ada', keys } } });

  let mine = (await ada('/api/podcasts')).body;
  assert.deepEqual(mine.days.map((d) => [d.date, d.items[0].title, d.items[0].duration, d.items[0].views]), [['2026-12-17', 'How To Become The Greatest Sales Person In The World', 714, 431725]]);
  assert.deepEqual((await admin('/api/podcasts')).body.upcoming, []); // future ones come with the scheduler
  // The checklist asks about it too.
  assert.equal((await ada('/api/me/scouting')).body.podcastOn['2026-12-17'][0].title, 'How To Become The Greatest Sales Person In The World');

  // The scheduler announces today's once.
  let r = await fetch(`${base}/api/cron/todo-reminders`).then((x) => x.json());
  assert.equal(r.podcastAnnounced, 1);
  assert.equal(pushes.filter((p) => p.title.startsWith("🎧 Today's podcast is up")).length, 1);
  assert.equal((await fetch(`${base}/api/cron/todo-reminders`).then((x) => x.json())).podcastAnnounced, 0);
  assert.deepEqual((await admin('/api/podcasts')).body.upcoming.map((d) => d.date), ['2026-12-19']);

  // Saturday: the next one shows straight away, but is announced from 7:00.
  now = new Date('2026-12-19T03:00:00Z'); // 04:00 in Lagos
  assert.equal((await fetch(`${base}/api/cron/todo-reminders`).then((x) => x.json())).podcastAnnounced, 0);
  now = new Date('2026-12-19T06:00:00Z'); // 07:00 in Lagos
  mine = (await ada('/api/podcasts')).body;
  assert.deepEqual(mine.days.map((d) => d.date), ['2026-12-19']);
  assert.equal((await fetch(`${base}/api/cron/todo-reminders`).then((x) => x.json())).podcastAnnounced, 1);
  assert.equal(pushes.filter((p) => p.title.startsWith("🎧 Today's podcast is up")).length, 2);

  // Removing a planned podcast keeps it removed.
  const id = mine.days[0].items[0].id;
  assert.equal((await admin(`/api/admin/podcasts/2026-12-19/${id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual((await ada('/api/podcasts')).body.days, []);
});

scenario('time poll: members vote on class times; the admin sees who chose what and picks the time', async (t, makeStore) => {
  const pushes = [];
  const pusher = { enabled: true, publicKey: 'k', async send(sub, payload) { pushes.push({ endpoint: sub.endpoint, ...payload }); return { sent: true }; } };
  const { base, close } = await startServer(makeStore, { pusher });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  await ada('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/ada', keys } } });
  await admin('/api/me/devices', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/boss', keys } } });

  assert.equal((await ada('/api/polls/nope')).status, 404);
  let p = (await ada('/api/polls/ai-bootcamp')).body;
  assert.equal(p.title, 'Holiday AI Bootcamp');
  assert.deepEqual([p.voters, p.mine, p.names], [0, null, undefined]);
  assert.equal(p.tally.find((x) => x.start === '17:00').end, '19:00');

  assert.equal((await ada('/api/polls/ai-bootcamp/vote', { method: 'PUT', body: { slots: [] } })).status, 400);
  assert.equal((await ada('/api/polls/ai-bootcamp/vote', { method: 'PUT', body: { slots: ['03:00'] } })).status, 400);
  p = (await ada('/api/polls/ai-bootcamp/vote', { method: 'PUT', body: { slots: ['17:00', '19:00'], favourite: '17:00', cantMake: ['2026-12-25'], note: 'Evenings please' } })).body;
  assert.deepEqual(p.mine.slots, ['17:00', '19:00']);
  assert.equal(p.tally.find((x) => x.start === '17:00').votes, 1);
  assert.equal(p.tally[0].names, undefined); // members don't see names
  assert.ok(pushes.some((x) => x.endpoint.endsWith('/boss') && x.title.startsWith('🗳️ Ada voted')));

  const results = (await admin('/api/polls/ai-bootcamp')).body;
  assert.deepEqual(results.tally.find((x) => x.start === '17:00').names, ['Ada Obi']);
  assert.deepEqual(results.responses.map((r) => [r.name, r.favourite, r.cantMake, r.note]), [['Ada Obi', '17:00', ['2026-12-25'], 'Evenings please']]);
  assert.deepEqual(results.waiting, []);

  assert.equal((await ada('/api/admin/polls/ai-bootcamp/decision', { method: 'PUT', body: { start: '17:00' } })).status, 403);
  assert.equal((await admin('/api/admin/polls/ai-bootcamp/decision', { method: 'PUT', body: { start: '17:00' } })).body.decision, '17:00');
  assert.ok(pushes.some((x) => x.endpoint.endsWith('/ada') && x.body.includes('17:00–19:00')));
  assert.equal((await ada('/api/polls/ai-bootcamp/vote', { method: 'PUT', body: { slots: ['08:00'] } })).status, 400); // closed
  await admin('/api/admin/polls/ai-bootcamp/decision', { method: 'PUT', body: { start: null } });
  assert.equal((await ada('/api/polls/ai-bootcamp/vote', { method: 'PUT', body: { slots: ['08:00'] } })).status, 200); // reopened
});

scenario('library: the admin shares PDFs everyone can download; each member keeps a private reading list', async (t, makeStore) => {
  const deleted = [];
  const blob = {
    enabled: true,
    async handleUpload({ body, onBeforeGenerateToken }) {
      const opts = await onBeforeGenerateToken(body.payload.pathname, null, true);
      assert.deepEqual(opts.allowedContentTypes, body.payload.pathname.startsWith('covers/') ? ['image/jpeg', 'image/png', 'image/webp'] : ['application/pdf']);
      return { type: 'blob.generate-client-token', clientToken: 'client-token' };
    },
    async del(url) { deleted.push(url); },
  };
  const { base, close } = await startServer(makeStore, { blob });
  t.after(close);
  const { admin, ada } = await teamWithMember(base);
  const { body: inv } = await admin('/api/admin/members', { method: 'POST', body: { displayName: 'Ben' } });
  const ben = client(base);
  await ben(`/api/invite/${inv.inviteToken}`, { method: 'POST', body: { username: 'ben', password: 'password123' } });

  // Only the admin can upload or add books.
  const tokenReq = { type: 'blob.generate-client-token', payload: { pathname: 'rich-dad.pdf', clientPayload: null, multipart: true } };
  assert.equal((await ada('/api/admin/library/upload', { method: 'POST', body: tokenReq })).status, 403);
  assert.equal((await admin('/api/admin/library/upload', { method: 'POST', body: tokenReq })).body.clientToken, 'client-token');
  assert.equal((await ada('/api/admin/library', { method: 'POST', body: { title: 'x', url: 'https://a.b/c.pdf' } })).status, 403);
  assert.equal((await admin('/api/admin/library', { method: 'POST', body: { title: '', url: 'https://a.b/c.pdf' } })).status, 400);
  assert.equal((await admin('/api/admin/library', { method: 'POST', body: { title: 'x', url: 'http://insecure.example/c.pdf' } })).status, 400);

  const fileUrl = 'https://abc123.public.blob.vercel-storage.com/rich-dad-Xy12.pdf';
  const { body: book } = await admin('/api/admin/library', { method: 'POST', body: { title: 'Rich Dad Poor Dad', author: 'Robert Kiyosaki', pages: '336', url: fileUrl, downloadUrl: `${fileUrl}?download=1`, size: 2400000 } });
  assert.deepEqual([book.title, book.author, book.pages, book.isFile, book.downloadUrl], ['Rich Dad Poor Dad', 'Robert Kiyosaki', 336, true, `${fileUrl}?download=1`]);
  await admin('/api/admin/library', { method: 'POST', body: { title: 'The Psychology of Money', author: 'Morgan Housel', url: 'https://drive.google.com/file/d/abc/view' } });

  // Book pictures: uploaded images, added with the book or later.
  assert.equal((await admin('/api/admin/library/upload', { method: 'POST', body: { type: 'blob.generate-client-token', payload: { pathname: 'covers/rich-dad.jpg', clientPayload: null, multipart: false } } })).body.clientToken, 'client-token');
  const coverA = 'https://abc123.public.blob.vercel-storage.com/covers/rich-dad-Ab1.jpg';
  const coverB = 'https://abc123.public.blob.vercel-storage.com/covers/rich-dad-Cd2.jpg';
  assert.equal(book.cover, null);
  assert.equal((await admin(`/api/admin/library/${book.id}/cover`, { method: 'PUT', body: { cover: 'https://evil.example/x.jpg' } })).status, 400);
  assert.equal((await ada(`/api/admin/library/${book.id}/cover`, { method: 'PUT', body: { cover: coverA } })).status, 403);
  assert.equal((await admin(`/api/admin/library/${book.id}/cover`, { method: 'PUT', body: { cover: coverA } })).body.cover, coverA);
  assert.equal((await ada('/api/library')).body.books.find((b) => b.id === book.id).cover, coverA);
  await admin(`/api/admin/library/${book.id}/cover`, { method: 'PUT', body: { cover: coverB } }); // changing deletes the old picture
  assert.ok(deleted.includes(coverA));
  const coverC = 'https://abc123.public.blob.vercel-storage.com/covers/atomic-Ef3.jpg';
  const { body: withCover } = await admin('/api/admin/library', { method: 'POST', body: { title: 'Atomic Habits', url: 'https://example.com/atomic.pdf', cover: coverC } });
  assert.equal(withCover.cover, coverC);
  await admin(`/api/admin/library/${withCover.id}`, { method: 'DELETE' }); // deleting the book deletes its picture
  assert.ok(deleted.includes(coverC));
  await admin(`/api/admin/library/${book.id}/cover`, { method: 'PUT', body: { cover: null } });
  assert.equal((await ada('/api/library')).body.books.find((b) => b.id === book.id).cover, null);
  assert.ok(deleted.includes(coverB));

  // Everyone signed in sees the team library.
  const lib = (await ada('/api/library')).body;
  assert.equal(lib.books.length, 2);
  assert.equal(lib.uploads, false); // only the admin uploads
  assert.equal((await admin('/api/library')).body.uploads, true);
  assert.equal((await client(base)('/api/library')).status, 401);

  // My library is private.
  assert.equal((await ada('/api/me/reading', { method: 'POST', body: { title: 'Atomic Habits', author: 'James Clear' } })).status, 400); // pages needed
  assert.equal((await ada('/api/me/reading', { method: 'POST', body: { title: 'Atomic Habits', pages: 320, finished: '2999-01-01' } })).status, 400);
  await ada('/api/me/reading', { method: 'POST', body: { title: 'Atomic Habits', author: 'James Clear', pages: 320, finished: teamDay(-10) } });
  let mine = (await ada('/api/me/reading', { method: 'POST', body: { title: 'Rich Dad Poor Dad', author: 'Robert Kiyosaki', pages: 336 } })).body;
  assert.deepEqual([mine.totals.books, mine.totals.pages], [2, 656]);
  assert.equal(mine.books[0].title, 'Rich Dad Poor Dad'); // newest first
  assert.equal(mine.books[0].finished, teamDay());
  assert.equal((await ben('/api/me/reading')).body.books.length, 0); // Ben can't see Ada's
  const atomic = mine.books.find((b) => b.title === 'Atomic Habits');
  assert.equal((await ben(`/api/me/reading/${atomic.id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await admin(`/api/me/reading/${atomic.id}`, { method: 'PUT', body: { title: 'x', pages: 1 } })).status, 404); // not even the admin
  mine = (await ada(`/api/me/reading/${atomic.id}`, { method: 'PUT', body: { title: 'Atomic Habits', author: 'James Clear', pages: 306, finished: teamDay(-10) } })).body;
  assert.equal(mine.totals.pages, 642);
  mine = (await ada(`/api/me/reading/${atomic.id}`, { method: 'DELETE' })).body;
  assert.equal(mine.totals.books, 1);

  // Removing a book also removes its file.
  assert.equal((await admin(`/api/admin/library/${book.id}`, { method: 'DELETE' })).status, 200);
  assert.equal(deleted.at(-1), fileUrl); // the PDF goes too
  assert.equal((await ada('/api/library')).body.books.length, 1);
  assert.equal((await admin('/api/admin/library/nope', { method: 'DELETE' })).status, 404);
});

test('the podcast plan file ships with the server and is valid', () => {
  const plan = require('../src/podcast-plan.json');
  const ids = new Set();
  for (const p of plan) {
    assert.match(p.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(p.videoId, /^[A-Za-z0-9_-]{11}$/);
    assert.ok(p.title);
    assert.ok(!ids.has(p.id), `duplicate id ${p.id}`);
    ids.add(p.id);
  }
  // The server must load it by default (no podcastPlan option given).
  assert.doesNotThrow(() => createApp(new MemoryStore(), { sessionSecret: 's' }));
});
